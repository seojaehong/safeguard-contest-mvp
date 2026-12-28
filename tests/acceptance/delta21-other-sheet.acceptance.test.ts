import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, due, edit, field, fixture, member, nav, openCycle, restaurant, site, title } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";
import { preview, saveVisibleRows, startProposal } from "./helpers/delta17-proposal";

const browser = browserTests();
const link = "다른 평가표 열기";
type Step = "정하기" | "받기";

async function opened({ count = 2, step = "정하기" as Step, single = false, confirmed = false } = {}) {
  const ledger = fixture();
  if (single) ledger.sites.pop();
  const f = await browser(ledger);
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    const id = await f.make({ ...restaurant, jobs: ["T07285"] });
    f.db.tables.assessments.filter(row => row.cycle_id === id).forEach((row, i) => { if (i === 0) (row.raw_values as unknown as { extra: { owner: string } }).extra.owner = "QA 담당 " + (n + 1); });
    ids.push(id);
  }
  if (confirmed) await f.finalize(ids[0]);
  await openCycle(f.p, ids[0], step);
  const other = button(f.p, link);
  const list = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
  return { ...f, ids, other, list };
}

it.each((["정하기", "받기"] as Step[]).flatMap(step => [false, true].map(single => ({ step, single }))))(
  "delta 21 §44 · $step 에서 「다른 평가표 열기」를 누르면 저장한 평가표 목록으로 가고 다른 평가표를 열 수 있다 (사업장 한 곳=$single)", async ({ step, single }) => {
    const f = await opened({ step, single });
    await expect.poll(() => f.other.count()).toBe(1);
    expect(await f.other.isEnabled()).toBe(true);
    await f.other.click();
    await f.list.waitFor();
    const values = await f.list.locator("option").evaluateAll(items => items.map(item => (item as HTMLOptionElement).value).filter(Boolean));
    expect(values.sort()).toEqual([...f.ids].sort());
    // 목록 화면에서는 단추가 사라진다.
    expect(await f.other.count()).toBe(0);
    await f.list.selectOption(f.ids[1]);
    const target = nav(f.p).getByRole("button", { name: "정하기", exact: true });
    await target.click();
    await title(f.p, "정하기").waitFor();
    const [row] = await f.rows(f.ids[1]);
    await edit(f.p, row);
    expect(await f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last().inputValue()).toBe("QA 담당 2");
    // 둘 다 그대로 남는다.
    expect(f.db.tables.cycles).toHaveLength(2);
  });

it("delta 21 §44 · 평가표가 하나면 보이지 않는다", async () => {
  const f = await opened({ count: 1 });
  expect(await f.other.count()).toBe(0);
  await nav(f.p).getByRole("button", { name: "받기", exact: true }).click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
  expect(await f.other.count()).toBe(0);
});

it("delta 21 §44 · 다른 사업장의 평가표는 세지 않는다", async () => {
  const f = await opened({ count: 1 });
  const { cycle } = (await f.write("cycles", { ...f.second, assessmentType: "regular", cycleLabel: "QA 둘째 사업장" })).body as { cycle: { site_id?: string } };
  expect(cycle).toBeTruthy();
  await openCycle(f.p, f.ids[0]);
  expect(await f.other.count()).toBe(0);
});

it("delta 21 §44 · 엑셀로 만든 일반 평가표를 보고 있으면 보이지 않는다", async () => {
  const f = await browser();
  await f.make({ ...restaurant, jobs: ["T07285"] });
  const id = await draftCycle(f, "QA 엑셀");
  await restoreAssessment(f, id, await standardExcel());
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
  await title(f.p, "고치기").waitFor();
  expect(await button(f.p, link).count()).toBe(0);
});

it("delta 21 §44 · 확정한 평가표를 보고 있어도 다른 평가표를 열 수 있다", async () => {
  const f = await opened({ confirmed: true, step: "받기" });
  await expect.poll(() => f.other.isEnabled()).toBe(true);
  await f.other.click();
  await f.list.waitFor();
  await f.list.selectOption(f.ids[1]);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await title(f.p, "정하기").waitFor();
});

it("delta 21 §44 · 처음 만들기로 둘째 평가표를 막 만든 뒤에도 보인다", async () => {
  // startProposal 이 이미 평가표 하나를 만들어 둔다.
  const f = await startProposal(await browser(), "91002", "cafe");
  expect(preview(f).length).toBeGreaterThan(0);
  expect(await button(f.p, link).count()).toBe(0);
  await saveVisibleRows(f);
  await expect.poll(() => button(f.p, link).count()).toBe(1);
  await expect.poll(() => button(f.p, link).isEnabled()).toBe(true);
  await button(f.p, link).click();
  const list = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
  await list.waitFor();
  expect(await list.locator("option").count()).toBe(3);
});

it.each(["카드의 맡을 사람", "한꺼번에 바꾸기", "함께 본 직원 수", "평가한 사람", "확정 이유"])(
  "delta 21 §44 · 저장하지 않은 %s 입력이 있으면 눌리지 않고, 되돌리면 눌린다", async what => {
    const receive = !["카드의 맡을 사람", "한꺼번에 바꾸기"].includes(what);
    const f = await opened({ step: receive ? "받기" : "정하기" });
    let input = field(f.p, "함께 본 직원 수"), text = "2";
    if (what === "카드의 맡을 사람") {
      await edit(f.p, (await f.rows(f.ids[0]))[0]);
      [input, text] = [f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last(), "QA 적다 만 담당"];
    } else if (what === "한꺼번에 바꾸기") {
      await button(f.p, "한꺼번에 바꾸기").click();
      [input, text] = [f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).first(), "QA 적다 만 담당"];
    } else if (what === "평가한 사람") {
      await button(f.p, "평가 기록 바꾸기").click();
      [input, text] = [field(f.p, "평가한 사람"), "QA 다른 평가자"];
    } else if (what === "확정 이유") {
      await button(f.p, confirm).click();
      [input, text] = [f.p.getByLabel(/남은 것을 채우지 못한 이유/u).filter({ visible: true }), "QA 다음 주에 정합니다"];
    }
    await expect.poll(() => f.other.isEnabled()).toBe(true);
    const before = await input.inputValue();
    await input.fill(text);
    await expect.poll(() => f.other.isDisabled()).toBe(true);
    // 눌러도 화면이 바뀌거나 적은 값이 사라지지 않는다.
    await f.other.evaluate(element => (element as HTMLButtonElement).click());
    expect(await input.inputValue()).toBe(text);
    await input.fill(before);
    await expect.poll(() => f.other.isEnabled()).toBe(true);
  });

it("delta 21 §44 · 저장하는 동안에는 눌리지 않고, 끝나면 눌린다", async () => {
  const f = await opened();
  const [row] = await f.rows(f.ids[0]);
  await edit(f.p, row);
  await f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last().fill("QA 새 담당");
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let waiting = false;
  await f.p.route(url => /\/assessments\//u.test(url.pathname), async route => {
    if (route.request().method() === "PATCH") { waiting = true; await held; }
    await route.fallback();
  });
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(() => waiting).toBe(true);
  expect(await f.other.isDisabled()).toBe(true);
  release();
  await expect.poll(async () => (await f.rows(f.ids[0]))[0].fields.owner).toBe("QA 새 담당");
  await expect.poll(() => f.other.isEnabled()).toBe(true);
});

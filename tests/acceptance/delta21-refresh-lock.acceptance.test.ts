import { expect, it } from "vitest";
import { browserTests, button, confirm, edit, member, nav, openCycle, restaurant, site, title } from "./helpers/delta11";

const browser = browserTests();
const again = /저장은 끝났어요.*남은 것을 다시 불러와 주세요/u;

/** 대책이 빈 줄이 있는 평가표 A 에서 한꺼번에 바꾸기는 저장되고 마지막 점검만 실패한 상태. B 는 채워져 있다. */
async function stale() {
  const f = await browser();
  const ids: string[] = [];
  for (let n = 0; n < 2; n++) {
    const id = await f.make({ ...restaurant, jobs: ["T07285"] });
    const mine = f.db.tables.assessments.filter(row => row.cycle_id === id);
    for (const row of mine.slice(2)) f.db.tables.assessments.splice(f.db.tables.assessments.indexOf(row), 1);
    if (!n) (mine[0].raw_values as unknown as { extra: { controlMeasure: string } }).extra.controlMeasure = "";
    ids.push(id);
  }
  await openCycle(f.p, ids[0]);
  await button(f.p, "한꺼번에 바꾸기").click();
  let mode: "fail" | "hold" | "" = "fail", release = () => {}, held = 0, asked = 0;
  let gate = Promise.resolve();
  f.options.fault = async call => {
    if (call.action !== "quality" || !f.calls(/^assessments\/./u, "PATCH").length) return;
    asked++;
    if (mode === "fail") return { status: 503, body: { code: "QA", message: "QA 점검 장애" } };
    // 앞 평가표의 요청 하나만 붙잡는다. 다음 평가표의 점검은 바로 답한다.
    if (mode === "hold") { mode = ""; held++; await gate; }
  };
  await f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).first().fill("QA 최담당");
  await button(f.p, /^\d+줄 바꾸기$/u).click();
  const retry = button(f.p, again);
  await retry.waitFor();
  const other = button(f.p, "다른 평가표 열기");
  const list = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
  const state = async () => [await other.isDisabled(), await site(f.p).isDisabled(),
    await button(f.p, "사업장 추가").getAttribute("aria-disabled") === "true", await button(f.p, "관리").getAttribute("aria-disabled") === "true"];
  await expect.poll(state).toEqual([false, false, false, false]);
  const hold = async () => {
    gate = new Promise<void>(resolve => { release = resolve; });
    mode = "hold";
    await retry.click();
    await expect.poll(() => held).toBeGreaterThan(0);
  };
  return { ...f, ids, retry, other, list, state, hold, asked: () => asked, release: (next: typeof mode = "") => { mode = next; release(); }, set: (next: typeof mode) => { mode = next; } };
}
const reasonOf = async (f: Awaited<ReturnType<typeof stale>>, p = f.p) => {
  await nav(p).getByRole("button", { name: "받기", exact: true }).click();
  await title(p, "평가표가 준비됐어요").waitFor();
  await button(p, confirm).click();
  const reason = p.getByLabel(/남은 것을 채우지 못한 이유/u).filter({ visible: true });
  await reason.waitFor();
  return reason.inputValue();
};

it("delta 21 §46 · 남은 것을 다시 불러오는 동안 다른 평가표나 사업장으로 옮길 수 없고, 끝나면 풀린다", async () => {
  const f = await stale();
  await f.hold();
  await expect.poll(f.state).toEqual([true, true, true, true]);
  await f.other.evaluate(element => (element as HTMLButtonElement).click());
  expect(await title(f.p, "정하기").isVisible()).toBe(true);
  expect(await f.list.isVisible()).toBe(false);
  f.release();
  await expect.poll(f.state).toEqual([false, false, false, false]);
  await expect.poll(() => f.retry.count()).toBe(0);
});

it("delta 21 §46 · 다시 불러온 뒤 연 다음 평가표의 확정 이유는 그 평가표를 바로 열었을 때와 같다", async () => {
  const f = await stale();
  await f.hold();
  // 막지 않는 판에서는 여기서 다음 평가표로 넘어가고, 그 뒤 앞 평가표의 답이 도착한다.
  const moved = await f.other.isEnabled();
  if (moved) {
    await f.other.click();
    await f.list.selectOption(f.ids[1]);
    await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
    await title(f.p, "정하기").waitFor();
  }
  const before = f.calls("quality", "GET").length;
  f.release();
  await expect.poll(() => f.calls("quality", "GET").length).toBeGreaterThan(before);
  if (!moved) {
    await expect.poll(() => f.other.isEnabled()).toBe(true);
    await f.other.click();
    await f.list.selectOption(f.ids[1]);
  }
  const got = await reasonOf(f);
  const fresh = await f.tab();
  await openCycle(fresh, f.ids[1]);
  expect(got).toBe(await reasonOf(f, fresh));
});

it("delta 21 §46 · 다시 불러오기가 또 실패해도 잠금은 풀리고 한 번 더 누를 수 있다", async () => {
  const f = await stale();
  const failed = f.calls("quality", "GET").length;
  await f.retry.click();
  await expect.poll(() => f.calls("quality", "GET").length).toBeGreaterThan(failed);
  await expect.poll(f.state).toEqual([false, false, false, false]);
  expect(await f.retry.isVisible()).toBe(true);
  f.set("");
  await f.retry.click();
  await expect.poll(() => f.retry.count()).toBe(0);
  await expect.poll(f.state).toEqual([false, false, false, false]);
  expect((await f.rows(f.ids[0])).map(row => row.fields.owner)).toEqual(["QA 최담당", "QA 최담당"]);
  expect((await f.rows(f.ids[1])).map(row => row.fields.owner)).toEqual([member, member]);
});

it("delta 21 §50 · 다시 불러오는 동안 단추가 눌리지 않아 연달아 눌러도 요청은 하나다", async () => {
  const f = await stale();
  await f.hold();
  const sent = f.asked();
  await expect.poll(() => f.retry.isDisabled()).toBe(true);
  await f.retry.evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
  await f.p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(f.asked()).toBe(sent);
  await expect.poll(f.state).toEqual([true, true, true, true]);
  f.release();
  await expect.poll(f.state).toEqual([false, false, false, false]);
});

it("delta 21 §50 · 다른 저장이 도는 동안에도 눌리지 않고, 끝나면 눌린다", async () => {
  const f = await stale();
  let release = () => {}, waiting = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  await f.p.route(url => /\/assessments\//u.test(url.pathname), async route => {
    if (route.request().method() === "PATCH") { waiting = true; await held; }
    await route.fallback();
  });
  await edit(f.p, (await f.rows(f.ids[0]))[1]);
  await f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last().fill("QA 새 담당");
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(() => waiting).toBe(true);
  expect(await f.retry.isDisabled()).toBe(true);
  release();
  await expect.poll(async () => (await f.rows(f.ids[0]))[1].fields.owner).toBe("QA 새 담당");
  await expect.poll(async () => await f.retry.count() === 0 || await f.retry.isEnabled()).toBe(true);
});

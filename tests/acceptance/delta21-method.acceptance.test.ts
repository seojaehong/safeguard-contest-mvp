import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, field, nav, openCycle, restaurant } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;
const reason = "순회 점검을 못 한 사정(해당 시)", detailName = "참여 방법 설명";
const show = async (p: Page, name: string | RegExp) => {
  const summary = disclosure(p, name);
  if (!(await summary.locator("..").evaluate(element => (element as HTMLDetailsElement).open))) await summary.click();
  return summary.locator("..");
};
async function receiving(f: Browser) {
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  await field(f.p, "함께 본 직원 수").fill("2");
  await button(f.p, "참여 방법 바꾸기").click();
  return { id, method: f.p.getByRole("combobox", { name: "방법", exact: true }).first() };
}
/** 아래쪽 「근로자 참여 기록하기」 양식 */
async function lower(p: Page) {
  await show(p, "참여·공유·교육 기록과 보존 항목");
  const form = await show(p, "근로자 참여 기록하기");
  return { form, method: form.locator("select").filter({ has: p.locator('option[value="other"]') }).first() };
}

it.each(["site_walkthrough", "other"])("delta 21 §30 · 위쪽에서 방법을 %s 로 바꾸면 아래에 적은 순회 사정과 방법 설명이 비워지고 저장에도 없다", async next => {
  const f = await browser();
  const { method } = await receiving(f);
  const below = await lower(f.p);
  const other = (await below.method.locator("option").evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)))
    .find(value => value && value !== "other" && value !== "site_walkthrough")!;
  await below.method.selectOption(next === "other" ? other : "other");
  await below.form.getByLabel(reason, { exact: true }).fill("QA 통로 폐쇄로 순회 불가");
  if (next !== "other") await below.form.getByLabel(detailName, { exact: true }).fill("QA 옛 설명");
  await method.selectOption(next);
  if (next === "other") {
    expect(await below.form.getByLabel(reason, { exact: true }).inputValue()).toBe("");
    expect(await field(f.p, detailName).first().inputValue()).toBe("");
    await field(f.p, detailName).first().fill("QA 새 설명");
  }
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  const { body } = f.calls("participation").at(-1)!;
  expect([body.method, body.walkthroughExceptionReason ?? "", body.methodDetail ?? ""]).toEqual([next, "", next === "other" ? "QA 새 설명" : ""]);
  const stored = JSON.stringify(f.db.tables.participation);
  expect(stored).toContain(next);
  expect(stored).not.toMatch(/순회 불가|옛 설명/u);
});

it("delta 21 §30 · 방법을 바꾸지 않으면 적은 순회 사정은 그대로 저장된다", async () => {
  const f = await browser();
  await receiving(f);
  const below = await lower(f.p);
  await below.method.selectOption("other");
  await below.form.getByLabel(reason, { exact: true }).fill("QA 통로 폐쇄로 순회 불가");
  await below.form.getByLabel(detailName, { exact: true }).fill("QA 설문");
  await field(f.p, "참여한 날").first().fill("2026-12-22");
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  expect(f.calls("participation").at(-1)!.body).toMatchObject({ method: "other", methodDetail: "QA 설문", walkthroughExceptionReason: "QA 통로 폐쇄로 순회 불가" });
});

it.each([true, false])("delta 21 §31 · 방법 설명에 빈칸만 있으면 빈 것과 같게 그 칸을 열고 알려 준다 (열어 둠=%s)", async open => {
  const f = await browser();
  const { method } = await receiving(f);
  await method.selectOption("other");
  const detail = field(f.p, detailName).first();
  await detail.fill("   ");
  if (!open) { await button(f.p, "참여 방법 바꾸기").click(); await expect.poll(() => detail.count()).toBe(0); }
  await f.p.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { invalid: string[] }).invalid = seen;
    document.addEventListener("invalid", event => seen.push((event.target as HTMLInputElement).closest("label")!.innerText.trim()), true);
  });
  for (let press = 1; press <= 2; press++) {
    await button(f.p, confirm).focus();
    await f.p.keyboard.press("Enter");
    await detail.waitFor();
    await expect.poll(() => detail.evaluate(element => element === document.activeElement), { message: press + "번째 누름" }).toBe(true);
    await expect.poll(() => f.p.evaluate(() => (window as unknown as { invalid: string[] }).invalid.length)).toBe(press);
  }
  expect(await f.p.evaluate(() => (window as unknown as { invalid: string[] }).invalid[0])).toContain(detailName);
  expect([f.calls("participation").length, f.calls("confirm").length]).toEqual([0, 0]);
  await detail.fill("QA 현장 순회");
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  expect(f.calls("participation").at(-1)!.body.methodDetail).toBe("QA 현장 순회");
});

it.each(["1.5", "-1"].flatMap(count => [false, true].map(blank => ({ count, blank }))))(
  "delta 21 §33 · 직원 수가 $count 이면 그 칸만 알려 주고 참여 방법 칸은 열지 않는다 (참여일 비움=$blank)", async ({ count, blank }) => {
    const f = await browser();
    await receiving(f);
    const held = field(f.p, "참여한 날").first(), people = field(f.p, "함께 본 직원 수");
    if (blank) await held.fill("");
    await button(f.p, "참여 방법 바꾸기").click();
    await expect.poll(() => held.count()).toBe(0);
    await people.fill(count);
    await f.p.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { invalid: string[] }).invalid = seen;
      document.addEventListener("invalid", event => seen.push((event.target as HTMLInputElement).closest("label")!.innerText.trim()), true);
    });
    await button(f.p, confirm).focus();
    await f.p.keyboard.press("Enter");
    await expect.poll(() => people.evaluate(element => element === document.activeElement)).toBe(true);
    // 참여 방법 칸은 한 박자 늦게 열릴 수 있어 조금 기다렸다가 본다.
    await f.p.waitForTimeout(300);
    expect(await held.count()).toBe(0);
    expect(await f.p.evaluate(() => (window as unknown as { invalid: string[] }).invalid)).toEqual([expect.stringContaining("함께 본 직원 수")]);
    expect([f.calls("participation").length, f.calls("confirm").length]).toEqual([0, 0]);
    await people.fill("2");
    if (blank) {
      await button(f.p, confirm).click();
      await held.fill("2026-12-22");
    }
    await button(f.p, confirm).click();
    await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
    expect(Number(f.calls("participation").at(-1)!.body.participantCount)).toBe(2);
  });

it.each(["assessments", "quality", "records"])("delta 21 §32 · 다른 평가표의 %s 조회가 실패하면 적던 새 회차 이름과 종류가 남고, 열린 뒤에는 잠그지 않는다", async action => {
  const f = await browser();
  const first = await f.make({ ...restaurant, jobs: ["T07285"] });
  const general = await draftCycle(f, "QA 올린 회차");
  await restoreAssessment(f, general, await standardExcel());
  await openGeneral(f, general);
  const settings = async () => {
    await nav(f.p).getByRole("button", { name: /^고치기/u }).click();
    const box = await show(f.p, "회차 설정");
    return { name: box.getByLabel("새 회차 이름", { exact: true }), type: box.getByTestId("cycle-type") };
  };
  /** 화면을 새로 열지 않고 시작 화면의 저장 목록에서 고른다. */
  const choose = async (id: string) => {
    const back = nav(f.p).getByRole("button", { name: /^시작하기/u });
    if (await back.count()) await back.click();
    const select = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
    const stored = disclosure(f.p, "저장한 평가표 열기");
    await select.or(stored).first().waitFor();
    if (!(await select.isVisible())) await stored.click();
    await select.selectOption(id);
  };
  const typed = await settings();
  await typed.name.fill("QA 적다 만 회차");
  await typed.type.selectOption("ad_hoc");
  f.failOnce(action, "GET", 503);
  await choose(first);
  await f.p.getByText(/QA 일시 저장 장애/u).first().waitFor();
  expect(await site(f)).toBe(true);
  await choose(general);
  const kept = await settings();
  expect([await kept.name.inputValue(), await kept.type.inputValue()]).toEqual(["QA 적다 만 회차", "ad_hoc"]);
  await choose(first);
  await expect.poll(() => nav(f.p).getByRole("button", { name: "받기", exact: true }).count()).toBe(1);
  await expect.poll(() => site(f)).toBe(false);
});
async function site(f: Browser) {
  return await button(f.p, "사업장 추가").getAttribute("aria-disabled") === "true";
}

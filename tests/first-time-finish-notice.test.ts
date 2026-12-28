import { expect, it } from "vitest";
import { browserTests, button, openCycle, restaurant, site } from "./acceptance/helpers/delta11";

const browser = browserTests();

it("확정하면서 저장한 참여 기록은 바로 점검 결과에도 보인다", async () => {
  const f = await browser();
  await openCycle(f.p, await f.make({ ...restaurant, jobs: ["T07285"] }));
  await button(f.p, "확인하고 받기").click();
  await f.p.getByLabel("함께 본 직원 수").fill("3");
  await button(f.p, "확정하고 엑셀 받기").click();
  const anyway = button(f.p, "이대로 확정하고 받기");
  if (await anyway.waitFor({ timeout: 1500 }).then(() => true, () => false)) await anyway.click();
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBeLessThan(300);
  await expect.poll(() => f.calls("standard-exports").at(-1)?.status).toBeLessThan(300);
  await expect.poll(() => f.p.getByText("근로자 참여 기록이 없어요.", { exact: true }).count()).toBe(0);
});

it("받기에서 저장이 실패하면 까닭이 화면 안에 보인다", async () => {
  const f = await browser();
  await f.p.setViewportSize({ width: 390, height: 844 });
  await openCycle(f.p, await f.make({ ...restaurant, jobs: ["T07285"] }));
  await button(f.p, "확인하고 받기").click();
  f.failOnce("standard-exports");
  const draft = button(f.p, "초안 엑셀 받기");
  await draft.scrollIntoViewIfNeeded();
  await draft.evaluate(element => element.scrollIntoView({ block: "center" }));
  await draft.click();
  await expect.poll(() => f.calls("standard-exports").at(-1)?.status).toBe(503);
  const notice = f.p.getByTestId("risk-ledger").locator(":scope > p[role=status]");
  await expect.poll(() => notice.evaluate(element => { const r = element.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
});

it("등급 기준을 적다가 척도를 모두 바꾸면 앞 척도 칸이 사라지고 사업장이 풀린다", async () => {
  const f = await browser();
  await openCycle(f.p, await f.make({ ...restaurant, jobs: ["T07285"] }));
  await f.p.locator("summary").filter({ hasText: "위험성 기준 바꾸기" }).click();
  await f.p.getByLabel("상 조치 기한", { exact: true }).filter({ visible: true }).fill("즉시");
  await expect.poll(() => site(f.p).isDisabled()).toBe(true);
  await f.p.locator("label").filter({ hasText: "척도 바꾸기(이 회차 모든 행)" }).locator("select").filter({ visible: true }).selectOption("builtin:kosha_3x3_v1");
  await button(f.p, "이 회차 모든 행에 척도 적용").filter({ visible: true }).click();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  expect(await f.p.locator("legend").filter({ hasText: "회차 판단 기준" }).filter({ visible: true }).count()).toBe(1);
});

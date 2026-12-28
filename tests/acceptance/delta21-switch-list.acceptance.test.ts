import { expect, it } from "vitest";
import { browserTests, button, focusOn, openCycle, restaurant, site, start } from "./helpers/delta11";
import { carryDestination, seedCarry } from "./helpers/delta15-carry";

const browser = browserTests();
const listOf = (p: Parameters<typeof start>[0]) => p.getByRole("combobox", { name: /^(회차|평가표)$/u });

it.each((["정하기", "받기"] as const).flatMap(step => ["Enter", " ", "마우스"].map(how => ({ step, how }))))(
  "delta 21 §47 · $step 에서 「다른 평가표 열기」를 $how 로 누르면 회차 고르는 칸으로 초점이 간다", async ({ step, how }) => {
    const f = await browser();
    const ids = [await f.make({ ...restaurant, jobs: ["T07285"] }), await f.make({ ...restaurant, jobs: ["T07285"] })];
    await openCycle(f.p, ids[0], step);
    const other = button(f.p, "다른 평가표 열기");
    if (how === "마우스") await other.click();
    else await other.press(how);
    await listOf(f.p).waitFor();
    await focusOn(listOf(f.p));
  });

/** 첫 사업장의 목록을 받은 뒤 이어쓰기에서 둘째 사업장을 고르고, 저장이 되지 않아 처음 화면으로 돌아온다. */
async function carried(listFails: boolean) {
  const f = await browser();
  await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 앞 사업장 평가" });
  await f.post("cycles", { ...f.second, assessmentType: "regular", cycleLabel: "QA 새 사업장 평가" });
  await seedCarry(f.p, { ...restaurant, jobs: ["T07285"] });
  await start(f.p);
  await carryDestination(f.p).waitFor();
  await expect.poll(() => f.calls("cycles", "GET").length).toBeGreaterThan(0);
  expect(JSON.stringify(f.calls("cycles", "GET").at(-1)?.reply)).toContain("QA 앞 사업장 평가");
  const seen = f.calls("cycles", "GET").length;
  f.options.fault = call => {
    if (call.action === "first-time") return { status: 422, body: { code: "QA", message: "QA 저장 실패" } };
    if (listFails && call.action === "cycles" && call.method === "GET") return { status: 503, body: { code: "QA", message: "QA 목록 장애" } };
  };
  await carryDestination(f.p).selectOption(f.second.siteId);
  await expect.poll(() => f.calls("cycles", "GET").length).toBeGreaterThan(seen);
  await button(f.p, "처음 화면으로").click();
  await button(f.p, /^처음 만들어요/u).waitFor();
  expect(await site(f.p).inputValue()).toBe(f.second.siteId);
  return { ...f, names: () => listOf(f.p).locator("option").allTextContents() };
}

it("delta 21 §48 · 새 사업장의 목록을 못 받으면 앞 사업장의 평가표 이름이 남지 않는다", async () => {
  const f = await carried(true);
  expect((await f.names()).join()).not.toContain("QA 앞 사업장 평가");
  expect(await f.p.locator("body").textContent()).not.toContain("QA 앞 사업장 평가");
});

it("delta 21 §48 · 목록을 받으면 새 사업장의 평가표만 보인다", async () => {
  const f = await carried(false);
  await expect.poll(async () => (await f.names()).join()).toContain("QA 새 사업장 평가");
  expect((await f.names()).join()).not.toContain("QA 앞 사업장 평가");
});

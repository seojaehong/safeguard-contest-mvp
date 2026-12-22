import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { button, disclosure, memberBundle, openCycle } from "./acceptance/helpers/launch-ux-d-page";

let assets: Awaited<ReturnType<typeof memberBundle>>;
let browser: Browser;
beforeAll(async () => {
  assets = await memberBundle();
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => { await browser?.close(); }, 120_000);

describe.each([1280, 390])("확정·내려받기 %ipx", width => {
  let page: Page;
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true });
  }, 30_000);
  afterEach(async () => { await page?.context().close(); }, 30_000);

  it("확정 회차에서 엑셀을 받고 돌아와도 주 내려받기 하나만 보인다", async () => {
    await openCycle(page, assets, { confirmed: true });
    const excel = button(page, "엑셀 받기");
    await Promise.all([page.waitForEvent("download"), excel.click()]);
    await button(page, "건너뛰기").click();
    const steps = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
    await button(steps, /^점검 결과/).click();
    await button(steps, /^확정·내려받기/).click();
    expect(await excel.isVisible()).toBe(true);
    expect(await page.getByRole("link", { name: "엑셀 다시 받기" }).count()).toBe(0);
  }, 60_000);

  it.each([true, false])("PPT 응답 전에 묶음을 닫아도 엑셀 아래에 안내가 보인다 (만료 %s)", async expired => {
    await openCycle(page, assets, { confirmed: true });
    const materials = disclosure(page, /^회의·교육 자료/);
    await materials.click();
    await page.route("**/meeting-exports", async route => {
      await materials.click();
      if (expired) await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 600_000));
      await route.fallback();
    });
    const ppt = button(page, "회의 전 검토안 PPT 받기");
    await ppt.click();
    const feedback = expired ? page.getByText(/^받기 주소가 만료됐어요/) : page.getByText("다시 받기", { exact: true });
    await feedback.waitFor({ state: "attached" });
    expect(await ppt.isVisible()).toBe(false);
    expect(await feedback.isVisible()).toBe(true);
    const excel = await button(page, "엑셀 받기").boundingBox();
    if (!excel) throw new Error("Missing workbook button");
    expect((await feedback.boundingBox())?.y).toBeGreaterThanOrEqual(excel.y + excel.height);
  }, 60_000);

  it("엑셀 버튼은 평가를 확정한 뒤에만 커진다", async () => {
    await openCycle(page, assets);
    const size = () => button(page, "엑셀 받기").evaluate(el => {
      const style = getComputedStyle(el);
      return [style.minHeight, style.paddingInlineStart, style.paddingInlineEnd];
    });
    expect(await size()).toEqual(["44px", "16px", "16px"]);
    await disclosure(page, /^평가 확정(?!하기)/).click();
    await button(page, "평가 확정하기").click();
    await page.getByRole("status").filter({ hasText: "평가를 확정했어요" }).waitFor();
    expect(await size()).toEqual(["52px", "24px", "24px"]);
  }, 60_000);
});

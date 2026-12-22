import { chromium } from "playwright";
import { expect, it } from "vitest";
import { button, disclosure, memberBundle, openConfirmedMaterials, openCycle, scope, today } from "./acceptance/helpers/launch-ux-d-page";

it("restores this tab's education receipt after a reload and keeps manual sharing available after a download", async () => {
  const assets = await memberBundle();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    const writes = await openCycle(page, assets, { confirmed: true });
    const materials = await openConfirmedMaterials(page);
    await materials.getByRole("combobox", { name: "교육 종류", exact: true }).selectOption("hire");
    await Promise.all([page.waitForEvent("download"), button(materials, "교육 교안 PPT 받기").click()]);
    await page.reload();
    await disclosure(page, /^저장한 평가표 열기$/).click();
    await page.getByRole("combobox", { name: "회차", exact: true }).selectOption(scope.cycleId);
    await page.getByRole("button", { name: /^확정·내려받기 / }).click();
    const education = page.getByRole("heading", { name: "이 교안으로 교육했어요" }).locator("..");
    await education.waitFor();
    expect(await education.getByLabel("교육한 날").inputValue()).toBe(today);
    expect(await education.getByText("채용 시 교육", { exact: true }).isVisible()).toBe(true);
    const reopened = await openConfirmedMaterials(page);
    await Promise.all([page.waitForEvent("download"), button(reopened, "회의 결과 전파본 받기").click()]);
    await page.getByLabel("기록에 쓸 자료").selectOption("");
    await page.getByLabel("공유 시점").selectOption("before");
    const form = page.locator("form").filter({ has: page.getByLabel("공유 시점") });
    await form.getByLabel("대상(직무·부서)").fill("생산팀");
    await form.getByRole("button", { name: "공유 기록 저장" }).click();
    await expect.poll(() => writes("sharing")).toMatchObject([{ timing: "before", audience: "생산팀" }]);
    expect(writes("sharing")[0]).not.toHaveProperty("requestId");
    expect(writes("sharing")[0]).not.toHaveProperty("artifactId");
  } finally {
    await browser.close();
  }
}, 60_000);

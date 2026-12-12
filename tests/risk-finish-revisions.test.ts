import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { beforeAll, afterAll, beforeEach, afterEach, expect, it } from "vitest";
import { SharingRecord } from "@/components/risk-finish/SharingForm";
import { button, memberBundle, openCycle, today } from "./acceptance/helpers/launch-ux-d-page";

it("shows KST issue times and selects the newest revision of a named file", () => {
  const materials = ["00:10", "02:15"].map((time, i) => ({ id: String(i), fileName: "발행본", date: today, issuedAt: today + "T" + time + ":00Z" }));
  const html = renderToStaticMarkup(createElement(SharingRecord, { materials, today, busy: false, onSave: async () => true }));
  expect(html).toContain("09:10");
  expect(html).toContain("11:15");
  expect(html).toMatch(/<option value="1" selected/);
});

let browser: Browser;
let assets: Awaited<ReturnType<typeof memberBundle>>;
let page: Page;
beforeAll(async () => { assets = await memberBundle(); browser = await chromium.launch(); }, 90_000);
afterAll(async () => { await browser?.close(); });
beforeEach(async () => { page = await browser.newPage({ acceptDownloads: true }); page.setDefaultTimeout(4000); });
afterEach(async () => { await page?.close(); });

it("removes the previous workbook link and retains the last format and KST time", async () => {
  await openCycle(page, assets, { uploaded: true });
  await Promise.all([page.waitForEvent("download"), button(page, "엑셀 받기").click()]);
  await page.getByLabel("엑셀 서식").selectOption("standard");
  expect(await page.getByRole("link", { name: "엑셀 다시 받기" }).count()).toBe(0);
  expect(await page.getByText(/마지막으로 받은 파일.*같은 서식.*01:30/).isVisible()).toBe(true);
}, 30_000);

it("names evidence disclosures by record and exposes the confirmation prerequisite", async () => {
  await openCycle(page, assets);
  await page.locator("summary").filter({ hasText: "근로자 참여 기록하기" }).click();
  expect(await page.locator('summary[aria-label*="참여"][aria-label*="증빙 위치 바꾸기"]').count()).toBe(1);
  for (const label of ["회의 후 확정본 받기", "회의 결과 전파본 받기"]) {
    const id = await button(page, label).getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(await page.locator("#" + id).textContent()).toContain("확정");
  }
}, 30_000);

it("explains preserved formulas and the column linking each hazard to its row", async () => {
  await openCycle(page, assets, { uploaded: true });
  await page.getByText(/C6.*계산식이 들어 있는 칸이라 그대로 둬요/).waitFor();
  expect(await page.getByText(/J열.*위험요인.*번호/).count()).toBe(1);
}, 30_000);

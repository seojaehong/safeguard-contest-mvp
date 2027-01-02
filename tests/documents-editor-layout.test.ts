import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Download, Page } from "playwright";
import { buildStoredCurrentWorkpack, CURRENT_WORKPACK_STORAGE_KEY } from "@/lib/current-workpack";
import { buildSampleWorkpack } from "@/lib/sample-workpack";
import { serializeRiskAssessmentRowsToDraft } from "@/components/workpack-editor-structure";
import { gridMarks, placeOf, resultTier } from "@/lib/risk-v0/result-view";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";
import { runTrialSheets } from "@/lib/risk-v0/trial-core";
import {
  startIsolatedNextBrowserHarness,
  type IsolatedNextBrowserHarness
} from "./helpers/isolated-next-browser-harness";

let baseUrl = "";
let browser: Browser | null = null;
let harness: IsolatedNextBrowserHarness | null = null;
const DEFAULT_VISIBLE_OPERATIONAL_LABELS = /\b(?:Markdown|Supabase|API|JSON)\b|Operation Ontology|Operation Graph|DB 하네스|품질 계약/u;

type XlsxLoadBuffer = Parameters<ExcelJS.Workbook["xlsx"]["load"]>[0];

async function loadDownloadedWorkbook(download: Download) {
  const path = await download.path();
  if (!path) throw new Error("Downloaded XLSX path is unavailable");

  const workbook = new ExcelJS.Workbook();
  const buffer = await readFile(path);
  await workbook.xlsx.load(buffer as unknown as XlsxLoadBuffer);
  return workbook;
}

function readWorkbookText(workbook: ExcelJS.Workbook) {
  const cells: string[] = [];
  workbook.eachSheet((worksheet) => {
    worksheet.eachRow((row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (typeof cell.value === "string") cells.push(cell.value);
        if (typeof cell.value === "number") cells.push(String(cell.value));
      });
    });
  });
  return cells.join("\n");
}

function computedContrastRatio(foreground: string, background: string): number {
  const luminance = (color: string): number => {
    const channels = color.match(/[\d.]+/gu)?.slice(0, 3).map((channel) => {
      const normalized = Number(channel) / 255;
      return normalized <= 0.04045
        ? normalized / 12.92
        : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    if (!channels || channels.length !== 3) throw new Error(`Unsupported computed color: ${color}`);
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };

  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

async function exportSelectedXlsx(page: Page) {
  const exportPanel = page.getByTestId("editor-export-panel");
  if (!await exportPanel.evaluate((element) => (element as HTMLDetailsElement).open)) {
    await exportPanel.locator(":scope > summary").click();
  }

  const [request, download] = await Promise.all([
    page.waitForRequest((candidate) => (
      candidate.method() === "POST" && new URL(candidate.url()).pathname === "/api/export/xlsx"
    )),
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Excel 표 양식(.xlsx)" }).click()
  ]);

  return {
    payload: request.postDataJSON() as Record<string, unknown>,
    workbook: await loadDownloadedWorkbook(download)
  };
}

async function selectDocumentFromWorkbench(page: Page, key: string) {
  await page.waitForFunction(() => (
    document.querySelector(".safeclaw-module-shell")?.getAttribute("data-ready") === "true"
  ));
  await page.getByTestId("workpack-editor-workspace").waitFor({ state: "visible" });
  const documentSelect = page.locator('select[aria-label="편집 문서 선택"]');
  if (await documentSelect.inputValue() === key) return;

  const cockpit = page.locator(".safeclaw-document-cockpit");
  const cockpitButton = cockpit.locator(`button[data-document-key="${key}"]`);
  if (await cockpitButton.count() > 0) {
    const details = cockpit.getByTestId("mobile-document-details");
    if (
      await details.locator(`button[data-document-key="${key}"]`).count() > 0
      && !await details.evaluate((element) => (element as HTMLDetailsElement).open)
    ) {
      await details.locator(":scope > summary").click();
    }
    await cockpit.locator(`button[data-document-key="${key}"]:visible`).first().click();
    return;
  }

  const supportingGroup = page.getByTestId("supporting-document-group");
  const supportingButton = supportingGroup.locator(`button[data-document-key="${key}"]`);
  if (await supportingButton.count() > 0) {
    if (!await supportingGroup.evaluate((element) => (element as HTMLDetailsElement).open)) {
      await supportingGroup.locator(":scope > summary").click();
    }
    const visibleSupportingButton = supportingGroup.locator(`button[data-document-key="${key}"]:visible`).first();
    if (await visibleSupportingButton.count() > 0) {
      await visibleSupportingButton.click();
    } else {
      await page.locator('select[aria-label="편집 문서 선택"]').selectOption(key);
    }
  } else {
    const visibleButton = page.locator(`button[data-document-key="${key}"]:visible`).first();
    if (await visibleButton.count() > 0) {
      await visibleButton.click();
    } else {
      throw new Error(`No visible workbench control can select document: ${key}`);
    }
  }
  await expect.poll(() => documentSelect.inputValue()).toBe(key);
}

async function openSourceEditor(page: Page, documentTitle: string) {
  await page.waitForFunction(() => (
    document.querySelector(".safeclaw-module-shell")?.getAttribute("data-ready") === "true"
  ));
  await page.getByRole("button", { name: "원문", exact: true }).click();
  const editor = page.getByRole("textbox", { name: `${documentTitle} 전체 원문 편집` });
  await editor.waitFor({ state: "visible" });
  return editor;
}

describe("documents editor layout", () => {
  beforeAll(async () => {
    harness = await startIsolatedNextBrowserHarness({
      slug: "documents-editor-layout",
      environment: { SAFECLAW_RISK_LEDGER_ENABLED: "false" },
      initialPath: "/documents",
      // 261214 PR-A: 옛 화면 리다이렉트
      componentRoutes: ["/documents", "/home"],
      portSalt: 3228,
      mode: process.env.SAFECLAW_BROWSER_TEST_MODE === "prod" ? "prod" : "dev"
    });
    baseUrl = harness.baseUrl;
    browser = harness.browser;
  }, 90_000);

  // 261214 PR-A: 옛 화면 리다이렉트
  // The public sample and feature grids are only rendered with the ledger on.
  let landing: IsolatedNextBrowserHarness | undefined;
  async function landingUrl() {
    landing ??= await startIsolatedNextBrowserHarness({
      slug: "documents-landing",
      environment: { SAFECLAW_RISK_LEDGER_ENABLED: "true" },
      initialPath: "/",
      portSalt: 3229,
      mode: process.env.SAFECLAW_BROWSER_TEST_MODE === "prod" ? "prod" : "dev"
    });
    return landing.baseUrl + "/";
  }

  afterAll(async () => {
    await Promise.all([landing?.stop(), harness?.stop()]);
  }, 90_000);

  afterEach(async () => {
    if (!browser) return;
    await Promise.all(browser.contexts().map((context) => context.close()));
  }, 30_000);

  it.each([1440, 1024, 390])("keeps document selection and risk inputs usable at %ipx", async (width) => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    const controls = page.locator(".safeclaw-mobile-core-list button, .safeclaw-document-review-launch");
    expect(await controls.count()).toBeGreaterThanOrEqual(4);
    const heights = await controls.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5);
    const details = page.getByTestId("risk-row-details").first();
    await details.locator(":scope > summary").click();
    const fields = page.getByTestId("risk-row-editor-row").first().locator("input, select");
    expect(await fields.count()).toBeGreaterThan(0);
    const radii = await fields.evaluateAll((elements) => elements.map((element) => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius)));
    for (const radius of radii) expect(radius).toBeLessThanOrEqual(2.2);
    await page.close();
  }, 60_000);

  it("keeps operational format labels out of the default rendered document surface", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });

    const visibleText = await page.locator("body").innerText();
    expect("DB 하네스 · 품질 계약").toMatch(DEFAULT_VISIBLE_OPERATIONAL_LABELS);
    expect(visibleText).not.toMatch(DEFAULT_VISIBLE_OPERATIONAL_LABELS);
  }, 90_000);

  it("keeps the 12-document human review workflow local, bounded, and stale-aware", async () => {
    if (!browser) throw new Error("Browser was not started");

    const cases = [
      { name: "desktop", width: 1440, height: 723, expectedColumns: 3 },
      { name: "mobile", width: 390, height: 723, expectedColumns: 1 }
    ];

    for (const viewport of cases) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => (
        document.querySelector(".safeclaw-module-shell")?.getAttribute("data-ready") === "true"
      ));

      const baselineBodyHeight = await page.evaluate(() => document.documentElement.scrollHeight);
      const launcherGeometry = await page.evaluate(() => {
        const reviewLaunch = document.querySelector<HTMLElement>('[data-testid="document-editorial-review-launch"]');
        const coreButtons = Array.from(document.querySelectorAll<HTMLElement>(
          '[data-testid="mobile-core-document-launcher"] .safeclaw-mobile-core-list button'
        ));
        if (!reviewLaunch || coreButtons.length !== 3) {
          throw new Error("Missing document review launcher geometry targets");
        }
        const reviewRect = reviewLaunch.getBoundingClientRect();
        const overlaps = coreButtons.filter((button) => {
          const buttonRect = button.getBoundingClientRect();
          return reviewRect.left < buttonRect.right
            && reviewRect.right > buttonRect.left
            && reviewRect.top < buttonRect.bottom
            && reviewRect.bottom > buttonRect.top;
        });
        return {
          reviewBottom: Math.round(reviewRect.bottom),
          viewportHeight: window.innerHeight,
          overlapCount: overlaps.length
        };
      });
      expect(launcherGeometry.overlapCount).toBe(0);
      expect(launcherGeometry.reviewBottom).toBeLessThanOrEqual(launcherGeometry.viewportHeight);
      const reviewRequests: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/api/")) reviewRequests.push(request.url());
      });

      const currentWorkpackBefore = await page.evaluate((key) => window.localStorage.getItem(key), CURRENT_WORKPACK_STORAGE_KEY);
      await page.getByTestId("document-editorial-review-launch").click();
      const dialog = page.getByTestId("document-editorial-review-dialog");
      await dialog.waitFor({ state: "visible" });
      await expect.poll(() => dialog.getByTestId("document-editorial-review-storage-status").innerText()).toBe(
        "이 문서팩의 로컬 검토 기록이 없습니다."
      );

      const geometry = await dialog.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const workbench = element.querySelector<HTMLElement>(".safeclaw-document-review-workbench");
        const columns = workbench
          ? getComputedStyle(workbench).gridTemplateColumns.split(" ").filter(Boolean).length
          : 0;
        const reviewKeys = Array.from(element.querySelectorAll<HTMLElement>("[data-review-document-key]"))
          .map((item) => item.dataset.reviewDocumentKey || "");
        const closeButton = element.querySelector<HTMLElement>(".safeclaw-document-review-close");
        if (!closeButton) throw new Error("Missing document review close button");
        const closeButtonRect = closeButton.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          bodyHeight: document.documentElement.scrollHeight,
          horizontalOverflow: element.scrollWidth > element.clientWidth,
          columns,
          reviewKeys,
          closeButtonWidth: Math.round(closeButtonRect.width),
          closeButtonHeight: Math.round(closeButtonRect.height)
        };
      });

      expect(geometry.top).toBeGreaterThanOrEqual(0);
      expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight);
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth);
      expect(geometry.bodyHeight).toBe(baselineBodyHeight);
      expect(geometry.horizontalOverflow).toBe(false);
      expect(geometry.columns).toBe(viewport.expectedColumns);
      expect(geometry.closeButtonWidth).toBeGreaterThanOrEqual(44);
      expect(geometry.closeButtonHeight).toBeGreaterThanOrEqual(44);
      expect(geometry.reviewKeys).toHaveLength(12);
      expect(new Set(geometry.reviewKeys).size).toBe(12);
      expect(geometry.reviewKeys).toContain("riskAssessmentDraft");
      expect(await dialog.getByLabel(/사람 검토 0\/12종 완료/u).count()).toBe(1);
      const mobileNavigator = dialog.getByTestId("document-review-mobile-nav");
      if (viewport.name === "mobile") {
        await expect.poll(() => mobileNavigator.isVisible()).toBe(true);
        const mobileSelect = mobileNavigator.getByRole("combobox", { name: "검토 문서 선택" });
        expect(await mobileSelect.locator("option").count()).toBe(12);
        expect(await mobileSelect.inputValue()).toBe("riskAssessmentDraft");
        await mobileSelect.selectOption("workPermitDraft");
        await expect.poll(() => dialog.locator("#document-editorial-review-panel h3").textContent()).toBe("안전작업허가 확인서");
        await mobileNavigator.getByRole("button", { name: "다음 검토 문서" }).click();
        expect(await mobileSelect.inputValue()).toBe("safetyEducationRecordDraft");
        await mobileNavigator.getByRole("button", { name: "이전 검토 문서" }).click();
        expect(await mobileSelect.inputValue()).toBe("workPermitDraft");
        for (const button of await mobileNavigator.getByRole("button").all()) {
          const box = await button.boundingBox();
          expect(box?.width || 0).toBeGreaterThanOrEqual(44);
          expect(box?.height || 0).toBeGreaterThanOrEqual(44);
        }
        await mobileSelect.selectOption("riskAssessmentDraft");
      } else {
        expect(await mobileNavigator.isVisible()).toBe(false);
      }
      const receiptButton = dialog.getByTestId("document-editorial-review-receipt-download");
      expect(await receiptButton.isDisabled()).toBe(true);
      await dialog.getByRole("textbox", { name: "검토자" }).fill("현장 검토자");

      const checklistCheckboxes = dialog.locator(".safeclaw-document-review-checks").getByRole("checkbox");
      expect(await checklistCheckboxes.count()).toBe(5);
      for (const checkbox of await checklistCheckboxes.all()) await checkbox.check();
      const findingCheckbox = dialog.getByTestId("document-editorial-findings").getByRole("checkbox");
      expect(await findingCheckbox.count()).toBe(1);
      expect(await dialog.getByRole("button", { name: "검토 완료로 표시" }).isDisabled()).toBe(true);
      await findingCheckbox.check();
      await dialog.getByRole("button", { name: "검토 완료로 표시" }).click();
      await dialog.getByLabel(/사람 검토 1\/12종 완료/u).waitFor({ state: "visible" });
      expect(await receiptButton.isDisabled()).toBe(true);
      expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);

      const currentWorkpackAfter = await page.evaluate((key) => window.localStorage.getItem(key), CURRENT_WORKPACK_STORAGE_KEY);
      const reviewStorage = await page.evaluate(() => (
        Object.keys(window.localStorage).filter((key) => key.startsWith("safeclaw.documentEditorialReview.v1:"))
      ));
      expect(currentWorkpackAfter).toBe(currentWorkpackBefore);
      expect(reviewStorage).toHaveLength(1);
      expect(reviewRequests).toEqual([]);

      await dialog.getByRole("button", { name: "문서 사람 검토 닫기" }).click();
      await page.reload({ waitUntil: "networkidle" });
      await page.getByTestId("document-editorial-review-launch").click();
      const restoredDialog = page.getByTestId("document-editorial-review-dialog");
      await restoredDialog.getByLabel(/사람 검토 1\/12종 완료/u).waitFor({ state: "visible" });
      await expect.poll(() => restoredDialog.getByTestId("document-editorial-review-storage-status").innerText()).toBe(
        "이 브라우저의 검토 기록과 검토자 정보를 복원했습니다."
      );
      expect(await restoredDialog.getByRole("textbox", { name: "검토자" }).inputValue()).toBe("현장 검토자");
      const persistedReviewer = await page.evaluate(() => {
        const reviewerKey = Object.keys(window.localStorage).find((key) => (
          key.startsWith("safeclaw.documentEditorialReviewReviewer.v1:")
        ));
        return reviewerKey ? window.localStorage.getItem(reviewerKey) : null;
      });
      expect(persistedReviewer).toBe("현장 검토자");

      if (viewport.name === "desktop") {
        const currentDialog = page.getByTestId("document-editorial-review-dialog");
        await currentDialog.getByRole("button", { name: "편집기로 열기" }).click();
        const sourceEditor = await openSourceEditor(page, "위험성평가표");
        await sourceEditor.fill(`${await sourceEditor.inputValue()}\n검토 후 변경 문구`);
        await expect.poll(async () => (
          page.getByTestId("document-editorial-review-launch").innerText()
        )).toContain("0/12");
        await page.getByTestId("document-editorial-review-launch").click();
        await page.getByTestId("document-editorial-review-dialog").getByText("검토 갱신 필요", { exact: true }).waitFor({ state: "visible" });
      }

      await context.close();
    }
  }, 120_000);

  it("shows a fail-visible status when local editorial review storage is unavailable", async () => {
    if (!browser) throw new Error("Browser was not started");
    const context = await browser.newContext({ viewport: { width: 390, height: 723 } });
    await context.addInitScript(() => {
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key.startsWith("safeclaw.documentEditorialReview")) {
          throw new DOMException("storage blocked for test", "QuotaExceededError");
        }
        return originalSetItem.call(this, key, value);
      };
    });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.getByTestId("document-editorial-review-launch").click();
    const dialog = page.getByTestId("document-editorial-review-dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByRole("textbox", { name: "검토자" }).fill("저장 실패 검토자");
    const storageStatus = dialog.getByTestId("document-editorial-review-storage-status");
    await expect.poll(() => storageStatus.getAttribute("data-status")).toBe("error");
    expect(await storageStatus.innerText()).toContain("복원하거나 저장할 수 없습니다");
    await context.close();
  }, 90_000);

  it("exports a complete local review receipt and relocks it when document text changes", async () => {
    if (!browser) throw new Error("Browser was not started");
    const context = await browser.newContext({ viewport: { width: 1440, height: 723 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => (
      document.querySelector(".safeclaw-module-shell")?.getAttribute("data-ready") === "true"
    ));

    const apiRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
    });
    await page.getByTestId("document-editorial-review-launch").click();
    const dialog = page.getByTestId("document-editorial-review-dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByRole("textbox", { name: "검토자" }).fill("안전관리자 홍길동");

    const tabs = dialog.getByRole("tablist", { name: "검토 문서 선택" }).getByRole("tab");
    expect(await tabs.count()).toBe(12);
    let findingReviewDocumentCount = 0;
    const reviewedTexts: Record<string, string> = {};
    for (let index = 0; index < 12; index += 1) {
      const tab = tabs.nth(index);
      await tab.click();
      const documentKey = await tab.getAttribute("data-review-document-key");
      if (!documentKey) throw new Error(`Document review tab ${index} has no document key`);
      reviewedTexts[documentKey] = await dialog.getByTestId("document-editorial-review-copy").innerText();
      const checkboxes = dialog.locator(".safeclaw-document-review-checks").getByRole("checkbox");
      expect(await checkboxes.count()).toBe(5);
      for (const checkbox of await checkboxes.all()) await checkbox.check();
      const findings = dialog.getByTestId("document-editorial-findings");
      if (await findings.count()) {
        findingReviewDocumentCount += 1;
        expect(await findings.getByRole("listitem").count()).toBeGreaterThan(0);
        const findingCheck = findings.getByRole("checkbox");
        expect(await findingCheck.isChecked()).toBe(false);
        expect(await dialog.getByRole("button", { name: "검토 완료로 표시" }).isDisabled()).toBe(true);
        await findingCheck.check();
      }
      await dialog.getByRole("button", { name: "검토 완료로 표시" }).click();
    }
    expect(findingReviewDocumentCount).toBeGreaterThan(0);

    await dialog.getByLabel(/사람 검토 12\/12종 완료/u).waitFor({ state: "visible" });
    const receiptButton = dialog.getByTestId("document-editorial-review-receipt-download");
    expect(await receiptButton.isEnabled()).toBe(true);
    const downloadPromise = page.waitForEvent("download");
    await receiptButton.click();
    const download = await downloadPromise;
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error("Document review receipt path is unavailable");
    const receipt = JSON.parse(await readFile(downloadPath, "utf8")) as {
      schemaVersion: string;
      reviewer: string;
      reviewedAt: string;
      generationFingerprint: string;
      canonicalDocumentCount: number;
      reviewerCheckCount: number;
      editorialFindingsFingerprint: string;
      editorialFindingCount: number;
      editorialFindingIds: string[];
      editorialFindingCounts: Record<string, number>;
      reviewCompletion: Record<string, boolean>;
      documents: Array<{
        key: string;
        completedAt: string;
        reviewedTextFingerprint: string;
        currentTextFingerprint: string;
        findingsReviewed: boolean;
        editorialFindingsFingerprint: string;
        editorialFindingIds: string[];
        editorialFindingCounts: Record<string, number>;
        checks: Record<string, boolean>;
      }>;
      mutationBoundary: Record<string, boolean | string>;
    };
    expect(receipt.schemaVersion).toBe("safeclaw-document-editorial-review-receipt/v2");
    expect(receipt.reviewer).toBe("안전관리자 홍길동");
    expect(receipt.reviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
    expect(receipt.generationFingerprint.length).toBeGreaterThan(0);
    expect(receipt.canonicalDocumentCount).toBe(12);
    expect(receipt.reviewerCheckCount).toBe(5);
    expect(receipt.editorialFindingsFingerprint.length).toBeGreaterThan(0);
    expect(receipt.editorialFindingCount).toBeGreaterThan(0);
    expect(receipt.editorialFindingIds).toHaveLength(receipt.editorialFindingCount);
    expect(Object.values(receipt.editorialFindingCounts).reduce((sum, count) => sum + count, 0)).toBe(receipt.editorialFindingCount);
    const sample = buildSampleWorkpack();
    const runnerUrl = pathToFileURL(path.resolve(process.cwd(), "scripts/safeclaw_editorial_review_runner.mjs")).href;
    const runnerSource = `
      import { reviewEditorialPayload } from ${JSON.stringify(runnerUrl)};
      const payload = ${JSON.stringify({ deliverables: reviewedTexts })};
      const result = reviewEditorialPayload(payload, ${JSON.stringify(sample.question)}, {});
      process.stdout.write(JSON.stringify({
        exactLineOveruseCount: result.exactLineOveruseCount,
        nearDuplicateLineOveruseCount: result.nearDuplicateLineOveruseCount,
        duplicateReviewCategoryCounts: result.duplicateReviewCategoryCounts,
      }));
    `;
    const runnerResult = spawnSync(process.execPath, ["--input-type=module", "-e", runnerSource], {
      cwd: process.cwd(),
      encoding: "utf8"
    });
    if (runnerResult.status !== 0) {
      throw new Error(`Editorial parity runner failed: ${runnerResult.stderr || runnerResult.stdout}`);
    }
    const canonicalFindings = JSON.parse(runnerResult.stdout) as {
      exactLineOveruseCount: number;
      nearDuplicateLineOveruseCount: number;
      duplicateReviewCategoryCounts: {
        exact: Record<string, number>;
        near: Record<string, number>;
      };
    };
    const canonicalCategoryCounts = [
      canonicalFindings.duplicateReviewCategoryCounts.exact,
      canonicalFindings.duplicateReviewCategoryCounts.near
    ].reduce<Record<string, number>>((combined, counts) => {
      Object.entries(counts).forEach(([category, count]) => {
        combined[category] = (combined[category] || 0) + count;
      });
      return combined;
    }, {});
    expect(receipt.editorialFindingCounts).toEqual(canonicalCategoryCounts);
    expect(receipt.editorialFindingCount).toBe(
      canonicalFindings.exactLineOveruseCount + canonicalFindings.nearDuplicateLineOveruseCount
    );
    expect(receipt.reviewCompletion).toEqual({
      localChecklistCompleted: true,
      editorialFindingsReviewed: true,
      reviewerSelfAttested: true,
      reviewerIdentityVerified: false,
      serverRecorded: false,
      approvalGranted: false
    });
    expect(receipt.documents).toHaveLength(12);
    expect(new Set(receipt.documents.map((document) => document.key)).size).toBe(12);
    expect(receipt.documents.every((document) => (
      document.completedAt.length > 0
      && document.reviewedTextFingerprint === document.currentTextFingerprint
      && document.findingsReviewed === true
      && document.editorialFindingsFingerprint.length > 0
      && document.editorialFindingIds.length === Object.values(document.editorialFindingCounts).reduce((sum, count) => sum + count, 0)
      && Object.values(document.checks).filter(Boolean).length === 5
    ))).toBe(true);
    expect(receipt.mutationBoundary).toMatchObject({
      dbMutationPerformed: false,
      providerDispatchCalled: false,
      shareSessionCreated: false,
      vectorRuntimeCalled: false,
      wikiPublished: false,
      koshaRegistryMutationPerformed: false,
      exactSavedShareVerdict: "MISSING_EVIDENCE"
    });
    expect(apiRequests).toEqual([]);

    await dialog.getByRole("button", { name: "문서 사람 검토 닫기" }).click();
    const sourceEditor = await openSourceEditor(page, "위험성평가표");
    await sourceEditor.fill(`${await sourceEditor.inputValue()}\n영수증 이후 변경 문구`);
    await page.getByTestId("document-editorial-review-launch").click();
    const reopenedDialog = page.getByTestId("document-editorial-review-dialog");
    await reopenedDialog.getByText("검토 갱신 필요", { exact: true }).waitFor({ state: "visible" });
    expect(await reopenedDialog.getByTestId("document-editorial-review-receipt-download").isDisabled()).toBe(true);
    expect(apiRequests).toEqual([]);

    await context.close();
  }, 180_000);

  it("supports keyboard and screen-reader navigation in the document review cockpit", async () => {
    if (!browser) throw new Error("Browser was not started");
    const context = await browser.newContext({ viewport: { width: 1440, height: 723 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => (
      document.querySelector(".safeclaw-module-shell")?.getAttribute("data-ready") === "true"
    ));

    const launch = page.getByTestId("document-editorial-review-launch");
    await launch.focus();
    await launch.click();
    const dialog = page.getByTestId("document-editorial-review-dialog");
    await dialog.waitFor({ state: "visible" });
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")))
      .toBe("문서 사람 검토 닫기");
    expect(await dialog.getAttribute("aria-describedby")).toBe("document-editorial-review-description");
    expect(await dialog.locator("#document-editorial-review-description").count()).toBe(1);
    expect(await dialog.getByLabel(/사람 검토 0\/12종 완료/u).getAttribute("aria-live")).toBe("polite");

    const tablist = dialog.getByRole("tablist", { name: "검토 문서 선택" });
    expect(await tablist.getAttribute("aria-orientation")).toBe("vertical");
    const tabs = tablist.getByRole("tab");
    expect(await tabs.count()).toBe(12);
    expect(await tabs.nth(0).getAttribute("aria-selected")).toBe("true");
    expect(await tabs.nth(0).getAttribute("tabindex")).toBe("0");
    expect(await tabs.nth(1).getAttribute("tabindex")).toBe("-1");

    await tabs.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => tabs.nth(1).getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-review-document-key")))
      .toBe(await tabs.nth(1).getAttribute("data-review-document-key"));
    const secondTabId = await tabs.nth(1).getAttribute("id");
    const tabpanel = dialog.getByRole("tabpanel");
    expect(await tabpanel.count()).toBe(1);
    expect(await tabs.nth(1).getAttribute("aria-controls")).toBe(await tabpanel.getAttribute("id"));
    expect(await tabpanel.getAttribute("aria-labelledby")).toBe(secondTabId);

    await page.keyboard.press("End");
    await expect.poll(() => tabs.nth(11).getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-review-document-key")))
      .toBe(await tabs.nth(11).getAttribute("data-review-document-key"));
    await page.keyboard.press("Home");
    await expect.poll(() => tabs.nth(0).getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-review-document-key")))
      .toBe(await tabs.nth(0).getAttribute("data-review-document-key"));
    expect(await tabs.nth(0).getAttribute("aria-controls")).toBe(await tabpanel.getAttribute("id"));
    expect(await tabpanel.getAttribute("aria-labelledby")).toBe(await tabs.nth(0).getAttribute("id"));

    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await expect.poll(() => launch.evaluate((element) => document.activeElement === element)).toBe(true);

    await context.close();
  }, 90_000);

  it("bounds the default documents route editor as a viewport-first cockpit", async () => {
    if (!browser) throw new Error("Browser was not started");

    const cases = [
      {
        name: "desktop short",
        width: 1440,
        height: 723,
        maxRatio: 1.5,
        maxShellTop: 360,
        maxEditorTop: 360,
        minShellHeight: 360
      },
      {
        name: "mobile",
        width: 390,
        height: 844,
        maxRatio: 1.35,
        maxShellTop: 520,
        maxEditorTop: 650,
        minShellHeight: 300
      }
    ] as const;

    for (const viewport of cases) {
      const page = await browser.newPage({ viewport });
      await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => new Promise((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve(true)));
      }));
      // 문서 창은 열린 뒤 첫 위험행 쪽으로 스스로 내려간다(로컬 측정 약 0.3초). 그 이동이 끝난 자리에서 잰다.
      await expect.poll(() => page.evaluate(() => {
        const shell = document.querySelector(".workpack-shell")?.getBoundingClientRect().bottom ?? 0;
        const head = document.querySelector('[data-testid="risk-row-editor-row"] summary')?.getBoundingClientRect().bottom ?? Infinity;
        return head < shell;
      }), { timeout: 5_000 }).toBe(true);

      const metrics = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`Missing documents cockpit selector: ${selector}`);
          const bounds = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          return {
            top: Math.round(bounds.top),
            bottom: Math.round(bounds.bottom),
            height: Math.round(bounds.height),
            overflowY: style.overflowY
          };
        };
        const optionalRect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const bounds = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          return {
            top: Math.round(bounds.top),
            bottom: Math.round(bounds.bottom),
            height: Math.round(bounds.height),
            overflowY: style.overflowY
          };
        };

        return {
          viewportHeight: window.innerHeight,
          bodyHeight: document.documentElement.scrollHeight,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          workpackShell: rect(".workpack-shell"),
          documentEditor: rect(".document-editor"),
          mobileCoreLauncher: rect('[data-testid="mobile-core-document-launcher"]'),
          toolbar: rect(".document-toolbar"),
          fieldStrip: rect('[data-testid="document-section-field-strip"]'),
          sectionActions: rect('[data-testid="document-section-actions"]'),
          firstSectionTextarea: optionalRect(".document-section-textarea"),
          riskRowsEditor: rect('[data-testid="risk-rows-editor"]'),
          firstRiskRow: rect('[data-testid="risk-row-editor-row"]'),
          firstRiskRowHeader: rect('[data-testid="risk-row-editor-row"] summary'),
          firstRiskHazardField: rect('[aria-label="행 1 유해·위험요인"]'),
          secondaryTools: rect('[data-testid="editor-secondary-tools"]'),
          workpackShellClientWidth: document.querySelector<HTMLElement>(".workpack-shell")?.clientWidth || 0,
          workpackShellScrollWidth: document.querySelector<HTMLElement>(".workpack-shell")?.scrollWidth || 0,
          workpackShellScrollHeight: document.querySelector<HTMLElement>(".workpack-shell")?.scrollHeight || 0,
          moduleRailClientHeight: document.querySelector<HTMLElement>(".safeclaw-module-rail")?.clientHeight || 0,
          moduleRailScrollHeight: document.querySelector<HTMLElement>(".safeclaw-module-rail")?.scrollHeight || 0,
          firstRiskRowClientWidth: document.querySelector<HTMLElement>('[data-testid="risk-row-editor-row"]')?.clientWidth || 0,
          firstRiskRowScrollWidth: document.querySelector<HTMLElement>('[data-testid="risk-row-editor-row"]')?.scrollWidth || 0,
          riskRowSelectorCount: document.querySelectorAll('[data-testid="risk-row-selector"]').length,
          mountedRiskRowPanelCount: document.querySelectorAll('[data-testid="risk-row-editor-row"]').length,
          defaultOpenSectionCount: Array.from(
            document.querySelectorAll<HTMLDetailsElement>('[data-testid="document-section-accordion"]')
          ).filter((section) => section.open).length,
          fieldStripText: document.querySelector('[data-testid="document-section-field-strip"]')?.textContent?.replace(/\s+/gu, " ").trim() || "",
          firstRiskRowHeaderText: document.querySelector('[data-testid="risk-row-editor-row"] summary')?.textContent?.replace(/\s+/gu, " ").trim() || "",
          sourceSectionDrawerOpen: document.querySelector<HTMLDetailsElement>('[data-testid="risk-source-section-drawer"]')?.open ?? null,
          actionTexts: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="document-section-actions"] button'))
            .map((button) => button.textContent?.replace(/\s+/gu, " ").trim()),
          actionHeights: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="document-section-actions"] button'))
            .map((button) => Math.round(button.getBoundingClientRect().height)),
          riskRowSelectorHeights: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="risk-row-selector"]'))
            .map((button) => Math.round(button.getBoundingClientRect().height)),
          fieldChipMetrics: Array.from(document.querySelectorAll<HTMLElement>('[data-testid="document-section-field-strip"] span'))
            .map((chip) => {
              const strong = chip.querySelector<HTMLElement>("strong");
              const bounds = chip.getBoundingClientRect();
              return {
                width: Math.round(bounds.width),
                text: strong?.textContent?.trim() || "",
                textClientWidth: strong?.clientWidth || 0,
                textScrollWidth: strong?.scrollWidth || 0
              };
            }),
          selectedDocumentTitle: document.querySelector(".document-toolbar .h2")?.textContent?.trim() || "",
          riskLauncherPressed: document.querySelector<HTMLButtonElement>(
            '[data-testid="mobile-core-document-launcher"] button[data-document-key="riskAssessmentDraft"]'
          )?.getAttribute("aria-pressed") || ""
        };
      });

      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
      expect(metrics.workpackShellScrollWidth).toBeLessThanOrEqual(metrics.workpackShellClientWidth + 1);
      expect(metrics.firstRiskRowScrollWidth).toBeLessThanOrEqual(metrics.firstRiskRowClientWidth + 1);
      if (viewport.name === "desktop short") {
        expect(metrics.moduleRailScrollHeight).toBeLessThanOrEqual(metrics.moduleRailClientHeight);
      }
      expect(metrics.bodyHeight / metrics.viewportHeight).toBeLessThanOrEqual(viewport.maxRatio);
      expect(metrics.selectedDocumentTitle).toBe("위험성평가표");
      expect(metrics.workpackShell.overflowY).toBe("auto");
      expect(metrics.workpackShell.top).toBeLessThanOrEqual(viewport.maxShellTop);
      expect(metrics.documentEditor.top).toBeLessThanOrEqual(viewport.maxEditorTop);
      expect(metrics.workpackShell.height).toBeGreaterThanOrEqual(viewport.minShellHeight);
      expect(metrics.workpackShell.bottom).toBeLessThanOrEqual(metrics.viewportHeight);
      expect(metrics.mobileCoreLauncher.bottom).toBeLessThanOrEqual(metrics.viewportHeight);
      expect(metrics.riskRowsEditor.top).toBeLessThan(metrics.workpackShell.bottom);
      expect(metrics.firstRiskRowHeader.top).toBeGreaterThanOrEqual(metrics.toolbar.bottom + 4);
      expect(metrics.firstRiskRowHeader.bottom).toBeLessThan(metrics.workpackShell.bottom);
      expect(metrics.fieldStripText).toContain("첫 위험행");
      expect(metrics.fieldStripText).toContain("4M");
      expect(metrics.fieldStripText).toContain("근거");
      expect(metrics.firstRiskRowHeaderText).toContain("근거");
      expect(metrics.firstRiskRowHeaderText).toContain("확인");
      expect(metrics.actionTexts).toEqual(["근거 보기", "점검 보기"]);
      expect(metrics.actionHeights.every((height) => height >= 44)).toBe(true);
      expect(metrics.riskRowSelectorHeights.every((height) => height >= 44)).toBe(true);
      expect(metrics.fieldStrip.top).toBeGreaterThanOrEqual(metrics.toolbar.bottom + 4);
      expect(metrics.fieldStrip.bottom).toBeLessThanOrEqual(metrics.workpackShell.bottom);
      expect(metrics.sectionActions.top).toBeGreaterThanOrEqual(metrics.fieldStrip.bottom);
      expect(metrics.sectionActions.bottom).toBeLessThanOrEqual(metrics.workpackShell.bottom);
      expect(metrics.riskRowsEditor.top).toBeGreaterThanOrEqual(metrics.sectionActions.bottom);
      expect(metrics.firstSectionTextarea).toBeNull();
      if (viewport.name !== "mobile") {
        expect(metrics.firstRiskHazardField.top).toBeLessThan(metrics.workpackShell.bottom);
        expect(Math.min(metrics.firstRiskHazardField.bottom, metrics.workpackShell.bottom) - metrics.firstRiskHazardField.top).toBeGreaterThanOrEqual(50);
      }
      expect(metrics.defaultOpenSectionCount).toBe(0);
      expect(metrics.sourceSectionDrawerOpen).toBeNull();
      expect(metrics.riskRowSelectorCount).toBeGreaterThanOrEqual(1);
      expect(metrics.mountedRiskRowPanelCount).toBe(1);
      expect(metrics.workpackShellScrollHeight / metrics.workpackShell.height).toBeLessThanOrEqual(
        viewport.name === "mobile" ? 2.25 : 2.05
      );
      if (viewport.name === "mobile") {
        expect(metrics.riskLauncherPressed).toBe("true");
        expect(metrics.firstRiskRowHeader.bottom).toBeLessThan(metrics.workpackShell.bottom);
        expect(metrics.sectionActions.bottom).toBeLessThanOrEqual(760);
        expect(metrics.firstRiskHazardField.top).toBeLessThanOrEqual(metrics.viewportHeight);
        expect(metrics.workpackShellScrollHeight).toBeLessThanOrEqual(1500);
        expect(metrics.secondaryTools.height).toBeLessThanOrEqual(150);
        expect(metrics.fieldChipMetrics).toHaveLength(3);
        metrics.fieldChipMetrics.forEach((chip) => {
          expect(chip.width).toBeGreaterThanOrEqual(84);
          expect(chip.textClientWidth).toBeGreaterThanOrEqual(Math.min(chip.textScrollWidth, 60));
        });
      }

      await page.locator('[data-testid="mobile-core-document-launcher"] button[data-document-key="riskAssessmentDraft"]').click();
      await page.waitForFunction(() => {
        const shell = document.querySelector(".workpack-shell")?.getBoundingClientRect();
        const toolbar = document.querySelector(".document-toolbar")?.getBoundingClientRect();
        const fieldStrip = document.querySelector('[data-testid="document-section-field-strip"]')?.getBoundingClientRect();
        const actions = document.querySelector('[data-testid="document-section-actions"]')?.getBoundingClientRect();
        const firstRiskRowHeader = document.querySelector('[data-testid="risk-row-editor-row"] summary')?.getBoundingClientRect();
        const firstRiskHazardField = document.querySelector('[aria-label="행 1 유해·위험요인"]')?.getBoundingClientRect();
        return Boolean(
          shell
            && toolbar
            && fieldStrip
            && actions
            && firstRiskRowHeader
            && firstRiskHazardField
            && fieldStrip.top >= toolbar.bottom + 4
            && actions.bottom <= shell.bottom
            && firstRiskRowHeader.bottom <= window.innerHeight
            && firstRiskHazardField.top <= window.innerHeight
        );
      }, undefined, { timeout: 1_000 });
      const reselectMetrics = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`Missing reselect selector: ${selector}`);
          const bounds = element.getBoundingClientRect();
          return {
            top: Math.round(bounds.top),
            bottom: Math.round(bounds.bottom),
            height: Math.round(bounds.height)
          };
        };
        const optionalRect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const bounds = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          return {
            top: Math.round(bounds.top),
            bottom: Math.round(bounds.bottom),
            height: Math.round(bounds.height),
            overflowY: style.overflowY
          };
        };
        return {
          viewportHeight: window.innerHeight,
          workpackShell: rect(".workpack-shell"),
          toolbar: rect(".document-toolbar"),
          fieldStrip: rect('[data-testid="document-section-field-strip"]'),
          sectionActions: rect('[data-testid="document-section-actions"]'),
          firstRiskRowHeader: rect('[data-testid="risk-row-editor-row"] summary'),
          firstRiskHazardField: rect('[aria-label="행 1 유해·위험요인"]'),
          firstSectionTextarea: optionalRect(".document-section-textarea"),
          selectedDocumentTitle: document.querySelector(".document-toolbar .h2")?.textContent?.trim() || "",
          workpackShellScrollHeight: document.querySelector<HTMLElement>(".workpack-shell")?.scrollHeight || 0
        };
      });
      expect(reselectMetrics.selectedDocumentTitle).toBe("위험성평가표");
      expect(reselectMetrics.fieldStrip.top).toBeGreaterThanOrEqual(reselectMetrics.toolbar.bottom + 4);
      expect(reselectMetrics.sectionActions.bottom).toBeLessThanOrEqual(reselectMetrics.workpackShell.bottom);
      expect(reselectMetrics.firstRiskRowHeader.bottom).toBeLessThanOrEqual(reselectMetrics.viewportHeight);
      expect(reselectMetrics.firstRiskHazardField.top).toBeLessThanOrEqual(reselectMetrics.viewportHeight);
      expect(reselectMetrics.firstSectionTextarea).toBeNull();
      if (viewport.name === "mobile") {
        expect(reselectMetrics.sectionActions.bottom).toBeLessThanOrEqual(760);
        expect(reselectMetrics.workpackShellScrollHeight).toBeLessThanOrEqual(1500);
      }

      await page.close();
    }
  }, 90_000);

  it("keeps every raw document drilldown inside the bounded workbench", async () => {
    if (!browser) throw new Error("Browser was not started");

    const documentKeys = [
      "riskAssessmentDraft",
      "tbmBriefing",
      "tbmLogDraft",
      "workpackSummaryDraft",
      "workPlanDraft",
      "workPermitDraft",
      "safetyEducationRecordDraft",
      "emergencyResponseDraft",
      "photoEvidenceDraft",
      "foreignWorkerBriefing",
      "foreignWorkerTransmission",
      "kakaoMessage"
    ] as const;
    const viewports = [
      { name: "desktop short", width: 1440, height: 723 },
      { name: "mobile short", width: 390, height: 723 }
    ] as const;

    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport });
      await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });

      for (const documentKey of documentKeys) {
        await selectDocumentFromWorkbench(page, documentKey);
        await expect.poll(
          async () => page.getByRole("button", { name: "구조화", exact: true }).getAttribute("aria-pressed")
        ).toBe("true");
        await page.getByRole("button", { name: "원문", exact: true }).click();
        const sourceEditor = page.getByTestId("document-source-editor");
        await sourceEditor.waitFor({ state: "visible" });
        await expect.poll(async () => page.getByRole("button", { name: "원문", exact: true }).getAttribute("aria-pressed"))
          .toBe("true");
        await expect.poll(
          async () => sourceEditor.evaluate((element) => Math.round(element.getBoundingClientRect().bottom)),
          { timeout: 2_000 }
        ).toBeLessThanOrEqual(viewport.height);
        await expect.poll(async () => sourceEditor.evaluate((element) => {
          const source = element as HTMLTextAreaElement;
          const bounds = source.getBoundingClientRect();
          const style = getComputedStyle(source);
          const shell = document.querySelector<HTMLElement>('[data-testid="workpack-editor-workspace"]');
          return {
            pageHeight: document.documentElement.scrollHeight,
            viewportHeight: window.innerHeight,
            horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            shellRatio: shell ? shell.scrollHeight / Math.max(shell.clientHeight, 1) : Number.POSITIVE_INFINITY,
            sourceTop: Math.round(bounds.top),
            sourceBottom: Math.round(bounds.bottom),
            sourceClientHeight: source.clientHeight,
            sourceNeedsScroll: source.scrollHeight > source.clientHeight + 1,
            sourceOverflowY: style.overflowY,
            sourceMinHeight: style.minHeight,
            sourceMaxHeight: style.maxHeight,
            sourceClassName: source.className,
            structuredEditorVisibleCount: Array.from(document.querySelectorAll('[data-testid="document-structured-editor"]'))
              .filter((candidate) => {
                const rect = candidate.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
              }).length,
            sourceEditorVisibleCount: Array.from(document.querySelectorAll('[data-testid="document-source-editor"]'))
              .filter((candidate) => {
                const rect = candidate.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0;
              }).length
          };
        })).toMatchObject({
          pageHeight: expect.any(Number),
          viewportHeight: viewport.height,
          horizontalOverflow: false,
          structuredEditorVisibleCount: 0,
          sourceEditorVisibleCount: 1
        });

        const metrics = await sourceEditor.evaluate((element) => {
          const source = element as HTMLTextAreaElement;
          const bounds = source.getBoundingClientRect();
          const style = getComputedStyle(source);
          const shell = document.querySelector<HTMLElement>('[data-testid="workpack-editor-workspace"]');
          const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
          const shellRect = shell?.getBoundingClientRect();
          const toolbarRect = toolbar?.getBoundingClientRect();
          return {
            pageHeight: document.documentElement.scrollHeight,
            shellRatio: shell ? shell.scrollHeight / Math.max(shell.clientHeight, 1) : Number.POSITIVE_INFINITY,
            shellScrollTop: shell?.scrollTop ?? -1,
            shellMaxScrollTop: shell ? shell.scrollHeight - shell.clientHeight : -1,
            shellTop: shellRect ? Math.round(shellRect.top) : -1,
            shellBottom: shellRect ? Math.round(shellRect.bottom) : -1,
            toolbarTop: toolbarRect ? Math.round(toolbarRect.top) : -1,
            toolbarBottom: toolbarRect ? Math.round(toolbarRect.bottom) : -1,
            sourceTop: Math.round(bounds.top),
            sourceBottom: Math.round(bounds.bottom),
            sourceClientHeight: source.clientHeight,
            sourceNeedsScroll: source.scrollHeight > source.clientHeight + 1,
            sourceOverflowY: style.overflowY,
            sourceMinHeight: style.minHeight,
            sourceMaxHeight: style.maxHeight,
            sourceClassName: source.className
          };
        });
        expect(metrics.pageHeight).toBeLessThanOrEqual(viewport.height + 8);
        expect(metrics.shellRatio).toBeLessThanOrEqual(3);
        expect(metrics.sourceTop).toBeGreaterThanOrEqual(0);
        expect(
          metrics.sourceBottom,
          `${viewport.name}/${documentKey}: ${JSON.stringify(metrics)}`
        ).toBeLessThanOrEqual(viewport.height);
        expect(metrics.sourceClientHeight).toBeLessThanOrEqual(320);
        if (metrics.sourceNeedsScroll) expect(metrics.sourceOverflowY).toBe("auto");
      }

      await page.close();
    }
  }, 180_000);

  it("renders actual message samples and an empty permit with document-specific structured sections", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 391, height: 844 } });
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = "";
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });

    const cases = [
      {
        key: "foreignWorkerTransmission",
        labels: ["공지 기본 정보", "쉬운 한국어", "다국어 안내", "관리자 확인"]
      },
      {
        key: "kakaoMessage",
        labels: ["현장·작업", "핵심 위험", "필수 조치", "시작 전 확인"]
      },
      {
        key: "workPermitDraft",
        labels: ["허가 기본 정보", "작업 전 허가조건", "격리·보호구 확인", "작업 종료 확인"]
      }
    ];

    for (const documentCase of cases) {
      await selectDocumentFromWorkbench(page, documentCase.key);
      const editor = page.getByTestId("document-structured-editor");
      await editor.waitFor({ state: "visible" });
      await expect.poll(() => editor.getByTestId("document-section-tab").locator("strong").allTextContents())
        .toEqual(documentCase.labels);
      expect(await editor.locator(".document-section-textarea").count()).toBe(1);
      await expect.poll(() => editor.getByTestId("document-section-detail").textContent())
        .toContain(documentCase.labels[0]);
      await editor.getByTestId("document-section-tab").last().click();
      await expect.poll(() => editor.getByTestId("document-section-detail").textContent())
        .toContain(documentCase.labels.at(-1) || "");
      await editor.getByTestId("document-section-tab").last().focus();
      await page.keyboard.press("Home");
      await expect.poll(() => editor.getByTestId("document-section-detail").textContent())
        .toContain(documentCase.labels[0]);
      expect(await editor.locator(".document-section-textarea").count()).toBe(1);
    }
  }, 90_000);

  it("keeps selected document section actions inside the short viewport", async () => {
    if (!browser) throw new Error("Browser was not started");

    for (const viewport of [
      { width: 1440, height: 723 },
      { width: 390, height: 723 }
    ]) {
      const page = await browser.newPage({ viewport });
      await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
      await selectDocumentFromWorkbench(page, "workPlanDraft");
      await page.getByTestId("document-section-detail").waitFor({ state: "visible" });
      await expect.poll(() => page.evaluate(() => {
        const shell = document.querySelector(".workpack-shell")?.getBoundingClientRect();
        const actions = document.querySelector('[data-testid="document-section-actions"]')?.getBoundingClientRect();
        if (!shell || !actions) return false;
        return actions.bottom <= Math.min(shell.bottom, window.innerHeight);
      })).toBe(true);

      const metrics = await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>(".workpack-shell");
        const actions = document.querySelector<HTMLElement>('[data-testid="document-section-actions"]');
        const sectionIndex = document.querySelector<HTMLElement>('[data-testid="document-section-index"]');
        const sectionDetails = document.querySelectorAll('[data-testid="document-section-detail"]');
        const sectionTextareas = document.querySelectorAll(".document-section-textarea");
        if (!shell || !actions || !sectionIndex) throw new Error("Selected section cockpit is unavailable");
        const sectionTabs = Array.from(sectionIndex.querySelectorAll<HTMLButtonElement>('[data-testid="document-section-tab"]'));
        return {
          viewportHeight: window.innerHeight,
          shellBottom: Math.round(shell.getBoundingClientRect().bottom),
          actionBottom: Math.round(actions.getBoundingClientRect().bottom),
          sectionIndexDisplay: window.getComputedStyle(sectionIndex).display,
          sectionIndexClientWidth: sectionIndex.clientWidth,
          sectionIndexScrollWidth: sectionIndex.scrollWidth,
          sectionDetailCount: sectionDetails.length,
          sectionTextareaCount: sectionTextareas.length,
          sectionTabCount: sectionTabs.length,
          selectedSectionTabCount: sectionTabs.filter((tab) => tab.getAttribute("aria-selected") === "true").length,
          filledSectionTabCount: sectionTabs.filter((tab) => tab.dataset.sectionState === "filled").length,
          emptySectionTabCount: sectionTabs.filter((tab) => tab.dataset.sectionState === "empty").length,
          sectionTabLabels: sectionTabs.map((tab) => tab.getAttribute("aria-label")),
          sectionTabHeights: sectionTabs.map((tab) => Math.round(tab.getBoundingClientRect().height)),
          selectedSectionTabBoxShadow: getComputedStyle(sectionTabs.find((tab) => tab.getAttribute("aria-selected") === "true")!).boxShadow,
          sectionLabelWhiteSpace: getComputedStyle(sectionTabs[0].querySelector("strong")!).whiteSpace,
          horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      });

      expect(metrics.actionBottom).toBeLessThanOrEqual(metrics.viewportHeight);
      expect(metrics.actionBottom).toBeLessThanOrEqual(metrics.shellBottom);
      expect(metrics.sectionIndexDisplay).toBe("flex");
      if (viewport.width === 390) {
        expect(metrics.sectionIndexScrollWidth).toBeGreaterThan(metrics.sectionIndexClientWidth);
      }
      expect(metrics.sectionDetailCount).toBe(1);
      expect(metrics.sectionTextareaCount).toBe(1);
      // 작업계획서는 별표4 호별 고정 양식이라 절 수가 작업 유형에 따라 달라진다(WP-04).
      const samplePlanSections = buildSampleWorkpack().deliverables.workPlanDraft.match(/^\[[^\]\n]+\]$/gmu)?.length ?? 0;
      expect(samplePlanSections).toBeGreaterThanOrEqual(5);
      expect(metrics.sectionTabCount).toBe(samplePlanSections);
      expect(metrics.selectedSectionTabCount).toBe(1);
      expect(metrics.filledSectionTabCount).toBe(samplePlanSections);
      expect(metrics.emptySectionTabCount).toBe(0);
      expect(metrics.sectionTabLabels.every((label) => label?.includes("줄 작성됨"))).toBe(true);
      expect(metrics.sectionTabHeights.every((height) => height >= 44)).toBe(true);
      expect(metrics.selectedSectionTabBoxShadow).not.toBe("none");
      expect(metrics.sectionLabelWhiteSpace).toBe("normal");
      expect(metrics.horizontalOverflow).toBe(false);
      await page.close();
    }
  }, 90_000);

  it("preserves mobile authoring margin below the first TBM action", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 723 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "tbmBriefing");

    const metrics = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>(".safeclaw-page-decision-header");
      const eyebrow = document.querySelector<HTMLElement>(".safeclaw-page-decision-copy .safeclaw-module-eyebrow");
      const shell = document.querySelector<HTMLElement>(".workpack-shell");
      const actions = document.querySelector<HTMLElement>('[data-testid="document-section-actions"]');
      if (!header || !eyebrow || !shell || !actions) throw new Error("Missing mobile authoring margin target");
      const shellRect = shell.getBoundingClientRect();
      const actionRect = actions.getBoundingClientRect();
      return {
        pageHeight: document.documentElement.scrollHeight,
        viewportHeight: window.innerHeight,
        headerHeight: Math.round(header.getBoundingClientRect().height),
        eyebrowDisplay: getComputedStyle(eyebrow).display,
        shellBottom: Math.round(shellRect.bottom),
        firstActionBottom: Math.round(actionRect.bottom),
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      };
    });

    expect(metrics.pageHeight).toBeLessThanOrEqual(metrics.viewportHeight + 8);
    expect(metrics.headerHeight).toBeLessThanOrEqual(44);
    expect(metrics.eyebrowDisplay).toBe("none");
    expect(metrics.firstActionBottom).toBeLessThanOrEqual(metrics.shellBottom - 32);
    expect(metrics.horizontalOverflow).toBe(false);
    await page.close();
  }, 90_000);

  it("round-trips a structured editor change into canonical XLSX rows without stale payload or truncation", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sample = buildSampleWorkpack();
    sample.deliverables.workPlanStructured = {
      workOverview: {
        workName: "STALE_BROWSER_STRUCTURED_WORK_NAME",
        description: "STALE_BROWSER_STRUCTURED_DESCRIPTION",
        workerCount: sample.scenario.workerCount,
        location: sample.scenario.siteName,
        condition: sample.scenario.weatherNote,
        equipment: []
      },
      workSteps: [],
      stopCriteria: [],
      emergencyResponse: { contacts: [], evacRoute: "현장 확인", firstAid: "현장 확인" },
      approvers: { author: "작성자", reviewer: "검토자", approver: "승인자" }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPlanDraft");
    const editedLines = Array.from({ length: 27 }, (_, index) => `- UI_CANONICAL_ROW_${index}`).join("\n");
    await page.getByTestId("document-structured-editor").locator(".document-section-textarea").first().fill(editedLines);

    const { payload, workbook } = await exportSelectedXlsx(page);
    const workbookText = readWorkbookText(workbook);

    expect(payload).toMatchObject({ mode: "workPlanStructured", edited: true });
    expect(workbookText).toContain("UI_CANONICAL_ROW_0");
    expect(workbookText).toContain("UI_CANONICAL_ROW_26");
    expect(workbookText).not.toContain("STALE_BROWSER_STRUCTURED_WORK_NAME");
    expect(workbookText).not.toContain("STALE_BROWSER_STRUCTURED_DESCRIPTION");
    expect(workbookText).not.toContain("사용자 편집 반영");
  }, 90_000);

  it("edits canonical risk rows and drops them from export after freeform prose diverges", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sample = buildSampleWorkpack();
    const canonicalRow = {
      controlId: "CTRL-UI-001",
      location: sample.scenario.siteName,
      process: "외벽 도장",
      task: "이동식 비계 작업",
      equipment: "이동식 비계",
      hazard: "STALE_CANONICAL_UI_HAZARD",
      fourM: "Machine" as const,
      accidentType: "fall" as const,
      currentControls: "안전난간 설치 상태 확인",
      likelihood: 3,
      severity: 4,
      riskLevel: "high" as const,
      additionalControls: "강풍 시 작업중지",
      owner: "관리감독자",
      due: "현장 확인",
      verification: "작업 전 사진 확인",
      verificationStatus: "planned" as const,
      verificationDate: "현장 확인",
      verificationChecker: "안전관리자",
      whyLikelihood: "반복 노출",
      whySeverity: "추락 시 중상 가능",
      evidenceRefs: ["현장 작업계획"]
    };
    sample.structured = {
      riskAssessmentRows: [canonicalRow],
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    await page.getByRole("button", { name: "구조 편집으로 전환" }).click();
    const hazardInput = page.getByRole("textbox", { name: "행 1 유해·위험요인" });
    await hazardInput.fill("CANONICAL_UI_EDITED_HAZARD");

    const canonicalExport = await exportSelectedXlsx(page);
    expect(canonicalExport.payload).toMatchObject({
      mode: "single",
      edited: false,
      riskAssessmentRows: [{ hazard: "CANONICAL_UI_EDITED_HAZARD" }]
    });
    expect(readWorkbookText(canonicalExport.workbook)).toContain("CANONICAL_UI_EDITED_HAZARD");
    expect(readWorkbookText(canonicalExport.workbook)).not.toContain("STALE_CANONICAL_UI_HAZARD");

    await page.getByRole("button", { name: "원문" }).click();
    const source = page.getByRole("textbox", { name: "위험성평가표 전체 원문 편집" });
    await source.fill(`${await source.inputValue()}\nFREEFORM_PROSE_DIVERGENCE`);

    const freeformExport = await exportSelectedXlsx(page);
    expect(freeformExport.payload).toMatchObject({ mode: "single", edited: true });
    expect(freeformExport.payload).not.toHaveProperty("riskAssessmentRows");
  }, 90_000);

  it("distinguishes saved risk rows that share the same task name", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 723 } });
    const sample = buildSampleWorkpack();
    const riskRows = (sample.structured?.riskAssessmentRows ?? []).map((row, index) => ({
      ...row,
      task: "동일 외벽 도장 작업",
      hazard: [
        "비계 승강 중 추락",
        "강풍 중 자재 낙하",
        "지게차 동선 작업자 충돌"
      ][index] ?? `고유 위험 ${index + 1}`
    }));
    expect(riskRows.length).toBeGreaterThanOrEqual(3);
    sample.deliverables.riskAssessmentDraft = serializeRiskAssessmentRowsToDraft(riskRows);
    sample.structured = {
      riskAssessmentRows: riskRows,
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    const navigation = await page.getByTestId("risk-row-selector").evaluateAll((buttons) => buttons.map((button) => ({
      label: button.querySelector("strong")?.textContent?.trim() || "",
      compactLabel: button.querySelector<HTMLElement>("[class*='riskRowTabType']")?.textContent?.trim() || "",
      accessibleName: button.getAttribute("aria-label") || "",
      title: button.getAttribute("title") || ""
    })));
    expect(new Set(navigation.map((item) => item.label)).size).toBe(navigation.length);
    expect(navigation.every((item) => item.accessibleName.includes("작업: 동일 외벽 도장 작업"))).toBe(true);
    expect(navigation.every((item) => item.title.includes("작업: 동일 외벽 도장 작업"))).toBe(true);
    expect(navigation.map((item) => item.label)).toEqual(riskRows.map((row) => row.hazard));
    expect(navigation.every((item) => item.compactLabel.length > 0)).toBe(true);
  }, 90_000);

  it("persists an incomplete new risk row across reload while excluding invalid canonical export", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
    const sample = buildSampleWorkpack();
    const canonicalRow = {
      location: sample.scenario.siteName,
      process: "외벽 도장",
      task: "이동식 비계 작업",
      equipment: "이동식 비계",
      hazard: "RELOAD_BASE_HAZARD",
      fourM: "Machine" as const,
      accidentType: "fall" as const,
      currentControls: "안전난간 확인",
      likelihood: 3,
      severity: 4,
      riskLevel: "high" as const,
      additionalControls: "RELOAD_BASE_CONTROL",
      owner: "관리감독자",
      due: "현장 확인",
      verification: "사진 확인",
      verificationStatus: "planned" as const,
      verificationDate: "현장 확인",
      verificationChecker: "안전관리자",
      whyLikelihood: "반복 노출",
      whySeverity: "중상 가능",
      evidenceRefs: ["현장 작업계획"]
    };
    sample.deliverables.riskAssessmentDraft = serializeRiskAssessmentRowsToDraft([canonicalRow]);
    sample.structured = {
      riskAssessmentRows: [canonicalRow],
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    await page.getByRole("button", { name: "위험 항목" }).click();
    await page.getByTestId("risk-row-selector").nth(1).click();
    const secondRow = page.getByTestId("risk-row-editor-row");
    await secondRow.getByTestId("risk-row-details").evaluate((element) => {
      (element as HTMLDetailsElement).open = true;
    });
    await page.getByRole("textbox", { name: "행 2 세부작업" }).fill("RELOAD_INCOMPLETE_TASK");
    await expect.poll(() => page.getByRole("textbox", { name: "행 2 유해·위험요인" }).getAttribute("aria-invalid"))
      .toBe("true");
    const describedBy = await page.getByRole("textbox", { name: "행 2 유해·위험요인" }).getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(await page.locator(`#${describedBy}`).isVisible()).toBe(true);
    await expect.poll(() => page.evaluate((storageKey) => (
      window.localStorage.getItem(storageKey)?.includes("RELOAD_INCOMPLETE_TASK") ?? false
    ), CURRENT_WORKPACK_STORAGE_KEY)).toBe(true);

    await page.reload({ waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    await expect.poll(() => page.getByTestId("risk-row-selector").count()).toBeGreaterThanOrEqual(2);
    await page.getByTestId("risk-row-selector").nth(1).click();
    const reloadedSecondRow = page.getByTestId("risk-row-editor-row");
    await reloadedSecondRow.getByTestId("risk-row-details").evaluate((element) => {
      (element as HTMLDetailsElement).open = true;
    });
    const reloadedTaskField = reloadedSecondRow.locator('[aria-label="행 2 세부작업"]');
    await expect.poll(() => reloadedTaskField.inputValue())
      .toBe("RELOAD_INCOMPLETE_TASK");

    const { payload } = await exportSelectedXlsx(page);
    expect(payload).toMatchObject({ mode: "single", edited: true });
    expect(payload).not.toHaveProperty("riskAssessmentRows");
  }, 90_000);

  it("locks structured editing when synchronized canonical text has an appended freeform marker", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
    const sample = buildSampleWorkpack();
    const appendedMarker = "APPENDED_FREEFORM_MARKER_DO_NOT_OVERWRITE";
    const canonicalRow = {
      location: sample.scenario.siteName,
      process: "외벽 도장",
      task: "이동식 비계 작업",
      equipment: "이동식 비계",
      hazard: "DIVERGENT_STRUCTURED_HAZARD",
      fourM: "Machine" as const,
      accidentType: "fall" as const,
      currentControls: "안전난간 확인",
      likelihood: 3,
      severity: 4,
      riskLevel: "high" as const,
      additionalControls: "DIVERGENT_STRUCTURED_CONTROL",
      owner: "관리감독자",
      due: "현장 확인",
      verification: "사진 확인",
      verificationStatus: "planned" as const,
      verificationDate: "현장 확인",
      verificationChecker: "안전관리자",
      whyLikelihood: "반복 노출",
      whySeverity: "중상 가능",
      evidenceRefs: ["현장 작업계획"]
    };
    const canonicalText = serializeRiskAssessmentRowsToDraft([canonicalRow]);
    sample.deliverables.riskAssessmentDraft = `${canonicalText}\n${appendedMarker}`;
    sample.structured = {
      riskAssessmentRows: [canonicalRow],
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents?theme=night`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    const hazard = page.getByRole("textbox", { name: "행 1 유해·위험요인" });
    await expect.poll(() => hazard.isDisabled()).toBe(true);
    await expect.poll(() => page.getByRole("button", { name: "구조 편집으로 전환" }).isVisible()).toBe(true);
    await page.getByRole("button", { name: "원문" }).click();
    await expect.poll(() => page.getByRole("textbox", { name: "위험성평가표 전체 원문 편집" }).inputValue()).toContain(appendedMarker);

    await page.getByRole("button", { name: "구조화" }).click();
    await expect.poll(() => hazard.inputValue()).toBe(canonicalRow.hazard);
    await page.getByRole("button", { name: "구조 편집으로 전환" }).click();
    await expect.poll(() => hazard.isEnabled()).toBe(true);
    await page.getByRole("button", { name: "원문" }).click();
    await expect.poll(() => page.getByRole("textbox", { name: "위험성평가표 전체 원문 편집" }).inputValue()).not.toContain(appendedMarker);
  }, 90_000);

  it("keeps row identity, focus, details state, and values stable while controlId changes", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 430, height: 932 } });
    const sample = buildSampleWorkpack();
    const canonicalRow = {
      controlId: "",
      location: sample.scenario.siteName,
      process: "외벽 도장",
      task: "이동식 비계 작업",
      equipment: "이동식 비계",
      hazard: "IDENTITY_HAZARD",
      fourM: "Machine" as const,
      accidentType: "fall" as const,
      currentControls: "안전난간 확인",
      likelihood: 3,
      severity: 4,
      riskLevel: "high" as const,
      additionalControls: "IDENTITY_CONTROL",
      owner: "관리감독자",
      due: "현장 확인",
      verification: "사진 확인",
      verificationStatus: "planned" as const,
      verificationDate: "현장 확인",
      verificationChecker: "안전관리자",
      whyLikelihood: "반복 노출",
      whySeverity: "중상 가능",
      evidenceRefs: ["현장 작업계획"]
    };
    sample.deliverables.riskAssessmentDraft = serializeRiskAssessmentRowsToDraft([canonicalRow]);
    sample.structured = {
      riskAssessmentRows: [canonicalRow],
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    const row = page.getByTestId("risk-row-editor-row").first();
    const details = row.getByTestId("risk-row-details");
    await details.locator("summary").click({ force: true });
    await details.evaluate((element) => {
      (element as HTMLDetailsElement).open = true;
    });
    await expect.poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true);
    const controlId = row.locator('[aria-label="행 1 관리번호"]');
    await expect.poll(() => controlId.isVisible()).toBe(true);
    await controlId.pressSequentially("ABC", { delay: 30 });

    await expect.poll(() => controlId.inputValue()).toBe("ABC");
    expect(await controlId.evaluate((element) => document.activeElement === element)).toBe(true);
    expect(await details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true);
  }, 90_000);

  it("keeps the document editor in the same light workbench system", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await page.locator(".workpack-shell").scrollIntoViewIfNeeded();
    await openSourceEditor(page, "위험성평가표");

    const metrics = await page.evaluate(() => {
      function readRect(selector: string) {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Missing layout target: ${selector}`);
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          display: style.display,
          backgroundColor: style.backgroundColor,
          color: style.color,
          borderRadius: Number.parseFloat(style.borderRadius),
          borderTopWidth: Number.parseFloat(style.borderTopWidth),
          overflowX: style.overflowX,
          lineHeight: Number.parseFloat(style.lineHeight),
          fontSize: Number.parseFloat(style.fontSize),
          gridTemplateColumns: style.gridTemplateColumns
        };
      }

      const shell = readRect(".workpack-shell");
      const sidebar = readRect(".workpack-sidebar");
      const editor = readRect(".document-editor");
      const textarea = readRect(".document-textarea");
      const activeTab = readRect(".doc-tab.active");
      const sheetExportPanel = readRect(".sheet-export-panel");
      const previewPanel = readRect(".submission-preview-panel");
      const preview = document.querySelector(".submission-preview-panel .safety-form-preview");
      const previewDisplay = preview ? getComputedStyle(preview).display : "not-mounted";

      return {
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        shell,
        sidebar,
        editor,
        textarea,
        activeTab,
        sheetExportPanel,
        previewPanel,
        previewDisplay
      };
    });

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    expect(metrics.shell.display).toBe("grid");
    expect(metrics.shell.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(metrics.sidebar.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(metrics.editor.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(metrics.editor.color).not.toBe("rgb(246, 245, 239)");
    expect(metrics.sidebar.display).toBe("none");
    expect(metrics.shell.gridTemplateColumns.split(" ").filter(Boolean)).toHaveLength(1);
    expect(metrics.editor.left).toBeGreaterThanOrEqual(metrics.shell.left);
    expect(metrics.editor.width).toBeGreaterThanOrEqual(Math.floor(metrics.shell.width * 0.98));
    expect(metrics.editor.borderRadius).toBeGreaterThanOrEqual(2);
    expect(metrics.editor.borderRadius).toBeLessThanOrEqual(8);
    expect(metrics.textarea.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(metrics.textarea.borderTopWidth).toBeGreaterThanOrEqual(1);
    expect(metrics.textarea.lineHeight / metrics.textarea.fontSize).toBeGreaterThanOrEqual(1.68);
    expect(metrics.activeTab.backgroundColor).not.toBe("rgb(108, 111, 247)");
    expect(metrics.activeTab.color).not.toBe("rgb(255, 255, 255)");
    expect(metrics.sheetExportPanel.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(metrics.sheetExportPanel.borderRadius).toBeLessThanOrEqual(8);
    expect(metrics.sheetExportPanel.color).not.toBe("rgb(246, 245, 239)");
    expect(metrics.previewPanel.backgroundColor).not.toBe("rgba(14, 14, 18, 0.78)");
    expect(["none", "not-mounted"]).toContain(metrics.previewDisplay);
  }, 90_000);

  it("keeps the desktop documents surface compact with one launch-document count", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });

    const contract = await page.evaluate(() => {
      const cockpit = document.querySelector(".safeclaw-document-cockpit");
      const index = document.querySelector(".safeclaw-doc-index");
      const primary = document.querySelector(".safeclaw-doc-primary");
      const exportPanel = document.querySelector(".safeclaw-doc-export");
      const compactLauncher = document.querySelector("[data-testid='mobile-core-document-launcher']");
      const coreList = document.querySelector(".safeclaw-mobile-core-list");
      const details = document.querySelector<HTMLDetailsElement>(".safeclaw-mobile-document-details");
      const banner = document.querySelector(".safeclaw-current-workpack");
      const editorWorkspace = document.querySelector('[data-testid="workpack-editor-workspace"]');
      const workbench = document.querySelector(".safeclaw-documents-workbench");
      if (!cockpit || !index || !primary || !exportPanel || !compactLauncher || !coreList || !details || !banner || !editorWorkspace || !workbench) {
        throw new Error("Missing desktop document cockpit target");
      }

      const cockpitStyle = getComputedStyle(cockpit);
      const launcherStyle = getComputedStyle(compactLauncher);
      const workbenchStyle = getComputedStyle(workbench);
      const indexRect = index.getBoundingClientRect();
      const primaryRect = primary.getBoundingClientRect();
      const exportRect = exportPanel.getBoundingClientRect();
      const launcherRect = compactLauncher.getBoundingClientRect();
      const coreRect = coreList.getBoundingClientRect();
      const detailsRect = details.getBoundingClientRect();
      const editorRect = editorWorkspace.getBoundingClientRect();
      const workbenchRect = workbench.getBoundingClientRect();
      return {
        workbenchDisplay: workbenchStyle.display,
        workbenchColumns: workbenchStyle.gridTemplateColumns.split(" ").filter(Boolean).length,
        workbenchWidth: Math.round(workbenchRect.width),
        cockpitDisplay: cockpitStyle.display,
        launcherDisplay: launcherStyle.display,
        cockpitText: cockpit.textContent || "",
        compactHeading: compactLauncher.querySelector("h2")?.textContent,
        detailsLabel: details.querySelector(":scope > summary")?.textContent?.trim() || "",
        detailsOpen: details.open,
        indexLeft: Math.round(indexRect.left),
        indexRight: Math.round(indexRect.right),
        primaryLeft: Math.round(primaryRect.left),
        primaryRight: Math.round(primaryRect.right),
        exportLeft: Math.round(exportRect.left),
        indexDisplay: getComputedStyle(index).display,
        primaryDisplay: getComputedStyle(primary).display,
        exportDisplay: getComputedStyle(exportPanel).display,
        launcherTop: Math.round(launcherRect.top),
        launcherBottom: Math.round(launcherRect.bottom),
        coreRight: Math.round(coreRect.right),
        detailsLeft: Math.round(detailsRect.left),
        launcherRight: Math.round(launcherRect.right),
        editorTop: Math.round(editorRect.top),
        editorLeft: Math.round(editorRect.left),
        editorRight: Math.round(editorRect.right),
        coreButtons: coreList.querySelectorAll("button").length,
        detailFacts: compactLauncher.querySelectorAll("[data-testid='mobile-submission-facts'] dd").length,
        bannerWorkspaceCtas: banner.querySelectorAll('a[href="/workspace"]').length
      };
    });

    expect(contract.workbenchDisplay).toBe("grid");
    expect(contract.workbenchColumns).toBe(2);
    expect(contract.workbenchWidth).toBeGreaterThanOrEqual(1040);
    expect(contract.cockpitDisplay).toBe("block");
    expect(contract.launcherDisplay).toBe("grid");
    expect(contract.indexDisplay).toBe("none");
    expect(contract.primaryDisplay).toBe("none");
    expect(contract.exportDisplay).toBe("none");
    expect(contract.coreButtons).toBe(3);
    expect(contract.detailFacts).toBe(3);
    expect(contract.compactHeading).toBe("핵심 3종");
    expect(contract.detailsOpen).toBe(false);
    expect(contract.editorLeft).toBeGreaterThanOrEqual(contract.launcherRight);
    expect(Math.abs(contract.editorTop - contract.launcherTop)).toBeLessThanOrEqual(4);
    expect(contract.editorRight).toBeGreaterThan(contract.editorLeft);
    expect(contract.detailsLabel).toBe("지원 문서 9종 · 제출 정보");
    expect(contract.cockpitText).not.toContain("핵심 문서 9종");
    expect(contract.bannerWorkspaceCtas).toBe(0);
  }, 90_000);

  it("counts only non-empty launch documents as written", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const stored = buildStoredCurrentWorkpack(buildSampleWorkpack());
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.locator(".safeclaw-current-workpack.live").waitFor({ state: "visible" });

    const writtenCount = page.getByTestId("mobile-submission-facts").locator("dd").first();
    await expect.poll(() => writtenCount.textContent()).toBe("12/12종");

    await page.getByTestId("mobile-core-document-launcher").getByRole("button", { name: "위험성평가표" }).click();
    await page.getByRole("button", { name: "원문" }).click();
    await page.getByRole("textbox", { name: "위험성평가표 전체 원문 편집" }).fill("");

    await expect.poll(() => writtenCount.textContent()).toBe("11/12종");
  }, 90_000);

  it("keeps sample display counts aligned without promoting the sample to a current workpack", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.locator(".safeclaw-current-workpack.sample").waitFor({ state: "visible" });

    const writtenCount = page.getByTestId("mobile-submission-facts").locator("dd").first();
    await expect.poll(() => writtenCount.textContent()).toBe("12/12종");

    await page.getByTestId("mobile-core-document-launcher").getByRole("button", { name: "위험성평가표" }).click();
    const editor = await openSourceEditor(page, "위험성평가표");
    await editor.fill("");

    await expect.poll(() => writtenCount.textContent()).toBe("11/12종");
    expect(await page.locator(".safeclaw-current-workpack.sample").count()).toBe(1);
    expect(await page.evaluate((storageKey) => window.localStorage.getItem(storageKey), CURRENT_WORKPACK_STORAGE_KEY)).toBeNull();

    await page.reload({ waitUntil: "networkidle" });
    await page.locator(".safeclaw-current-workpack.sample").waitFor({ state: "visible" });
    await expect.poll(() => page.getByTestId("mobile-submission-facts").locator("dd").first().textContent()).toBe("11/12종");
    await page.getByTestId("mobile-core-document-launcher").getByRole("button", { name: "위험성평가표" }).click();
    const restoredSource = await openSourceEditor(page, "위험성평가표");
    await expect.poll(() => restoredSource.inputValue()).toBe("");
    expect(await page.evaluate((storageKey) => window.localStorage.getItem(storageKey), CURRENT_WORKPACK_STORAGE_KEY)).toBeNull();
  }, 90_000);

  it("opens a requested document in an editor-first workspace with secondary tools collapsed", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });

    await page.getByTestId("mobile-core-document-launcher").getByRole("button", { name: "위험성평가표" }).click();
    await page.getByTestId("risk-rows-editor").waitFor({ state: "visible" });

    const contract = await page.evaluate(() => {
      const shell = document.querySelector('[data-testid="workpack-editor-workspace"]');
      const documentBody = document.querySelector('[data-testid="editor-document-body"]');
      const secondaryTools = document.querySelector('[data-testid="editor-secondary-tools"]');
      const hazardField = document.querySelector<HTMLTextAreaElement>('[aria-label="행 1 유해·위험요인"]');
      const provenanceDrawer = document.querySelector<HTMLDetailsElement>('[data-testid="editor-provenance-drawer"]');
      const evidencePanel = document.querySelector<HTMLElement>('[data-testid="editor-evidence-panel"]');
      const qualityPanel = document.querySelector<HTMLElement>('[data-testid="editor-quality-panel"]');
      const graphPanel = document.querySelector<HTMLElement>('[data-testid="editor-graph-panel"]');
      const exportPanel = document.querySelector<HTMLDetailsElement>('[data-testid="editor-export-panel"]');
      const previewPanel = document.querySelector<HTMLDetailsElement>('.submission-preview-panel');
      const documentSelect = document.querySelector<HTMLSelectElement>('select[aria-label="편집 문서 선택"]');
      const topbar = document.querySelector(".safeclaw-module-nav");
      if (!shell || !documentBody || !secondaryTools || !hazardField || !provenanceDrawer || !evidencePanel || !qualityPanel || !graphPanel || !exportPanel || !previewPanel || !documentSelect || !topbar) {
        throw new Error("Missing editor-first workspace contract target");
      }

      const bodyRect = documentBody.getBoundingClientRect();
      const toolsRect = secondaryTools.getBoundingClientRect();
      const shellRect = shell.getBoundingClientRect();
      const hazardRect = hazardField.getBoundingClientRect();
      return {
        riskEditorVisible: hazardField.getBoundingClientRect().height > 0,
        bodyBeforeTools: Boolean(documentBody.compareDocumentPosition(secondaryTools) & Node.DOCUMENT_POSITION_FOLLOWING),
        bodyTop: Math.round(bodyRect.top),
        toolsTop: Math.round(toolsRect.top),
        shellTop: Math.round(shellRect.top),
        shellBottom: Math.round(shellRect.bottom),
        hazardTop: Math.round(hazardRect.top),
        hazardBottom: Math.round(hazardRect.bottom),
        hazardVisibleHeight: Math.round(Math.min(hazardRect.bottom, shellRect.bottom) - Math.max(hazardRect.top, shellRect.top)),
        hazardLength: hazardField.value.length,
        selectedDocument: documentSelect.value,
        documentCount: documentSelect.options.length,
        provenanceOpen: provenanceDrawer.open,
        provenanceSummary: provenanceDrawer.querySelector(":scope > summary")?.textContent?.trim(),
        evidenceTag: evidencePanel.tagName,
        qualityTag: qualityPanel.tagName,
        graphTag: graphPanel.tagName,
        evidenceOwned: provenanceDrawer.contains(evidencePanel),
        qualityOwned: provenanceDrawer.contains(qualityPanel),
        graphOwned: provenanceDrawer.contains(graphPanel),
        exportOpen: exportPanel.open,
        previewOpen: previewPanel.open
      };
    });

    expect(contract.riskEditorVisible).toBe(true);
    expect(contract.selectedDocument).toBe("riskAssessmentDraft");
    expect(contract.documentCount).toBe(12);
    expect(contract.hazardLength).toBeGreaterThan(0);
    expect(contract.bodyBeforeTools).toBe(true);
    expect(contract.bodyTop).toBeLessThan(contract.toolsTop);
    expect(contract.hazardTop).toBeLessThan(contract.shellBottom);
    expect(contract.hazardBottom).toBeGreaterThan(contract.shellTop);
    expect(contract.hazardVisibleHeight).toBeGreaterThanOrEqual(44);
    expect(contract.provenanceOpen).toBe(false);
    expect(contract.provenanceSummary).toMatch(/^근거 \d+건 · 확인 필요 \d+건$/u);
    expect([contract.evidenceTag, contract.qualityTag, contract.graphTag]).toEqual(["SECTION", "SECTION", "SECTION"]);
    expect([contract.evidenceOwned, contract.qualityOwned, contract.graphOwned]).toEqual([true, true, true]);
    expect(contract.exportOpen).toBe(false);
    expect(contract.previewOpen).toBe(false);
  }, 90_000);

  it("does not enter a maximum update-depth loop for a real current workpack", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const stored = buildStoredCurrentWorkpack(buildSampleWorkpack());
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
      const target = window as typeof window & { __safeclawCurrentWorkpackWrites?: number };
      target.__safeclawCurrentWorkpackWrites = 0;
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        if (key === storageKey) {
          target.__safeclawCurrentWorkpackWrites = (target.__safeclawCurrentWorkpackWrites || 0) + 1;
        }
        return originalSetItem.call(this, key, value);
      };
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    const runtimeErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") runtimeErrors.push(message.text());
    });
    page.on("pageerror", (error) => runtimeErrors.push(error.message));

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await page.getByTestId("risk-rows-editor").waitFor({ state: "visible" });
    await page.waitForTimeout(750);
    const writeCount = await page.evaluate(() => (
      (window as typeof window & { __safeclawCurrentWorkpackWrites?: number }).__safeclawCurrentWorkpackWrites || 0
    ));

    expect(runtimeErrors.join("\n")).not.toMatch(/maximum update depth|too many re-renders/i);
    expect(writeCount).toBeLessThanOrEqual(4);
  }, 90_000);

  it("restores an edited browser draft after a full reload with the same draft key", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sentinel = "SAFECLAW_RELOAD_DRAFT_PRESERVED";

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    const editor = await openSourceEditor(page, "위험성평가표");
    const editedValue = `${await editor.inputValue()}\n${sentinel}`;
    await editor.fill(editedValue);
    await expect.poll(async () => page.evaluate((marker) => (
      Object.keys(window.localStorage)
        .filter((key) => key.startsWith("safeclaw-workpack:"))
        .some((key) => window.localStorage.getItem(key)?.includes(marker))
    ), sentinel)).toBe(true);
    const keysBeforeReload = await page.evaluate(() => (
      Object.keys(window.localStorage).filter((key) => key.startsWith("safeclaw-workpack:")).sort()
    ));

    await page.reload({ waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    const restoredEditor = await openSourceEditor(page, "위험성평가표");
    await expect.poll(() => restoredEditor.inputValue()).toBe(editedValue);
    const keysAfterReload = await page.evaluate(() => (
      Object.keys(window.localStorage).filter((key) => key.startsWith("safeclaw-workpack:")).sort()
    ));

    expect(keysAfterReload).toEqual(keysBeforeReload);
  }, 90_000);

  it("restores workPermitDraft from the canonical current-workpack snapshot across surfaces and reload", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sentinel = "SAFECLAW_WORK_PERMIT_CURRENT_SNAPSHOT";
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = [
      "[1. 허가 기본정보]",
      `허가대상 작업: ${sentinel}`,
      "작업현장: 세이프건설"
    ].join("\n");
    const stored = buildStoredCurrentWorkpack(sample);

    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/home`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "문서팩 다시 열기" }).click();
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toContain(sentinel);

    await page.reload({ waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toContain(sentinel);
  }, 90_000);

  it("keeps an explicitly empty workPermitDraft empty across current-workpack reopen and reload", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = "";
    const stored = buildStoredCurrentWorkpack(sample);

    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/home`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "문서팩 다시 열기" }).click();
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toBe("");

    await page.reload({ waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toBe("");
  }, 90_000);

  it("exports an explicitly empty workPermitDraft without regenerating structured permit content", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = "";
    const stored = buildStoredCurrentWorkpack(sample);

    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toBe("");

    const { payload, workbook } = await exportSelectedXlsx(page);

    expect(payload).toMatchObject({ mode: "single", edited: true, rows: [] });
    expect(workbook.worksheets.map((worksheet) => worksheet.name)).toEqual(["안전작업허가 확인서"]);
    const workbookText = readWorkbookText(workbook);
    expect(workbookText).not.toContain("허가 기본정보");
    expect(workbookText).not.toContain("작업 전 허가조건");
  }, 90_000);

  it("keeps a nonempty structured work permit on the schema-first XLSX export path", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sentinel = "SAFECLAW_STRUCTURED_PERMIT_EXPORT";
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = `허가대상 작업: ${sentinel}`;
    sample.deliverables.permitInspectionStructured = {
      basicInfo: {
        permitNo: "SC-PTW-TEST",
        permitType: "고소작업",
        workName: sentinel,
        location: sample.scenario.siteName,
        workDate: "2026-07-11",
        workerCount: sample.scenario.workerCount,
        requester: "작업반장",
        approver: "관리감독자"
      },
      conditions: [{
        category: "추락·낙하",
        requirement: "작업발판과 안전대 확인",
        action: "작업 전 이중 확인",
        owner: "작업반장",
        status: "적합"
      }],
      attachments: [],
      completionChecks: [],
      approvers: {
        requester: "작업반장",
        safetyManager: "안전관리자",
        siteManager: "현장소장",
        completionChecker: "종료 확인자"
      }
    };
    const stored = buildStoredCurrentWorkpack(sample);

    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    const { payload, workbook } = await exportSelectedXlsx(page);

    expect(payload).toMatchObject({ mode: "permitInspectionStructured", edited: false });
    expect(workbook.worksheets.map((worksheet) => worksheet.name)).toEqual(["작업허가 확인"]);
    const workbookText = readWorkbookText(workbook);
    expect(workbookText).toContain("허가 기본정보");
    expect(workbookText).toContain(sentinel);
  }, 90_000);

  it("uses generated permit fallback when legacy data has no workPermitDraft field", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sample = buildSampleWorkpack();
    delete sample.deliverables.workPermitDraft;
    delete sample.deliverables.permitInspectionStructured;
    const stored = buildStoredCurrentWorkpack(sample);

    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workPermitDraft");
    await expect.poll(() => page.getByRole("textbox", { name: "안전작업허가 확인서 편집" }).inputValue())
      .toContain("허가대상 작업:");

    const { payload, workbook } = await exportSelectedXlsx(page);

    expect(payload).toMatchObject({ mode: "permitInspectionStructured", edited: false });
    expect(workbook.worksheets.map((worksheet) => worksheet.name)).toEqual(["작업허가 확인"]);
    const workbookText = readWorkbookText(workbook);
    expect(workbookText).toContain("허가 기본정보");
    expect(workbookText).toContain("작업 전 허가조건");
    expect(workbookText).toContain(sample.scenario.workSummary);
  }, 90_000);

  it("announces meaningful save state without live-reading every keystroke", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const sentinel = "SAFECLAW_SAVE_STATUS_SENTINEL";

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "workpackSummaryDraft");
    const editor = page.getByRole("textbox", { name: "점검결과 요약 편집" });
    const meta = page.locator(".editor-document-meta");

    expect(await meta.getAttribute("aria-live")).toBeNull();
    expect(await editor.getAttribute("aria-label")).toBe("점검결과 요약 편집");

    await editor.fill(`${await editor.inputValue()}\n${sentinel}`);

    const saveStatus = page.getByTestId("editor-save-status");
    await expect.poll(() => saveStatus.textContent()).toContain("저장됨");
    expect(await saveStatus.getAttribute("role")).toBe("status");
    expect(await saveStatus.getAttribute("aria-live")).toBe("polite");

    const focusMessage = page.locator(".editor-focus-message");
    if (await focusMessage.count()) {
      expect(await focusMessage.first().getAttribute("aria-live")).toBeNull();
    }
  }, 90_000);

  it("keeps every Day document metadata label at AA text contrast", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });

    const metadataLabels = page.locator(".document-toolbar > div:last-child > span");
    await expect.poll(() => metadataLabels.count()).toBeGreaterThanOrEqual(2);

    const ratios = await metadataLabels.evaluateAll((elements) => {
      const channels = (value: string) => {
        const matches = value.match(/[\d.]+/g);
        if (!matches || matches.length < 3) throw new Error(`Unsupported color: ${value}`);
        return matches.slice(0, 3).map((channel) => {
          const normalized = Number(channel) / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
      };
      const luminance = (value: string) => {
        const [red, green, blue] = channels(value);
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      return elements.map((element) => {
        const style = getComputedStyle(element);
        const foreground = luminance(style.color);
        const background = luminance(style.backgroundColor);
        return {
          text: element.textContent?.trim() || "",
          ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
        };
      });
    });

    expect(ratios.length).toBeGreaterThanOrEqual(2);
    ratios.forEach(({ text, ratio }) => expect(ratio, text).toBeGreaterThanOrEqual(4.5));
  }, 90_000);

  it.each(["day", "night"] as const)(
    "keeps the primary %s document export action at AA text contrast",
    async (theme) => {
      if (!browser) throw new Error("Browser was not started");
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${baseUrl}/documents?theme=${theme}`, { waitUntil: "networkidle" });

      const colors = await page.locator(".safeclaw-doc-export a:first-of-type").evaluate((element) => {
        const style = getComputedStyle(element);
        return { foreground: style.color, background: style.backgroundColor };
      });

      expect(computedContrastRatio(colors.foreground, colors.background), theme).toBeGreaterThanOrEqual(4.5);
    },
    90_000,
  );

  it("keeps the short mobile risk-row selector on one horizontal rail", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 723 } });
    const sample = buildSampleWorkpack();
    const seedRows = sample.structured?.riskAssessmentRows ?? [];
    if (seedRows.length < 3) throw new Error("Risk-row seed fixture is incomplete");
    // 샘플 질문의 「신규 투입자」 조건층이 4번째 행을 더한다(PR-03). 이 시험은 행 5개 레일을 보므로 작업 행 3개만 쓴다.
    const riskRows = [
      ...seedRows.slice(0, 3),
      { ...seedRows[0], hazard: "강풍 중 이동식 비계 흔들림과 추락 위험" },
      { ...seedRows[1], hazard: "도장재 비산과 피부 접촉 위험" }
    ];
    sample.deliverables.riskAssessmentDraft = serializeRiskAssessmentRowsToDraft(riskRows);
    sample.structured = {
      riskAssessmentRows: riskRows,
      riskAssessmentValidation: { ok: true, issueCount: 0, issues: [] }
    };
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await selectDocumentFromWorkbench(page, "riskAssessmentDraft");
    await page.getByTestId("risk-rows-editor").waitFor({ state: "visible" });

    const metrics = await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('[role="tablist"][aria-label="위험 항목 선택"]');
      const selectors = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="risk-row-selector"]'));
      const firstHazard = document.querySelector<HTMLElement>('[aria-label="행 1 유해·위험요인"]');
      if (!rail || selectors.length < 3 || !firstHazard) {
        throw new Error("Missing five-row short mobile risk-row rail target");
      }
      const railRect = rail.getBoundingClientRect();
      const hazardRect = firstHazard.getBoundingClientRect();
      return {
        viewportHeight: window.innerHeight,
        bodyHeight: document.documentElement.scrollHeight,
        pageScrollWidth: document.documentElement.scrollWidth,
        railHeight: Math.round(railRect.height),
        railClientWidth: rail.clientWidth,
        railScrollWidth: rail.scrollWidth,
        selectorTops: selectors.map((selector) => Math.round(selector.getBoundingClientRect().top)),
        selectorHeights: selectors.map((selector) => Math.round(selector.getBoundingClientRect().height)),
        firstHazardBottom: Math.round(hazardRect.bottom)
      };
    });

    expect(metrics.viewportHeight).toBe(723);
    expect(metrics.selectorTops).toHaveLength(5);
    expect(metrics.bodyHeight).toBeLessThanOrEqual(728);
    expect(metrics.pageScrollWidth).toBeLessThanOrEqual(391);
    expect(metrics.railHeight).toBeLessThanOrEqual(48);
    expect(metrics.railScrollWidth).toBeGreaterThan(metrics.railClientWidth);
    expect(new Set(metrics.selectorTops).size).toBe(1);
    expect(metrics.selectorHeights.every((height) => height >= 44)).toBe(true);
    expect(metrics.firstHazardBottom).toBeLessThanOrEqual(723);
  }, 90_000);

  it("keeps mobile column headers and marks the same sample cells as the trial engine", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(await landingUrl());
    const table = page.getByRole("table", { name: "위험성평가표 합성 예시" });
    const headers = await table.getByRole("columnheader").allTextContents();
    expect(headers).toEqual(["작업", "위험요인", "위험성", "개선대책", "담당", "기한"]);
    const date = await page.locator(".sheet-meta").innerText();
    const today = date.match(/\d{4}\.\d{2}\.\d{2}/)?.[0].replaceAll(".", "-");
    if (!today) throw new Error("Missing sample assessment date");
    const sample = await table.locator("tbody tr").evaluateAll(rows => rows.map(row =>
      Array.from(row.querySelectorAll("td"), cell => {
        const mark = cell.querySelector(".mark-badge")?.textContent;
        const copy = cell.cloneNode(true) as HTMLElement;
        copy.querySelectorAll(".mark-row, .mark-badge, .check-dash").forEach(node => node.remove());
        return { label: cell.dataset.label, raw: copy.textContent.trim() || null, mark };
      })
    ));
    expect(sample).toHaveLength(3);
    const displayed: Record<string, string> = {};
    const rows = sample.map((row, i) => {
      expect(row.map(cell => cell.label)).toEqual(headers);
      const rowNumber = i + 2;
      const cells = Object.fromEntries(row.map(({ raw, mark }, j) => {
        const cell = numberToCol(j + 1) + rowNumber;
        if (mark) displayed[cell] = mark;
        return [headers[j], { cell, raw }];
      }));
      return { rowNumber, cells };
    });
    const info = { name: "평가표", dims: "A1:F4", merges: [] };
    const extract = { ok: true, sheet: info.name, headers, rows, warnings: [] };
    const result = runTrialSheets([{ info, extract }], today).adopted?.result;
    if (!result) throw new Error("Trial did not adopt the sample sheet");
    expect(result.rowCount).toBe(3);
    const findings = [...result.rowFindings, ...result.contentFindings];
    const marks = gridMarks(findings.flatMap(finding => {
      const place = placeOf(finding, [result.binding], result.sheet);
      // Only findings with a bound column can highlight a cell.
      return place?.col ? [{ tier: resultTier(finding), places: [place] }] : [];
    }));
    expect(marks).toEqual({ D3: "check", F4: "fix" });
    expect(displayed).toEqual(Object.fromEntries(Object.entries(marks).map(([cell, tier]) =>
      [cell, tier === "fix" ? "확인할 칸" : "보완"]
    )));
  }, 90_000);

  it("renders every landing light-grid label at AA text contrast", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const grids = [
      ["/", ".public-home .features-grid > li", 4],
      ["/", ".public-home .flow-list > li", 3],
      ["/?composer=1", ".safeclaw-home-steps > li", 4],
    ] as const;

    for (const [route, selector, expectedLabels] of grids) {
      const url = route === "/" ? await landingUrl() : baseUrl + route;
      if (page.url() !== url) await page.goto(url, { waitUntil: "networkidle" });
      const labels = page.locator(`${selector} > * > span`);
      await expect.poll(() => labels.count(), { message: selector }).toBe(expectedLabels);
      const colors = await labels.evaluateAll((elements) => elements.map((element) => {
        const foreground = getComputedStyle(element).color;
        let surface: Element | null = element;
        let background = "";
        while (surface) {
          const candidate = getComputedStyle(surface).backgroundColor;
          const channels = candidate.match(/[\d.]+/gu)?.map(Number) ?? [];
          const alpha = channels.length >= 4 ? channels[3] : 1;
          if (alpha === 1) {
            background = candidate;
            break;
          }
          surface = surface.parentElement;
        }
        if (!background) throw new Error(`Missing painted background for ${element.textContent ?? "landing label"}`);
        return { foreground, background, text: element.textContent?.trim() || "" };
      }));

      colors.forEach(({ foreground, background, text }) => {
        expect(computedContrastRatio(foreground, background), `${selector} ${text}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }, 90_000);

  it("selects core and supporting documents from the route-level cockpit", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    const cockpit = page.locator(".safeclaw-document-cockpit");
    const coreLauncher = cockpit.getByTestId("mobile-core-document-launcher");
    const details = cockpit.getByTestId("mobile-document-details");
    const documentSelect = page.locator('select[aria-label="편집 문서 선택"]');

    expect(await coreLauncher.locator(".safeclaw-mobile-core-list button").count()).toBe(3);
    expect(await details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);

    const tbmLogButton = coreLauncher.locator('button[data-document-key="tbmLogDraft"]');
    await tbmLogButton.click();
    expect(await documentSelect.inputValue()).toBe("tbmLogDraft");
    expect(await tbmLogButton.getAttribute("aria-pressed")).toBe("true");

    await details.locator(":scope > summary").click();
    expect(await details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true);
    const summaryButton = details.locator('button[data-document-key="workpackSummaryDraft"]');
    await summaryButton.click();
    expect(await documentSelect.inputValue()).toBe("workpackSummaryDraft");
    expect(await summaryButton.getAttribute("aria-pressed")).toBe("true");
    expect(await details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
  }, 90_000);

  it("distinguishes a missing document from an explicit not-applicable document in the launcher", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 723 } });
    const sample = buildSampleWorkpack();
    sample.deliverables.workPermitDraft = "";
    sample.deliverables.photoEvidenceDraft = "해당 없음: 사무실 TBM 안내만 수행하여 별도 사진 증빙 대상이 아닙니다.";
    const stored = buildStoredCurrentWorkpack(sample);
    await page.addInitScript(({ storageKey, serialized }) => {
      window.localStorage.setItem(storageKey, serialized);
    }, { storageKey: CURRENT_WORKPACK_STORAGE_KEY, serialized: JSON.stringify(stored) });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });

    const details = page.getByTestId("mobile-document-details");
    await details.locator(":scope > summary").click();
    const permitButton = details.locator('button[data-document-key="workPermitDraft"]');
    const photoButton = details.locator('button[data-document-key="photoEvidenceDraft"]');

    await expect.poll(() => permitButton.getAttribute("data-document-presence")).toBe("missingUnexpected");
    expect(await permitButton.textContent()).toContain("생성 누락 · 재생성 필요");
    expect(await photoButton.getAttribute("data-document-presence")).toBe("explicitNotApplicable");
    expect(await photoButton.textContent()).toContain("해당 없음 · 사무실 TBM 안내만 수행");
  }, 90_000);

  it.each(["day", "night"] as const)(
    "puts the core launcher before the mobile editor in %s mode",
    async (theme) => {
      if (!browser) throw new Error("Browser was not started");
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(`${baseUrl}/documents?theme=${theme}`, { waitUntil: "networkidle" });
      await page.waitForFunction((expectedTheme) => {
        const shell = document.querySelector(".safeclaw-module-shell");
        return shell?.getAttribute("data-ready") === "true" && shell.getAttribute("data-theme") === expectedTheme;
      }, theme);

      const initialEditorTop = await page.locator('[data-testid="workpack-editor-workspace"]').evaluate((element) => {
        return Math.round(element.getBoundingClientRect().top + window.scrollY);
      });
      expect(initialEditorTop).toBeLessThan(1200);

      const launcher = page.getByTestId("mobile-core-document-launcher");
      const details = page.getByTestId("mobile-document-details");
      const initial = await page.evaluate(() => {
        const launcherElement = document.querySelector('[data-testid="mobile-core-document-launcher"]');
        const launcherList = document.querySelector(".safeclaw-mobile-core-list");
        const detailsElement = document.querySelector<HTMLDetailsElement>('[data-testid="mobile-document-details"]');
        const cockpit = document.querySelector(".safeclaw-document-cockpit");
        const editor = document.querySelector('[data-testid="workpack-editor-workspace"]');
        const desktopPanels = [
          document.querySelector(".safeclaw-doc-index"),
          document.querySelector(".safeclaw-doc-primary"),
          document.querySelector(".safeclaw-doc-export")
        ];
        if (!launcherElement || !launcherList || !detailsElement || !cockpit || !editor || desktopPanels.some((panel) => !panel)) {
          throw new Error("Missing mobile document-priority target");
        }

        const launcherRect = launcherElement.getBoundingClientRect();
        const editorRect = editor.getBoundingClientRect();
        const documentButtons = Array.from(cockpit.querySelectorAll<HTMLButtonElement>("button[data-document-key]"));
        const visibleDocumentButtons = documentButtons.filter((button) => {
          const closedDetails = button.closest("details:not([open])");
          if (closedDetails) return false;
          const box = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          return box.width > 0 && box.height > 0 && style.display !== "none" && style.visibility !== "hidden";
        });
        const supportingButtons = Array.from(detailsElement.querySelectorAll<HTMLButtonElement>("button[data-document-key]"));
        const visibleSupportingButtons = supportingButtons.filter((button) => {
          const closedDetails = button.closest("details:not([open])");
          if (closedDetails) return false;
          const box = button.getBoundingClientRect();
          const style = getComputedStyle(button);
          return box.width > 0 && box.height > 0 && style.display !== "none" && style.visibility !== "hidden";
        });
        return {
          theme: document.querySelector(".safeclaw-module-shell")?.getAttribute("data-theme"),
          viewportWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          launcherDisplay: getComputedStyle(launcherElement).display,
          launcherTop: Math.round(launcherRect.top + window.scrollY),
          editorTop: Math.round(editorRect.top + window.scrollY),
          coreGap: Number.parseFloat(getComputedStyle(launcherList).rowGap),
          coreLabels: Array.from(launcherList.querySelectorAll("button"), (button) => button.querySelector("strong")?.textContent?.trim()),
          corePresence: Array.from(launcherList.querySelectorAll("button"), (button) => button.getAttribute("data-document-presence")),
          coreHeights: Array.from(launcherList.querySelectorAll("button"), (button) => Math.round(button.getBoundingClientRect().height)),
          detailsOpen: detailsElement.open,
          detailsCount: document.querySelectorAll('[data-testid="mobile-document-details"]').length,
          detailsLabel: detailsElement.querySelector(":scope > summary")?.textContent?.replace(/\s+/gu, " ").trim(),
          uniqueDocumentKeyCount: new Set(documentButtons.map((button) => button.dataset.documentKey)).size,
          visibleDocumentButtonCount: visibleDocumentButtons.length,
          supportingButtonCount: supportingButtons.length,
          visibleSupportingButtonCount: visibleSupportingButtons.length,
          desktopPanelDisplays: desktopPanels.map((panel) => getComputedStyle(panel as Element).display),
          cockpitText: cockpit.textContent || "",
          bannerWorkspaceCtas: document.querySelectorAll('.safeclaw-current-workpack a[href="/workspace"]').length
        };
      });

      expect(initial.theme).toBe(theme);
      expect(initial.scrollWidth).toBeLessThanOrEqual(initial.viewportWidth + 1);
      expect(initial.launcherDisplay).not.toBe("none");
      expect(initial.launcherTop).toBeLessThan(initial.editorTop);
      expect(initial.coreGap).toBe(4);
      expect(initial.coreLabels).toEqual(["위험성평가표", "TBM 브리핑", "TBM 기록"]);
      expect(initial.corePresence).toEqual(["presentNonEmpty", "presentNonEmpty", "presentNonEmpty"]);
      expect(initial.coreHeights.every((height) => height >= 44)).toBe(true);
      expect(initial.detailsOpen).toBe(false);
      expect(initial.detailsCount).toBe(1);
      expect(initial.detailsLabel).toBe("지원 문서 9종 · 제출 정보");
      expect(initial.uniqueDocumentKeyCount).toBe(12);
      expect(initial.visibleDocumentButtonCount).toBe(3);
      expect(initial.supportingButtonCount).toBe(9);
      expect(initial.visibleSupportingButtonCount).toBe(0);
      expect(initial.desktopPanelDisplays).toEqual(["none", "none", "none"]);
      expect(initial.cockpitText).not.toContain("핵심 문서 9종");
      expect(initial.cockpitText).toContain("오늘 문서");
      expect(initial.cockpitText).toContain("핵심 3종");
      expect(initial.bannerWorkspaceCtas).toBe(0);

      await launcher.getByRole("button", { name: "TBM 기록" }).click();
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "TBM 기록 편집");
      const selected = await page.evaluate(() => {
        const textarea = document.querySelector<HTMLTextAreaElement>('.document-textarea[aria-label="TBM 기록 편집"]');
        const documentBody = document.querySelector('[data-testid="editor-document-body"]');
        const documentSelect = document.querySelector<HTMLSelectElement>('select[aria-label="편집 문서 선택"]');
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const drilldownSummary = document.querySelector<HTMLElement>('[data-testid="selected-document-drilldown-summary"]');
        const tbmCockpit = document.querySelector<HTMLElement>('[data-testid="tbm-document-cockpit"]');
        const selectedLauncher = document.querySelector<HTMLButtonElement>(
          '[data-testid="mobile-core-document-launcher"] button[data-document-key="tbmLogDraft"]'
        );
        if (!textarea || !documentBody || !documentSelect || !workpackShell || !toolbar || !drilldownSummary || !tbmCockpit || !selectedLauncher) {
          throw new Error("Missing selected mobile editor target");
        }
        const textareaRect = textarea.getBoundingClientRect();
        const cockpitRect = tbmCockpit.getBoundingClientRect();
        const bodyRect = documentBody.getBoundingClientRect();
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const shellStyle = getComputedStyle(workpackShell);
        const shellAfterStyle = getComputedStyle(workpackShell, "::after");
        const toolbarStyle = getComputedStyle(toolbar);
        const textareaVisibleInPane = textareaRect.bottom > shellRect.top && textareaRect.top < shellRect.bottom;
        const toolbarVisibleInPane = toolbarRect.bottom > shellRect.top && toolbarRect.top < shellRect.bottom;
        return {
          activeLabel: document.activeElement?.getAttribute("aria-label"),
          selectedDocument: documentSelect.value,
          selectedPressed: selectedLauncher.getAttribute("aria-pressed"),
          toolbarText: toolbar.textContent?.replace(/\s+/gu, " ").trim(),
          drilldownSummaryText: drilldownSummary.textContent?.replace(/\s+/gu, " ").trim(),
          toolbarDisplay: toolbarStyle.display,
          toolbarPosition: toolbarStyle.position,
          toolbarTop: Math.round(toolbarRect.top),
          toolbarBottom: Math.round(toolbarRect.bottom),
          toolbarVisibleInPane,
          toolbarCoversTextarea: toolbarRect.bottom > textareaRect.top && toolbarRect.top < textareaRect.bottom,
          cockpitText: tbmCockpit.textContent?.replace(/\s+/gu, " ").trim(),
          cockpitTop: Math.round(cockpitRect.top),
          cockpitBottom: Math.round(cockpitRect.bottom),
          cockpitVisibleInPane: cockpitRect.bottom > shellRect.top && cockpitRect.top < shellRect.bottom,
          cockpitBelowToolbar: cockpitRect.top >= toolbarRect.bottom - 1,
          textareaTop: Math.round(textareaRect.top),
          textareaBottom: Math.round(textareaRect.bottom),
          textareaVisibleInPane,
          shellTop: Math.round(shellRect.top),
          shellBottom: Math.round(shellRect.bottom),
          bodyTop: Math.round(bodyRect.top),
          scrollY: Math.round(window.scrollY),
          shellOverflowY: shellStyle.overflowY,
          shellScrollTop: Math.round(workpackShell.scrollTop),
          shellClientHeight: Math.round(workpackShell.clientHeight),
          shellScrollHeight: Math.round(workpackShell.scrollHeight),
          shellAffordanceContent: shellAfterStyle.content.replaceAll("\"", ""),
          shellAffordanceDisplay: shellAfterStyle.display
        };
      });

      expect(selected.activeLabel).toBe("TBM 기록 편집");
      expect(selected.selectedDocument).toBe("tbmLogDraft");
      expect(selected.selectedPressed).toBe("true");
      expect(selected.scrollY).toBe(0);
      expect(selected.toolbarText).toContain("TBM 기록");
      expect(selected.drilldownSummaryText).toMatch(/섹션 \d+|^\d+섹션/u);
      expect(selected.drilldownSummaryText).toContain("근거");
      expect(selected.drilldownSummaryText).toContain("확인");
      expect(selected.toolbarDisplay).not.toBe("none");
      expect(selected.toolbarPosition).toBe("sticky");
      expect(selected.toolbarVisibleInPane).toBe(true);
      expect(selected.toolbarCoversTextarea).toBe(false);
      expect(selected.toolbarTop).toBeGreaterThanOrEqual(selected.shellTop - 1);
      expect(selected.toolbarBottom).toBeLessThan(selected.shellBottom);
      expect(selected.cockpitText).toContain("TBM 진행 cockpit");
      expect(selected.cockpitText).toContain("진행 질문");
      expect(selected.cockpitText).toContain("즉시 조치");
      expect(selected.cockpitText).toContain("핵심 위험");
      expect(selected.cockpitVisibleInPane).toBe(true);
      expect(selected.cockpitBelowToolbar).toBe(true);
      expect(selected.cockpitTop).toBeGreaterThanOrEqual(selected.toolbarBottom - 1);
      expect(selected.cockpitBottom).toBeLessThan(selected.shellBottom);
      expect(selected.shellOverflowY).toBe("auto");
      expect(selected.shellScrollHeight).toBeGreaterThan(selected.shellClientHeight);
      expect(selected.shellScrollTop).toBeGreaterThan(0);
      expect(selected.shellAffordanceContent).toBe("none");
      expect(selected.shellAffordanceDisplay).toBe("none");
      expect(selected.textareaTop).toBeGreaterThanOrEqual(selected.cockpitBottom);
      expect(selected.textareaBottom).toBeGreaterThan(selected.textareaTop);
      expect(selected.bodyTop).toBeGreaterThanOrEqual(0);
      expect(selected.bodyTop).toBeLessThan(844);

      await launcher.getByRole("button", { name: "위험성평가표" }).click();
      await page.getByTestId("risk-rows-editor").waitFor({ state: "visible" });
      await expect.poll(async () => {
        const riskAssessmentPressed = await launcher.getByRole("button", { name: "위험성평가표" }).getAttribute("aria-pressed");
        const tbmLogPressed = await launcher.getByRole("button", { name: "TBM 기록" }).getAttribute("aria-pressed");
        return [riskAssessmentPressed, tbmLogPressed];
      }).toEqual(["true", "false"]);
      const riskRowNavigation = await page.getByTestId("risk-row-selector").evaluateAll((buttons) => buttons.map((button) => ({
        label: button.querySelector("strong")?.textContent?.trim() || "",
        compactLabel: button.querySelector<HTMLElement>("[class*='riskRowTabType']")?.textContent?.trim() || "",
        compactLabelVisible: (() => {
          const label = button.querySelector<HTMLElement>("[class*='riskRowTabType']");
          return Boolean(label && getComputedStyle(label).display !== "none" && label.getBoundingClientRect().width > 0);
        })(),
        compactLabelClipped: (() => {
          const label = button.querySelector<HTMLElement>("[class*='riskRowTabType']");
          return Boolean(label && label.scrollWidth > label.clientWidth + 1);
        })(),
        hazardLabelVisible: (() => {
          const label = button.querySelector<HTMLElement>("[class*='riskRowTabHazard']");
          return Boolean(label && getComputedStyle(label).display !== "none" && label.getBoundingClientRect().width > 0);
        })(),
        visibleText: (button as HTMLElement).innerText.replace(/\s+/gu, " ").trim(),
        accessibleName: button.getAttribute("aria-label") || "",
        title: button.getAttribute("title") || ""
      })));
      expect(riskRowNavigation.length).toBeGreaterThanOrEqual(3);
      expect(new Set(riskRowNavigation.map((item) => item.label)).size).toBe(riskRowNavigation.length);
      expect(riskRowNavigation.every((item) => item.label.length > 0)).toBe(true);
      expect(riskRowNavigation.every((item) => item.accessibleName.includes(item.label))).toBe(true);
      expect(riskRowNavigation.every((item) => item.title.includes(item.label))).toBe(true);
      expect(riskRowNavigation.some((item) => item.accessibleName.includes("작업:"))).toBe(true);
      expect(riskRowNavigation.every((item) => item.compactLabel.length > 0)).toBe(true);
      expect(riskRowNavigation.every((item) => item.compactLabelVisible)).toBe(true);
      expect(riskRowNavigation.every((item) => !item.compactLabelClipped)).toBe(true);
      expect(riskRowNavigation.every((item) => item.hazardLabelVisible)).toBe(true);
      expect(new Set(riskRowNavigation.map((item) => item.visibleText)).size).toBe(riskRowNavigation.length);
      const riskAssessmentLanding = await page.evaluate(() => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const documentSelect = document.querySelector<HTMLSelectElement>('select[aria-label="편집 문서 선택"]');
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const drilldownSummary = document.querySelector<HTMLElement>('[data-testid="selected-document-drilldown-summary"]');
        const riskRowTabs = document.querySelector<HTMLElement>('[role="tablist"][aria-label="위험 항목 선택"]');
        const riskRow = document.querySelector<HTMLElement>('[data-testid="risk-row-editor-row"]');
        const riskRowHeader = riskRow?.querySelector<HTMLElement>("summary");
        const riskHazardField = document.querySelector<HTMLElement>('[aria-label="행 1 유해·위험요인"]');
        if (!workpackShell || !documentSelect || !toolbar || !drilldownSummary || !riskRowTabs || !riskRow || !riskRowHeader || !riskHazardField) {
          throw new Error("Missing selected risk assessment mobile editor target");
        }
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const riskRowTabsRect = riskRowTabs.getBoundingClientRect();
        const riskRowRect = riskRow.getBoundingClientRect();
        const riskRowHeaderRect = riskRowHeader.getBoundingClientRect();
        const riskHazardFieldRect = riskHazardField.getBoundingClientRect();
        const toolbarStyle = getComputedStyle(toolbar);
        return {
          selectedDocument: documentSelect.value,
          toolbarText: toolbar.textContent?.replace(/\s+/gu, " ").trim(),
          drilldownSummaryText: drilldownSummary.textContent?.replace(/\s+/gu, " ").trim(),
          riskRowText: riskRow.textContent?.replace(/\s+/gu, " ").trim(),
          riskRowTabsTop: Math.round(riskRowTabsRect.top),
          riskRowTabsBottom: Math.round(riskRowTabsRect.bottom),
          riskRowPanelTop: Math.round(riskRowRect.top),
          riskRowTabsBeforePanel: riskRowTabsRect.bottom <= riskRowRect.top + 1,
          riskRowTabsVisibleInPane: riskRowTabsRect.bottom > shellRect.top && riskRowTabsRect.top < shellRect.bottom,
          riskRowHeaderTop: Math.round(riskRowHeaderRect.top),
          riskRowHeaderBottom: Math.round(riskRowHeaderRect.bottom),
          riskHazardFieldTop: Math.round(riskHazardFieldRect.top),
          riskHazardFieldBottom: Math.round(riskHazardFieldRect.bottom),
          riskHazardVisibleHeight: Math.round(Math.min(riskHazardFieldRect.bottom, shellRect.bottom) - Math.max(riskHazardFieldRect.top, shellRect.top)),
          riskRowHeaderVisibleInPane: riskRowHeaderRect.bottom > shellRect.top && riskRowHeaderRect.top < shellRect.bottom,
          riskHazardFieldVisibleInPane: riskHazardFieldRect.bottom > shellRect.top && riskHazardFieldRect.top < shellRect.bottom,
          riskRowHeaderBelowToolbar: riskRowHeaderRect.top >= toolbarRect.bottom - 1,
          toolbarPosition: toolbarStyle.position,
          toolbarTop: Math.round(toolbarRect.top),
          toolbarBottom: Math.round(toolbarRect.bottom),
          toolbarVisibleInPane: toolbarRect.bottom > shellRect.top && toolbarRect.top < shellRect.bottom,
          toolbarCoversHazardField: toolbarRect.bottom > riskHazardFieldRect.top && toolbarRect.top < riskHazardFieldRect.bottom,
          shellTop: Math.round(shellRect.top),
          shellBottom: Math.round(shellRect.bottom),
          shellScrollTop: Math.round(workpackShell.scrollTop),
          pageHeight: Math.round(document.documentElement.scrollHeight),
          viewportHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth
        };
      });
      expect(riskAssessmentLanding.selectedDocument).toBe("riskAssessmentDraft");
      expect(riskAssessmentLanding.toolbarText).toContain("위험성평가표");
      expect(riskAssessmentLanding.drilldownSummaryText).toMatch(/섹션 \d+|^\d+섹션/u);
      expect(riskAssessmentLanding.drilldownSummaryText).toContain("근거");
      expect(riskAssessmentLanding.drilldownSummaryText).toContain("확인");
      expect(riskAssessmentLanding.riskRowText).toContain("근거");
      expect(riskAssessmentLanding.riskRowText).toContain("확인");
      expect(riskAssessmentLanding.toolbarPosition).toBe("sticky");
      expect(riskAssessmentLanding.toolbarVisibleInPane).toBe(true);
      expect(riskAssessmentLanding.toolbarCoversHazardField).toBe(false);
      expect(riskAssessmentLanding.toolbarTop).toBeGreaterThanOrEqual(riskAssessmentLanding.shellTop - 1);
      expect(riskAssessmentLanding.toolbarBottom).toBeLessThan(riskAssessmentLanding.shellBottom);
      expect(riskAssessmentLanding.riskRowTabsBeforePanel).toBe(true);
      expect(riskAssessmentLanding.riskRowTabsVisibleInPane).toBe(true);
      expect(riskAssessmentLanding.riskRowTabsTop).toBeGreaterThanOrEqual(riskAssessmentLanding.toolbarBottom - 1);
      expect(riskAssessmentLanding.riskRowTabsBottom).toBeLessThanOrEqual(riskAssessmentLanding.riskRowPanelTop + 1);
      expect(riskAssessmentLanding.riskRowHeaderVisibleInPane).toBe(true);
      expect(riskAssessmentLanding.riskHazardFieldVisibleInPane).toBe(true);
      expect(riskAssessmentLanding.riskRowHeaderBelowToolbar).toBe(true);
      expect(riskAssessmentLanding.riskRowHeaderTop).toBeGreaterThanOrEqual(riskAssessmentLanding.toolbarBottom - 1);
      expect(riskAssessmentLanding.riskRowHeaderBottom).toBeLessThan(riskAssessmentLanding.shellBottom);
      expect(riskAssessmentLanding.riskHazardFieldTop).toBeLessThan(riskAssessmentLanding.shellBottom);
      expect(riskAssessmentLanding.riskHazardVisibleHeight).toBeGreaterThanOrEqual(40);
      expect(riskAssessmentLanding.shellScrollTop).toBeGreaterThan(0);
      expect(riskAssessmentLanding.pageHeight).toBeLessThanOrEqual(riskAssessmentLanding.viewportHeight + 1);
      expect(riskAssessmentLanding.scrollWidth).toBeLessThanOrEqual(riskAssessmentLanding.viewportWidth + 1);

      const sectionAccordionDefault = await page.evaluate(() => {
        const sections = Array.from(document.querySelectorAll<HTMLDetailsElement>('[data-testid="document-section-accordion"]'));
        return {
          count: sections.length,
          openCount: sections.filter((section) => section.open).length,
          sourceTextareaCount: document.querySelectorAll(".document-source-textarea").length
        };
      });
      expect(sectionAccordionDefault.count).toBe(0);
      expect(sectionAccordionDefault.openCount).toBe(0);
      expect(sectionAccordionDefault.sourceTextareaCount).toBe(0);

      await page.getByTestId("document-section-actions").getByRole("button", { name: "근거 보기" }).click();
      await page.waitForFunction(() => {
        const drawer = document.querySelector<HTMLDetailsElement>('[data-testid="editor-provenance-drawer"]');
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const evidencePanel = document.querySelector<HTMLElement>('[data-testid="editor-evidence-panel"]');
        if (!drawer || !workpackShell || !toolbar || !evidencePanel) return false;
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const evidenceRect = evidencePanel.getBoundingClientRect();
        return drawer.open
          && (document.activeElement as HTMLElement | null)?.dataset?.testid === "editor-evidence-panel"
          && evidenceRect.bottom > shellRect.top
          && evidenceRect.top < shellRect.bottom
          && evidenceRect.top >= toolbarRect.bottom - 1;
      }, undefined, { timeout: 1_000 });
      const evidenceActionLanding = await page.evaluate(async () => {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
        const drawer = document.querySelector<HTMLDetailsElement>('[data-testid="editor-provenance-drawer"]');
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const evidencePanel = document.querySelector<HTMLElement>('[data-testid="editor-evidence-panel"]');
        if (!drawer || !workpackShell || !toolbar || !evidencePanel) {
          throw new Error("Missing document section action target");
        }
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const evidenceRect = evidencePanel.getBoundingClientRect();
        return {
          drawerOpen: drawer.open,
          activeTestId: (document.activeElement as HTMLElement | null)?.dataset?.testid || "",
          shellTop: Math.round(shellRect.top),
          shellBottom: Math.round(shellRect.bottom),
          toolbarBottom: Math.round(toolbarRect.bottom),
          evidenceTop: Math.round(evidenceRect.top),
          evidenceBottom: Math.round(evidenceRect.bottom),
          evidenceVisibleInPane: evidenceRect.bottom > shellRect.top && evidenceRect.top < shellRect.bottom,
          evidenceBelowToolbar: evidenceRect.top >= toolbarRect.bottom - 1,
          pageHeight: Math.round(document.documentElement.scrollHeight),
          viewportHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth
        };
      });
      expect(evidenceActionLanding.drawerOpen).toBe(true);
      expect(evidenceActionLanding.activeTestId).toBe("editor-evidence-panel");
      expect(evidenceActionLanding.evidenceVisibleInPane).toBe(true);
      expect(evidenceActionLanding.evidenceBelowToolbar).toBe(true);
      expect(evidenceActionLanding.evidenceTop).toBeLessThan(evidenceActionLanding.shellBottom);
      expect(evidenceActionLanding.evidenceTop).toBeGreaterThanOrEqual(evidenceActionLanding.toolbarBottom - 1);
      expect(evidenceActionLanding.pageHeight).toBeLessThanOrEqual(evidenceActionLanding.viewportHeight + 1);
      expect(evidenceActionLanding.scrollWidth).toBeLessThanOrEqual(evidenceActionLanding.viewportWidth + 1);

      // 진입 정렬 타이머(최대 약 2.3초)와 글꼴 교체가 끝난 뒤에도 사용자가 연 근거 칸이 화면에 남아 있어야 한다.
      await page.waitForTimeout(2_600);
      const evidenceAfterLandingTimers = await page.evaluate(() => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const evidencePanel = document.querySelector<HTMLElement>('[data-testid="editor-evidence-panel"]');
        if (!workpackShell || !evidencePanel) throw new Error("Missing document section action target");
        const shellRect = workpackShell.getBoundingClientRect();
        const evidenceRect = evidencePanel.getBoundingClientRect();
        return evidenceRect.bottom > shellRect.top && evidenceRect.top < shellRect.bottom;
      });
      expect(evidenceAfterLandingTimers).toBe(true);

      await page.locator('[aria-label="행 1 유해·위험요인"]').focus();

      const riskAssessmentDeepScroll = await page.evaluate(async () => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const hazardField = document.querySelector<HTMLElement>('[aria-label="행 1 유해·위험요인"]');
        const drilldownSummary = document.querySelector<HTMLElement>('[data-testid="selected-document-drilldown-summary"]');
        if (!workpackShell || !toolbar || !hazardField || !drilldownSummary) {
          throw new Error("Missing risk assessment deep-scroll target");
        }
        const nextScrollTop = Math.min(1000, workpackShell.scrollHeight - workpackShell.clientHeight);
        workpackShell.scrollTop = nextScrollTop;
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
        hazardField.focus();
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));

        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const hazardFieldRect = hazardField.getBoundingClientRect();
        return {
          toolbarText: toolbar.textContent?.replace(/\s+/gu, " ").trim(),
          drilldownSummaryText: drilldownSummary.textContent?.replace(/\s+/gu, " ").trim(),
          shellTop: Math.round(shellRect.top),
          shellBottom: Math.round(shellRect.bottom),
          shellScrollTop: Math.round(workpackShell.scrollTop),
          toolbarTop: Math.round(toolbarRect.top),
          toolbarBottom: Math.round(toolbarRect.bottom),
          toolbarVisibleInPane: toolbarRect.bottom > shellRect.top && toolbarRect.top < shellRect.bottom,
          toolbarCoversHazardField: toolbarRect.bottom > hazardFieldRect.top && toolbarRect.top < hazardFieldRect.bottom,
          pageHeight: Math.round(document.documentElement.scrollHeight),
          viewportHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth
        };
      });
      expect(riskAssessmentDeepScroll.toolbarText).toContain("위험성평가표");
      expect(riskAssessmentDeepScroll.drilldownSummaryText).toMatch(/섹션 \d+|^\d+섹션/u);
      expect(riskAssessmentDeepScroll.drilldownSummaryText).toContain("근거");
      expect(riskAssessmentDeepScroll.drilldownSummaryText).toContain("확인");
      expect(riskAssessmentDeepScroll.toolbarCoversHazardField).toBe(false);
      expect(riskAssessmentDeepScroll.pageHeight).toBeLessThanOrEqual(riskAssessmentDeepScroll.viewportHeight + 1);
      expect(riskAssessmentDeepScroll.scrollWidth).toBeLessThanOrEqual(riskAssessmentDeepScroll.viewportWidth + 1);

      await details.locator(":scope > summary").click();
      const expanded = await page.evaluate(() => {
        const detailsElement = document.querySelector<HTMLDetailsElement>('[data-testid="mobile-document-details"]');
        const remainingList = document.querySelector(".safeclaw-mobile-remaining-list");
        const actionList = document.querySelector(".safeclaw-mobile-detail-actions");
        if (!detailsElement || !remainingList || !actionList) {
          throw new Error("Missing expanded mobile document detail target");
        }
        const controls = detailsElement.querySelectorAll(":scope > summary, button, a");
        const allLaunchKeys = Array.from(
          document.querySelectorAll<HTMLElement>('.safeclaw-document-cockpit [data-document-key]'),
          (element) => element.dataset.documentKey
        );
        return {
          open: detailsElement.open,
          viewportWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          remainingGap: Number.parseFloat(getComputedStyle(remainingList).rowGap),
          actionGap: Number.parseFloat(getComputedStyle(actionList).rowGap),
          remainingLabels: Array.from(remainingList.querySelectorAll("button"), (button) => button.querySelector("strong")?.textContent),
          controlHeights: Array.from(controls, (control) => Math.round(control.getBoundingClientRect().height)),
          uniqueLaunchKeys: Array.from(new Set(allLaunchKeys)),
          previewCount: detailsElement.querySelectorAll('[data-testid="mobile-primary-preview"] > div').length,
          factCount: detailsElement.querySelectorAll('[data-testid="mobile-submission-facts"] > div').length,
          actionCount: actionList.querySelectorAll("a").length,
          nestedDetails: detailsElement.querySelectorAll("details").length,
          nestedCards: detailsElement.querySelectorAll(".card").length
        };
      });

      expect(expanded.open).toBe(true);
      expect(expanded.scrollWidth).toBeLessThanOrEqual(expanded.viewportWidth + 1);
      expect(expanded.remainingGap).toBe(4);
      expect(expanded.actionGap).toBe(4);
      expect(expanded.remainingLabels).toEqual([
        "외국인 전송본",
        "작업계획서",
        "안전작업허가 확인서",
        "안전보건교육 기록",
        "점검결과 요약",
        "비상대응 절차",
        "사진·증빙",
        "외국인 근로자 출력본",
        "현장 공유 메시지"
      ]);
      expect(expanded.controlHeights.every((height) => height >= 44)).toBe(true);
      expect(expanded.uniqueLaunchKeys).toHaveLength(12);
      expect(expanded.previewCount).toBe(3);
      expect(expanded.factCount).toBe(3);
      expect(expanded.actionCount).toBe(2);
      expect(expanded.nestedDetails).toBe(0);
      expect(expanded.nestedCards).toBe(0);
    },
    90_000
  );

  it("puts supporting document cockpits before their long editors on mobile", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });

    const documentSelect = page.locator('select[aria-label="편집 문서 선택"]');
    const cases = [
      {
        key: "workpackSummaryDraft",
        title: "점검결과 요약",
        cockpitTestId: "summary-document-cockpit",
        requiredText: ["요약 cockpit", "오늘 작업", "핵심 위험", "근거 상태"]
      },
      {
        key: "workPlanDraft",
        title: "작업계획서",
        cockpitTestId: "execution-document-cockpit",
        requiredText: ["작업 실행 cockpit", "작업 순서", "작업중지"]
      },
      {
        key: "workPermitDraft",
        title: "안전작업허가 확인서",
        cockpitTestId: "execution-document-cockpit",
        requiredText: ["작업 실행 cockpit", "허가 조건", "첨부/종료"]
      },
      {
        key: "safetyEducationRecordDraft",
        title: "안전보건교육 기록",
        cockpitTestId: "education-document-cockpit",
        requiredText: ["교육 진행 cockpit", "교육 내용", "이해 확인", "TBM 연계"]
      },
      {
        key: "emergencyResponseDraft",
        title: "비상대응 절차",
        cockpitTestId: "emergency-document-cockpit",
        requiredText: ["비상대응 cockpit", "즉시 중지 기준", "보고 역할", "현장보존"]
      },
      {
        key: "photoEvidenceDraft",
        title: "사진/증빙",
        cockpitTestId: "photo-document-cockpit",
        requiredText: ["사진·증빙 cockpit", "촬영 우선순위", "보관 확인", "연결 근거"]
      },
      {
        key: "foreignWorkerBriefing",
        title: "외국인 근로자 출력본",
        cockpitTestId: "education-document-cockpit",
        requiredText: ["교육 진행 cockpit", "언어 대상", "쉬운 한국어", "통역/관리자 확인", "이해 확인", "TBM 연계"]
      },
      {
        key: "foreignWorkerTransmission",
        title: "외국인 근로자 전송본",
        cockpitTestId: "transmission-document-cockpit",
        requiredText: ["전송 cockpit", "언어 대상", "전송 전 확인", "미리보기 핵심"]
      },
      {
        key: "kakaoMessage",
        title: "현장 공유 메시지",
        cockpitTestId: "transmission-document-cockpit",
        requiredText: ["전송 cockpit", "전송 채널", "공유 · 복창", "미리보기 핵심"]
      }
    ] as const;

    for (const item of cases) {
      await selectDocumentFromWorkbench(page, item.key);
      await expect.poll(async () => documentSelect.inputValue()).toBe(item.key);
      await page.waitForFunction((expectedTitle) => {
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        return toolbar?.textContent?.includes(expectedTitle);
      }, item.title);
      await page.waitForFunction((cockpitTestId) => {
        const shell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const cockpit = document.querySelector<HTMLElement>(`[data-testid="${cockpitTestId}"]`);
        if (!shell || !toolbar || !cockpit) return false;
        const shellRect = shell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const cockpitRect = cockpit.getBoundingClientRect();
        return cockpitRect.top >= toolbarRect.bottom - 1 && cockpitRect.bottom < shellRect.bottom;
      }, item.cockpitTestId);
      await expect.poll(async () => page.locator('[data-testid$="-document-cockpit"]:visible').count()).toBe(1);
      const cockpitContainment = await page.getByTestId(item.cockpitTestId).evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          maxHeight: Number.parseFloat(style.maxHeight),
          overflowY: style.overflowY
        };
      });
      expect(cockpitContainment.maxHeight).toBeLessThanOrEqual(88);
      expect(cockpitContainment.overflowY).toBe("auto");
      await expect.poll(() => page.evaluate((cockpitTestId) => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const cockpit = document.querySelector<HTMLElement>(`[data-testid="${cockpitTestId}"]`);
        if (!workpackShell || !toolbar || !cockpit) return false;
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const cockpitRect = cockpit.getBoundingClientRect();
        return cockpitRect.top >= toolbarRect.bottom - 1 && cockpitRect.bottom < shellRect.bottom;
      }, item.cockpitTestId), { message: `${item.key} cockpit`, timeout: 3_000 }).toBe(true);
      await expect.poll(() => page.evaluate(() => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const sectionActions = document.querySelector<HTMLElement>('[data-testid="document-section-actions"]');
        if (!workpackShell || !sectionActions) return false;
        return sectionActions.getBoundingClientRect().bottom <= workpackShell.getBoundingClientRect().bottom - 32;
      }), { message: `${item.key} first action`, timeout: 3_000 }).toBe(true);

      const metrics = await page.evaluate((cockpitTestId) => {
        const workpackShell = document.querySelector<HTMLElement>(".workpack-shell");
        const toolbar = document.querySelector<HTMLElement>(".document-toolbar");
        const cockpit = document.querySelector<HTMLElement>(`[data-testid="${cockpitTestId}"]`);
        const firstTextarea = document.querySelector<HTMLElement>(".document-section-textarea");
        const fieldStrip = document.querySelector<HTMLElement>('[data-testid="document-section-field-strip"]');
        const sectionActions = document.querySelector<HTMLElement>('[data-testid="document-section-actions"]');
        const documentSelectElement = document.querySelector<HTMLSelectElement>('select[aria-label="편집 문서 선택"]');
        if (!workpackShell || !toolbar || !cockpit || !firstTextarea || !fieldStrip || !sectionActions || !documentSelectElement) {
          throw new Error("Missing execution document cockpit target");
        }
        const shellRect = workpackShell.getBoundingClientRect();
        const toolbarRect = toolbar.getBoundingClientRect();
        const cockpitRect = cockpit.getBoundingClientRect();
        const textareaRect = firstTextarea.getBoundingClientRect();
        const fieldStripRect = fieldStrip.getBoundingClientRect();
        const sectionActionsRect = sectionActions.getBoundingClientRect();
        return {
          selectedDocument: documentSelectElement.value,
          scrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          pageHeight: Math.round(document.documentElement.scrollHeight),
          viewportHeight: window.innerHeight,
          shellTop: Math.round(shellRect.top),
          shellBottom: Math.round(shellRect.bottom),
          shellScrollTop: Math.round(workpackShell.scrollTop),
          shellClientHeight: Math.round(workpackShell.clientHeight),
          shellScrollHeight: Math.round(workpackShell.scrollHeight),
          toolbarTop: Math.round(toolbarRect.top),
          toolbarBottom: Math.round(toolbarRect.bottom),
          toolbarText: toolbar.textContent?.replace(/\s+/gu, " ").trim(),
          cockpitTop: Math.round(cockpitRect.top),
          cockpitBottom: Math.round(cockpitRect.bottom),
          cockpitText: cockpit.textContent?.replace(/\s+/gu, " ").trim(),
          cockpitVisibleInPane: cockpitRect.bottom > shellRect.top && cockpitRect.top < shellRect.bottom,
          cockpitBelowToolbar: cockpitRect.top >= toolbarRect.bottom - 1,
          firstActionBottom: Math.round(sectionActionsRect.bottom),
          textareaTop: Math.round(textareaRect.top),
          textareaBottom: Math.round(textareaRect.bottom),
          fieldStripTop: Math.round(fieldStripRect.top),
          textareaVisibleInPane: textareaRect.bottom > shellRect.top && textareaRect.top < shellRect.bottom
        };
      }, item.cockpitTestId);
      expect(metrics.selectedDocument).toBe(item.key);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
      expect(metrics.pageHeight).toBeLessThanOrEqual(metrics.viewportHeight + 1);
      expect(metrics.toolbarText).toContain(item.title);
      expect(metrics.toolbarTop).toBeGreaterThanOrEqual(metrics.shellTop - 1);
      expect(metrics.toolbarBottom).toBeLessThan(metrics.shellBottom);
      expect(metrics.cockpitVisibleInPane).toBe(true);
      expect(metrics.cockpitBelowToolbar).toBe(true);
      expect(metrics.cockpitTop).toBeGreaterThanOrEqual(metrics.toolbarBottom - 1);
      expect(metrics.cockpitBottom, item.title).toBeLessThan(metrics.shellBottom);
      expect(metrics.firstActionBottom, item.title).toBeLessThanOrEqual(metrics.shellBottom - 32);
      item.requiredText.forEach((text) => expect(metrics.cockpitText).toContain(text));
      expect(metrics.textareaTop).toBeGreaterThanOrEqual(metrics.cockpitBottom);
      expect(metrics.fieldStripTop).toBeGreaterThanOrEqual(metrics.cockpitBottom);
      expect(metrics.textareaBottom).toBeGreaterThan(metrics.textareaTop);
      expect(metrics.shellScrollHeight).toBeGreaterThan(metrics.shellClientHeight);
      expect(metrics.shellScrollTop).toBeGreaterThan(0);
    }

    await page.close();
  }, 90_000);

  it("keeps every risk row reachable while mounting only the selected row editor", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 723 } });
    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });

    const selectors = page.getByTestId("risk-row-selector");
    await expect.poll(() => selectors.count()).toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.getByTestId("risk-row-editor-row").count()).toBe(1);
    await expect.poll(() => page.getByRole("textbox", { name: "행 1 유해·위험요인" }).count()).toBe(1);

    await selectors.nth(1).click();

    await expect.poll(() => selectors.nth(1).getAttribute("aria-selected")).toBe("true");
    await expect.poll(() => page.getByTestId("risk-row-editor-row").count()).toBe(1);
    await expect.poll(() => page.getByRole("textbox", { name: "행 1 유해·위험요인" }).count()).toBe(0);
    await expect.poll(() => page.getByRole("textbox", { name: "행 2 유해·위험요인" }).count()).toBe(1);
  }, 90_000);

  it("keeps the editor workspace and expanded tools contained at 390px", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="workpack-editor-workspace"]').scrollIntoViewIfNeeded();

    await selectDocumentFromWorkbench(page, "tbmBriefing");
    await page.locator('[data-testid="editor-provenance-drawer"] > summary').click();
    await page.locator('[data-testid="editor-export-panel"] > summary').click();

    const metrics = await page.evaluate(() => {
      const viewportWidth = window.innerWidth;
      const selectors = [
        '[data-testid="workpack-editor-workspace"]',
        '[data-testid="editor-document-body"]',
        '[data-testid="editor-secondary-tools"]',
        ".document-textarea",
        '[data-testid="editor-evidence-panel"]',
        '[data-testid="editor-quality-panel"]',
        '[data-testid="editor-graph-panel"]',
        '[data-testid="editor-export-panel"]'
      ];
      const bounds = selectors.map((selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Missing mobile layout target: ${selector}`);
        const rect = element.getBoundingClientRect();
        return { selector, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
      });
      const desktopTabs = document.querySelector(".doc-tab-list");
      const mobileSelect = document.querySelector('select[aria-label="편집 문서 선택"]');
      if (!desktopTabs || !mobileSelect) throw new Error("Missing responsive document navigation");
      return {
        viewportWidth,
        scrollWidth: document.documentElement.scrollWidth,
        bounds,
        desktopTabsDisplay: getComputedStyle(desktopTabs).display,
        mobileSelectDisplay: getComputedStyle(mobileSelect).display,
        textareaLabel: document.querySelector(".document-textarea")?.getAttribute("aria-label")
      };
    });

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    expect(metrics.desktopTabsDisplay).toBe("none");
    expect(metrics.mobileSelectDisplay).not.toBe("none");
    expect(metrics.textareaLabel).toBe("TBM/작업 전 안전점검회의 편집");
    metrics.bounds.forEach((rect) => {
      expect(rect.left, rect.selector).toBeGreaterThanOrEqual(0);
      expect(rect.right, rect.selector).toBeLessThanOrEqual(metrics.viewportWidth + 1);
      expect(rect.width, rect.selector).toBeGreaterThan(0);
    });
  }, 90_000);

  it("keeps the opened submission preview contained", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1180, height: 860 } });
    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await page.locator(".workpack-shell").scrollIntoViewIfNeeded();
    await page.locator(".submission-preview-panel summary").click();
    await page.locator(".submission-preview-panel .safety-form-preview").waitFor({ state: "visible" });

    const metrics = await page.evaluate(() => {
      const editor = document.querySelector(".document-editor");
      const preview = document.querySelector(".submission-preview-panel .safety-form-preview");
      const tableWrap = document.querySelector(".submission-preview-panel .safety-form-table-wrap");
      const documentTitle = document.querySelector(".submission-preview-panel .safety-form-preview-head strong");
      const sectionTitle = document.querySelector(".submission-preview-panel .safety-form-section-stack h3");
      const firstHeader = document.querySelector(".submission-preview-panel .safety-form-preview th");
      if (!editor || !preview || !tableWrap || !documentTitle || !sectionTitle || !firstHeader) throw new Error("Missing submission preview targets");
      const editorRect = editor.getBoundingClientRect();
      const previewRect = preview.getBoundingClientRect();
      const previewStyle = getComputedStyle(preview);
      const tableWrapStyle = getComputedStyle(tableWrap);
      const documentTitleStyle = getComputedStyle(documentTitle);
      const sectionTitleStyle = getComputedStyle(sectionTitle);
      const firstHeaderStyle = getComputedStyle(firstHeader);
      return {
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        editorLeft: Math.round(editorRect.left),
        editorRight: Math.round(editorRect.right),
        previewLeft: Math.round(previewRect.left),
        previewRight: Math.round(previewRect.right),
        previewOverflowX: previewStyle.overflowX,
        previewBackground: previewStyle.backgroundColor,
        previewColor: previewStyle.color,
        tableWrapBorderRadius: Number.parseFloat(tableWrapStyle.borderRadius),
        tableWrapBorderColor: tableWrapStyle.borderTopColor,
        documentTitleLetterSpacing: documentTitleStyle.letterSpacing === "normal" ? 0 : Number.parseFloat(documentTitleStyle.letterSpacing),
        sectionTitleLetterSpacing: sectionTitleStyle.letterSpacing === "normal" ? 0 : Number.parseFloat(sectionTitleStyle.letterSpacing),
        sectionTitleBackground: sectionTitleStyle.backgroundColor,
        sectionTitleColor: sectionTitleStyle.color,
        sectionTitleBorderRadius: Number.parseFloat(sectionTitleStyle.borderRadius),
        firstHeaderBackground: firstHeaderStyle.backgroundColor,
        firstHeaderColor: firstHeaderStyle.color,
        firstHeaderBorderColor: firstHeaderStyle.borderBottomColor
      };
    });

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewportWidth + 1);
    expect(metrics.previewLeft).toBeGreaterThanOrEqual(metrics.editorLeft);
    expect(metrics.previewRight).toBeLessThanOrEqual(metrics.editorRight);
    expect(metrics.previewOverflowX).toBe("auto");
    expect(metrics.previewBackground).toBe("rgb(255, 255, 255)");
    expect(metrics.previewColor).not.toBe("rgb(246, 245, 239)");
    expect(metrics.tableWrapBorderRadius).toBeGreaterThanOrEqual(2);
    expect(metrics.tableWrapBorderRadius).toBeLessThanOrEqual(8);
    expect(metrics.tableWrapBorderColor).toBe("rgb(207, 223, 228)");
    expect({
      title: metrics.documentTitleLetterSpacing,
      section: metrics.sectionTitleLetterSpacing
    }).toEqual({
      title: expect.closeTo(-0.533334, 5),
      section: expect.closeTo(-0.186667, 5)
    });
    expect(metrics.sectionTitleBackground).toBe("rgb(241, 248, 250)");
    expect(metrics.sectionTitleColor).toBe("rgb(11, 42, 54)");
    expect(metrics.sectionTitleBorderRadius).toBeGreaterThanOrEqual(2);
    expect(metrics.firstHeaderBackground).toBe("rgb(241, 248, 250)");
    expect(metrics.firstHeaderColor).toBe("rgb(11, 42, 54)");
    expect(metrics.firstHeaderBorderColor).toBe("rgb(207, 223, 228)");
  }, 90_000);

  it("shows server export as locked while preserving browser-side formats", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1440, height: 723 } });
    await page.route("**/api/export/pdf", async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        status: 200,
        body: JSON.stringify({
          ok: true,
          admission: {
            mode: "unavailable",
            ready: false,
            reason: "distributed_limiter_unavailable"
          }
        })
      });
    });

    await page.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    await page.getByTestId("editor-export-panel").locator(":scope > summary").click();
    const readiness = page.locator('[data-server-export-readiness="locked"]');
    await readiness.waitFor({ state: "visible" });

    await expect.poll(() => readiness.textContent()).toContain("정식 출력 잠김 · PDF·호환 형식 사용");
    expect(await page.getByRole("button", { name: "Excel 표 양식(.xlsx)" }).isDisabled()).toBe(true);
    expect(await page.getByRole("button", { name: "한글 표 양식(.hwp)" }).isDisabled()).toBe(true);
    expect(await page.getByRole("button", { name: "PDF(브라우저 인쇄)" }).isEnabled()).toBe(true);

    const exportPanel = page.getByTestId("editor-export-panel");
    const secondaryTools = page.getByTestId("editor-secondary-tools");
    const [exportBounds, toolsBounds] = await Promise.all([
      exportPanel.boundingBox(),
      secondaryTools.boundingBox()
    ]);
    expect(exportBounds).not.toBeNull();
    expect(toolsBounds).not.toBeNull();
    expect(exportBounds!.width).toBeGreaterThanOrEqual(toolsBounds!.width - 16);
    expect(exportBounds!.height).toBeLessThan(1_200);
    expect((await page.getByRole("button", { name: "Excel 표 양식(.xlsx)" }).boundingBox())!.width).toBeGreaterThan(180);

    const betaSummary = page.locator(".download-bar details summary", { hasText: "베타 형식" });
    await betaSummary.click();
    expect(await page.getByRole("button", { name: "XLS(구형 호환)" }).isEnabled()).toBe(true);
    expect(await page.getByRole("button", { name: ".hwpx 텍스트 초안" }).isEnabled()).toBe(true);
    expect((await page.getByRole("button", { name: "XLS(구형 호환)" }).boundingBox())!.width).toBeGreaterThan(140);
    await betaSummary.click();

    const mobilePage = await browser.newPage({ viewport: { width: 390, height: 723 } });
    await mobilePage.route("**/api/export/pdf", async (route) => {
      if (route.request().method() !== "GET") {
        await route.continue();
        return;
      }
      await route.fulfill({
        contentType: "application/json",
        status: 200,
        body: JSON.stringify({
          ok: true,
          admission: {
            mode: "unavailable",
            ready: false,
            reason: "distributed_limiter_unavailable"
          }
        })
      });
    });
    await mobilePage.goto(`${baseUrl}/documents?theme=day`, { waitUntil: "networkidle" });
    const mobileExportPanel = mobilePage.getByTestId("editor-export-panel");
    const mobileSecondaryTools = mobilePage.getByTestId("editor-secondary-tools");
    await mobileExportPanel.locator(":scope > summary").click();
    await mobilePage.locator('[data-server-export-readiness="locked"]').waitFor({ state: "visible" });
    const [mobileExportBounds, mobileToolsBounds, mobilePdfBounds] = await Promise.all([
      mobileExportPanel.boundingBox(),
      mobileSecondaryTools.boundingBox(),
      mobilePage.getByRole("button", { name: "PDF(브라우저 인쇄)" }).boundingBox()
    ]);
    expect(mobileExportBounds).not.toBeNull();
    expect(mobileToolsBounds).not.toBeNull();
    expect(mobilePdfBounds).not.toBeNull();
    expect(mobileExportBounds!.width).toBeGreaterThanOrEqual(mobileToolsBounds!.width - 24);
    expect(mobilePdfBounds!.width).toBeGreaterThan(220);

    await mobilePage.locator(".download-bar details summary", { hasText: "베타 형식" }).click();
    expect(await mobilePage.getByRole("button", { name: "XLS(구형 호환)" }).isEnabled()).toBe(true);
    expect(await mobilePage.getByRole("button", { name: ".hwpx 텍스트 초안" }).isEnabled()).toBe(true);
    expect((await mobilePage.getByRole("button", { name: "XLS(구형 호환)" }).boundingBox())!.width).toBeGreaterThanOrEqual(220);
    await mobilePage.close();
  }, 90_000);

  it("keeps exported HTML document styling aligned with the workspace system", async () => {
    if (!browser) throw new Error("Browser was not started");
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.addInitScript(() => {
      type CapturedDownload = { type: string; text: string };
      const captureTarget = window as unknown as { __safeclawDownloads: CapturedDownload[] };
      captureTarget.__safeclawDownloads = [];
      const originalCreateObjectUrl = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (object: Blob | MediaSource) => {
        if (object instanceof Blob && /html|text|msword|excel/.test(object.type)) {
          void object.text().then((text) => {
            captureTarget.__safeclawDownloads.push({ type: object.type, text });
          });
        }
        return originalCreateObjectUrl(object);
      };
    });

    await page.goto(`${baseUrl}/documents`, { waitUntil: "networkidle" });
    await page.locator(".workpack-shell").scrollIntoViewIfNeeded();
    await page.locator('[data-testid="editor-export-panel"] > summary').click();
    await page.locator(".download-bar details summary", { hasText: "베타 형식" }).click();
    await page.locator(".advanced-download-grid button", { hasText: "HTML" }).click();
    await page.waitForFunction(() => {
      const captureTarget = window as unknown as { __safeclawDownloads?: Array<{ text: string }> };
      return Boolean(captureTarget.__safeclawDownloads?.some((item) => item.text.includes("safety-form-page")));
    });

    const html = await page.evaluate(() => {
      const captureTarget = window as unknown as { __safeclawDownloads?: Array<{ text: string }> };
      return captureTarget.__safeclawDownloads?.find((item) => item.text.includes("safety-form-page"))?.text || "";
    });

    expect(html).toContain("#fafafb");
    expect(html).toContain("#e6e8eb");
    expect(html).toContain("border-radius: 12px");
    expect(html).not.toContain("#ece7dc");
    expect(html).not.toContain("#f2ead9");
    expect(html).not.toContain("background: #161b22");
    expect(html).not.toContain("background: #285f45");
    expect(html).not.toContain("border: 2px solid #161b22");
  }, 90_000);
});

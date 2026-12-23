/// <reference types="vite/client" />
import { randomUUID } from "node:crypto";
import { getRouteMatcher } from "next/dist/shared/lib/router/utils/route-matcher";
import { getRouteRegex } from "next/dist/shared/lib/router/utils/route-regex";
import { chromium, type Page } from "playwright";
import { expect, it } from "vitest";
import { startIsolatedNextBrowserHarness } from "../helpers/isolated-next-browser-harness";
import { button, disclosure, memberBundle, openCycle, site } from "./helpers/launch-ux-d-page";

const token = "fixture-" + randomUUID();
const receipt = randomUUID();
const reportId = randomUUID();
const workerName = "김합성";
const task = { key: "unload", label: "하역" };
const description = "발판 깨짐";
const measure = "발판 교체";
const publicResult = "새 발판을 고정했어요";
const sent = { id: reportId, taskKey: task.key, taskLabel: task.label, description, reportKind: "hazard" };
const text = (p: Page) => p.locator("body").innerText();

async function mobileWidth(page: Page) {
  const widths = await page.evaluate(async () => {
    await document.fonts.ready;
    return [innerWidth, innerHeight, document.documentElement.scrollWidth];
  });
  expect(widths).toEqual([390, 844, 390]);
}

it("G2-1 작업자 390px · 안내를 읽고 사진 없이 보내고 같은 기기로 돌아와 결과를 확인한다", async () => {
  // Resolve the public page export before starting a cold Next server for the mobile interaction.
  const path = "/participate/" + token;
  const pages = import.meta.glob<{ default: unknown }>("/app/participate/**/page.tsx");
  const entry = Object.entries(pages).find(([file]) =>
    getRouteMatcher(getRouteRegex(file.slice("/app".length, -"/page.tsx".length)))(path));
  const pageModule = await entry?.[1]();
  expect(pageModule?.default, "GET /participate/[token] 공개 화면").toBeDefined();
  const h = await startIsolatedNextBrowserHarness({
    slug: "worker-report", portSalt: 714, initialPath: "/brand/ClawMark.svg",
    environment: { SAFECLAW_RISK_LEDGER_ENABLED: "true" },
  });
  try {
    const page = await h.browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    page.setDefaultTimeout(5000);
    const calls: { path: string; body: Record<string, unknown>; receipt?: string }[] = [];
    let done = false;
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== h.baseUrl) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const base = "/api/risk-v0/participate/" + token;
      if (!url.pathname.startsWith(base)) return route.abort();
      const path = url.pathname.slice(base.length);
      const body = req.postData() ? req.postDataJSON() : {};
      const credential = req.headers()["x-report-receipt"];
      calls.push({ path, body, receipt: credential });
      if (!path) return route.fulfill({ json: { siteName: site, tasks: [task] } });
      if (path === "/reports") return route.fulfill({ status: 201, json: { reportId, receipt, status: "received" } });
      if (credential !== receipt) return route.fulfill({ status: 403, json: { ok: false } });
      if (path === "/mine") return route.fulfill({ json: { reports: [
        done ? { ...sent, status: "action_done", publicResult } : { ...sent, status: "received" },
      ] } });
      if (path === "/responses") return route.fulfill({ json: { reportId, status: "worker_confirmed" } });
      return route.abort();
    });
    const response = await page.goto(h.baseUrl + path, { waitUntil: "commit", timeout: 90_000 });
    expect(response?.status(), "GET /participate/[token]").toBe(200);
    await page.getByText("이름은 회사의 위험성평가 기록에 남습니다", { exact: false }).first().waitFor();
    await mobileWidth(page);
    await page.getByRole("textbox", { name: /이름/ }).fill(workerName);
    const work = page.getByRole("combobox", { name: /작업|하는 일/ });
    if (await work.isVisible()) await work.selectOption({ label: task.label });
    else await page.getByText(task.label, { exact: true }).first().click();
    const kind = page.getByRole("combobox", { name: /종류/ });
    if (await kind.isVisible()) await kind.selectOption({ label: "위험요인" });
    else await page.getByText(/^\s*위험\s*요인\s*$/u).first().click();
    await page.getByRole("textbox", { name: /설명|어떤 위험|내용|무엇/ }).fill(description);
    await mobileWidth(page);
    await button(page, /보내기|제보하기|알리기/).click();
    await expect.poll(() => calls.filter(c => c.path === "/reports")).toHaveLength(1);
    expect(calls.find(c => c.path === "/reports")!.body).toMatchObject({
      workerName, taskKey: task.key, reportKind: "hazard", description, requestId: expect.stringMatching(/\S/u),
    });
    await expect.poll(() => text(page)).toMatch(/받았|받음|접수|보냈/u);
    expect(await button(page, /확인했어요/).isVisible()).toBe(false);
    done = true;
    await page.reload();
    const mine = disclosure(page, /내가 보낸|내 제보/);
    if (await mine.isVisible()) await mine.click();
    await page.getByText(publicResult, { exact: false }).first().waitFor();
    expect(await text(page)).not.toContain(workerName);
    await mobileWidth(page);
    await button(page, /확인했어요/).click();
    await expect.poll(() => calls.filter(c => c.path === "/responses")).toMatchObject([
      { receipt, body: { reportId, response: "confirmed" } },
    ]);
  } finally {
    await h.stop();
  }
}, 240_000);

it("G2-1 관리자 · 참여 링크 발급, 받은 위험 한 건과 실명, 대책·기한 입력, 채택 후 별도 이행 결과 등록", async () => {
  const assets = await memberBundle();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    const actions: Record<string, unknown>[] = [];
    let issued = false;
    const dueOn = "2026-12-26";
    const report = () => ({ ...sent, workerName, status: actions.length === 0 ? "received" : actions.length === 1 ? "accepted" : "action_done" });
    await openCycle(page, assets, { connectLedger: async p => {
      await p.route("**/ledger/report-links**", route => {
        if (route.request().method() === "GET") return route.fulfill({ json: { links: [] } });
        issued = true;
        return route.fulfill({ status: 201, json: { id: randomUUID(), token, url: "http://127.0.0.1/participate/" + token } });
      });
      await p.route("**/ledger/worker-reports**", route => {
        if (route.request().method() === "GET") return route.fulfill({ json: { reports: [report()] } });
        actions.push(route.request().postDataJSON());
        return route.fulfill({ json: { report: report() } });
      });
    } });
    const panel = disclosure(page, /근로자 참여|받은 위험/).first();
    const issue = button(page, /참여.*링크.*(?:만들|발급)|링크.*(?:만들|발급)/);
    if (!await issue.isVisible() && await panel.isVisible()) await panel.click();
    expect(await issue.count(), "관리자 원장의 참여 링크 발급 버튼").toBeGreaterThan(0);
    await issue.click();
    await expect.poll(() => issued).toBe(true);
    await expect.poll(() => text(page)).toMatch(/받은 위험\s*[\[(]?\s*1/u);
    const inbox = disclosure(page, /받은 위험/).first();
    if (!await page.getByText(workerName, { exact: false }).first().isVisible() && await inbox.isVisible()) await inbox.click();
    for (const value of [workerName, description, task.label]) expect(await text(page)).toContain(value);
    await page.getByRole("textbox", { name: /조치 내용|개선대책|할 일/ }).fill(measure);
    await page.getByLabel(/기한|언제까지/).filter({ visible: true }).fill(dueOn);
    await button(page, /평가표에 넣기/).click();
    await expect.poll(() => actions).toMatchObject([{ action: "accept", measure, dueOn }]);
    await page.getByRole("textbox", { name: /이행 결과|조치 결과|처리 결과/ }).fill(publicResult);
    await button(page, /조치 완료|이행 결과 등록|조치 결과 등록/).click();
    await expect.poll(() => actions).toMatchObject([{ action: "accept" }, { action: "action_done", publicResult }]);
  } finally {
    await browser.close();
  }
}, 90_000);

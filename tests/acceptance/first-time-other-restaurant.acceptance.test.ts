import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi, type LedgerApiExtras } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { memberBundle } from "./helpers/launch-ux-d-page";
import { forType, pair, sorted } from "./helpers/reviewed-source";
import { walkXlsxEngine, xlsxMime } from "./helpers/walk-xlsx";
import koshaRevisions from "../../evaluation/kosha261224/revisions.json";

type Body = Record<string, unknown>;
type Row = { hazard: string; controlMeasure: string };
type Call = { action: string; body: Body; status: number; response: Body };
const origin = "http://127.0.0.1";
const other = /^그 밖의 음식점(?:\s|$)/u;
const workplace = "QA 합성 음식점";
const bizNo = "1234567891";
const today = "2026-12-24";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { name, exact: true });
const pairs = (rows: Row[]) => sorted(rows.map(row => pair(row.hazard, row.controlMeasure)));

let browser: Browser;
let app: Awaited<ReturnType<typeof memberBundle>>;
let engine: ReturnType<typeof walkXlsxEngine>;

async function serve(page: Page) {
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: scope.organizationId, name: "QA 합성 조직", owner_id: user }],
    [{ id: scope.siteId, name: workplace, organization_id: scope.organizationId }]);
  const service = createLedgerService({ store: db.store, files: files.store, scopeReader: db.reader,
    runJob: engine.worker(files, []), qualityPolicy: "reason", today: () => today, newId: randomUUID });
  const reference = { enabled: true, allIndustries: true,
    hazards: supabaseHazardSuggestionReader(snapshotClient().client),
    lookupWorkplaces: async bizNo => ({ ok: true, rows: [{ bizNo, since: null, name: workplace,
      address: "합성 주소", headcount: 3, industry: "기관 구내식당업", industryCode: "91002", ksicCode: "56130" }] }),
  } satisfies LedgerApiExtras & { enabled: boolean };
  const calls: Call[] = [];
  await page.clock.install({ time: new Date(today + "T03:00:00Z") });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/":
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/qa.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/qa.js"></script></html>' });
      case "/qa.css": return route.fulfill({ contentType: "text/css", body: app.css });
      case "/qa.js": return route.fulfill({ contentType: "text/javascript", body: app.js });
      case "/brand/Wordmark.svg": return route.fulfill({ contentType: "image/svg+xml", path: "public/brand/Wordmark.svg" });
      case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>QA 로그인</h1>" });
      case "/api/operator-session": return route.fulfill({ status: 204 });
      case "/fixture-session": return route.fulfill({ json: { access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: user, aud: "authenticated", user_metadata: { full_name: "QA 담당" }, app_metadata: {} } } });
    }
    if (url.pathname.startsWith("/mem/")) {
      return route.fulfill({ contentType: xlsxMime, body: Buffer.from(files.get(url.href)),
        headers: { "Content-Disposition": 'attachment; filename="QA-restaurant.xlsx"' } });
    }
    const match = /^\/api\/risk-v0\/(ledger|first-time-guest)\/(.+)$/u.exec(url.pathname);
    if (!match) return route.abort();
    const [, api, action] = match;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() as Body : {};
    const result = api === "ledger"
      ? await handleLedgerApi(service, user, { method, segments: action.split("/"), body: { ...scope, ...body }, query: url.searchParams }, reference)
      : await handleGuestFirstTime({ method, action, body, clientKey: user }, reference);
    if (method === "POST") calls.push({ action, body, status: result.status, response: result.body });
    return route.fulfill({ status: result.status, json: result.body });
  });
  return (action: string) => calls.filter(call => call.action === action).at(-1);
}

async function previewPairs(page: Page) {
  const groups = page.getByRole("button", { name: / · 위험 \d+개/u }).and(page.locator("button[aria-expanded]"));
  await groups.first().waitFor();
  const observed: string[] = [];
  for (const group of await groups.all()) {
    if (await group.getAttribute("aria-expanded") !== "true") {
      await group.evaluate(element => element.scrollIntoView({ block: "center" }));
      await group.click();
    }
    const section = group.locator("../..");
    const more = section.getByRole("button", { name: /^나머지 \d+줄 보기$/u });
    if (await more.isVisible()) {
      await more.evaluate(element => element.scrollIntoView({ block: "center" }));
      await more.click();
    }
    const cards = section.locator("article:visible").filter({ has: page.locator("summary", { hasText: "대책 보기" }) });
    await cards.first().waitFor();
    observed.push(...await cards.evaluateAll(elements => elements.map(card =>
      JSON.stringify([card.querySelector("p")?.textContent, card.querySelector("details p")?.textContent]))));
  }
  return sorted(observed);
}

async function workbookPairs(path: string) {
  const bytes = await readFile(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet = workbook.getWorksheet("3 위험성평가표");
  if (!sheet) throw new Error("다운로드한 엑셀에 위험성평가표 시트가 없어요");
  let hazard = 0, measure = 0;
  const observed: string[] = [];
  sheet.eachRow(row => {
    if (!hazard) {
      row.eachCell((cell, column) => {
        if (cell.text === "위험한 상황과 결과") hazard = column;
        if (cell.text === "감소대책") measure = column;
      });
      return;
    }
    if (/^\d+$/u.test(row.getCell(1).text)) observed.push(pair(row.getCell(hazard).text, row.getCell(measure).text));
  });
  expect(hazard).toBeGreaterThan(0);
  expect(measure).toBeGreaterThan(0);
  return sorted(observed);
}

describe("delta_10 · 그 밖의 음식점에서 고른 한 유형으로 엑셀 받기", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    engine = walkXlsxEngine();
    app = await memberBundle();
    browser = await chromium.launch();
  }, 90_000);
  afterAll(async () => { await browser?.close(); });

  it.each([
    ["member", 390, "korean", false], ["member", 1280, "chinese", false],
    ["guest", 390, "pizza", false], ["guest", 1280, "cafe", false],
    ["member", 390, "pizza", true], ["member", 1280, "cafe", true],
  ] as const)("%s %i px · %s · 사업자번호 추천 %s", async (mode, width, typeId, lookup) => {
    const type = forType(typeId);
    const expected = sorted(new Set(type.initial.map(row => {
      const revision = koshaRevisions.find(edit => edit.industry === type.industry && edit.typeId === typeId
        && edit.job === row.job && edit.concept === row.concept
        && edit.currentHazard === row.hazard && edit.currentMeasure === row.measure);
      return revision ? pair(revision.hazard, revision.measure) : pair(row.hazard, row.measure);
    })));
    expect(type.industry).toBe("91002");
    expect(expected.length).toBeGreaterThan(0);
    const page = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true, serviceWorkers: "block" });
    page.setDefaultTimeout(8_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      const last = await serve(page);
      const guest = mode === "guest";
      const member = () => page.goto(origin + "/#workspace-resume");
      if (guest) await page.goto(origin + "/#guest"); else await member();
      const search = page.getByRole("searchbox", { name: "업종 검색", exact: true });
      if (!(await search.isVisible())) await page.getByRole("button", { name: /^처음 만들어요/u }).click();
      if (lookup) {
        await search.fill(bizNo);
        await button(page, "사업자번호로 찾기").click();
        await expect.poll(() => last("workplace")).toMatchObject({ status: 200, body: { bizNo },
          response: { rows: [{ name: workplace, industryCode: "91002", ksicCode: "56130" }] } });
        await page.getByRole("button", { name: /^QA 합성 음식점 · 합성 주소 · 공단 기준 3명/u }).click();
      }
      const group = page.getByRole("group", { name: lookup ? "조회한 업종과 가까워요" : "자주 쓰는 업종", exact: true });
      await group.getByRole("button", { name: other }).click();
      await heading(page, "어떤 곳인가요?").waitFor();
      const types = page.getByRole("group", { name: "사업 유형", exact: true });
      await types.getByRole("button", { name: forType("korean").label, exact: true }).waitFor();
      await types.getByRole("button", { name: forType("chinese").label, exact: true }).waitFor();
      expect(await types.getByRole("button", { name: "여러 가지 해요", exact: true }).count()).toBe(0);
      const preview = guest ? "preview" : "first-time-preview";
      expect(last(preview), "유형을 고르기 전 미리보기 요청").toBeUndefined();
      await types.getByRole("button", { name: type.label, exact: true }).click();
      await heading(page, /^위험 \d+개를 담았어요$/u).waitFor();
      expect(last(preview)).toMatchObject({ status: 200, body: { answers: { business: "91002", typeId } } });
      expect.soft(pairs(last(preview)?.response.rows as Row[]), "미리보기 응답").toEqual(expected);
      expect.soft(await previewPairs(page), "고르기 화면").toEqual(expected);
      if (guest) {
        await button(page, "평가표 초안 보기").click();
        const table = page.getByRole("table", { name: "평가표 초안", exact: true });
        await table.waitFor();
        expect(last("draft")).toMatchObject({ status: 200, body: { answers: { business: "91002", typeId } } });
        expect.soft(pairs(last("draft")?.response.rows as Row[]), "비회원 초안 응답").toEqual(expected);
        const draftPairs = await table.locator("tbody tr").evaluateAll(rows => rows.map(row =>
          JSON.stringify([row.children[1].textContent, row.children[2].textContent])));
        expect.soft(sorted(draftPairs), "비회원 초안 화면").toEqual(expected);
        await Promise.all([page.waitForURL("**/login?next=/tools/risk-ledger"), button(page, "로그인하고 이어서 저장").click()]);
        await member();
        const site = page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
        await site.or(heading(page, "정하기")).first().waitFor();
        if (await site.isVisible()) await site.selectOption({ label: "QA 합성 조직 · " + workplace });
      } else await button(page, "평가표 만들기").click();
      await heading(page, "정하기").waitFor();
      expect(last("first-time")).toMatchObject({ status: 201, body: { answers: { business: "91002", typeId } } });
      await button(page, "확인하고 받기").click();
      const [download] = await Promise.all([page.waitForEvent("download"), button(page, "초안 엑셀 받기").click()]);
      expect(await download.failure()).toBeNull();
      expect.soft(await workbookPairs(await download.path()), "다운로드한 엑셀").toEqual(expected);
      expect(errors).toEqual([]);
    } finally {
      await page.context().close();
    }
  });
});

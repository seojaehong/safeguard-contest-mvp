import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import legacyRestaurants from "@/lib/risk-v0/first-time/restaurant-industries.json";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { memberBundle } from "./helpers/launch-ux-d-page";
import { walkXlsxEngine, xlsxMime } from "./helpers/walk-xlsx";

import { allowed, audits, businessKey, forType, groups, options, pair, restoreIndex, restored, reviewedBusiness, revisions, revisePair, rowKey, sorted, type Business } from "./helpers/reviewed-source";
import { finalChanges } from "./helpers/use-changes";

type Json = Record<string, unknown>;
type Job = { id: string; label: string; displayLabel?: string; initial: boolean; codes?: string[] };
type ResponseRow = { key: string; job: string; hazard: string; controlMeasure: string; question?: string };
type DisplayRow = { job: string; hazard: string; controlMeasure: string };
const logs = process.env.QA_ACCEPTANCE_LOG_DIR ?? "evaluation/qa11_logs";
const origin = "http://127.0.0.1";
const today = "2026-12-24";
const workbookPairs = (rows: DisplayRow[]) => sorted(rows.map(row => pair(row.hazard, row.controlMeasure)));
const fieldPrompt = "이 일에서 다칠 수 있는 상황을 적어 주세요";
const directNames = ["합성 표찰 정리", "합성 자로 선 긋기", "합성 스티커 분류", "합성 번호표 접기", "합성 빈 상자 세기"];

let engine: ReturnType<typeof walkXlsxEngine>;
beforeAll(() => {
  mkdirSync(logs, { recursive: true });
  engine = walkXlsxEngine();
}, 60_000);

const reference = { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) };
const guest = (action: string, body: Json) => handleGuestFirstTime(
  { method: "POST", action, body, clientKey: randomUUID() }, reference);

function ledger() {
  const owner = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: scope.organizationId, name: "QA 합성 조직", owner_id: owner }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "QA 합성 사업장" }]);
  const service = createLedgerService({ store: db.store, scopeReader: db.reader, files: files.store,
    runJob: engine.worker(files, []), today: () => today, qualityPolicy: "reason", newId: randomUUID });
  const api = (method: string, action: string, body: Json = {}, query = new URLSearchParams()) =>
    handleLedgerApi(service, owner, { method, segments: action.split("/"), body: { ...scope, ...body }, query }, reference);
  async function post(action: string, body: Json, status = 201) {
    const response = await api("POST", action, body);
    expect(response.status, action + " " + JSON.stringify(response.body).slice(0, 600)).toBe(status);
    return response.body;
  }
  const get = (action: string, cycleId: string) =>
    api("GET", action, {}, new URLSearchParams({ ...scope, cycleId }));
  const confirm = (cycleId: string) => post("confirm", { cycleId, measuresCompletedOn: today,
    confirmedByName: "합성 평가자", overrideReason: "자동화 수용 검수에서 합성 평가를 확정한다" }, 200);
  const download = async (cycleId: string) => {
    const result = await post("standard-exports", { cycleId });
    return files.get((result.download as { url: string }).url);
  };
  return { db, owner, scope, files, api, post, get, confirm, download };
}
type Ledger = ReturnType<typeof ledger>;

async function readWorkbook(bytes: Uint8Array) {
  expect(Buffer.from(bytes.subarray(0, 4)).toString("hex")).toBe("504b0304");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet = workbook.getWorksheet("3 위험성평가표");
  if (!sheet) throw Error("XLSX missing 3 위험성평가표");
  let columns: number[] = [];
  const rows: DisplayRow[] = [];
  sheet.eachRow(row => {
    if (!columns.length) {
      const headings = new Map<string, number>();
      row.eachCell((cell, column) => headings.set(cell.text, column));
      const names = ["공정", "위험한 상황과 결과", "감소대책"];
      if (names.slice(0, 2).every(name => headings.has(name))) columns = names.map(name => headings.get(name) ?? 0);
      return;
    }
    if (!/^\d+$/u.test(row.getCell(1).text)) return;
    const [job, hazard, controlMeasure] = columns.map(column => column ? row.getCell(column).text : "");
    rows.push({ job, hazard, controlMeasure });
  });
  expect(columns).toHaveLength(3);
  return { workbook, rows };
}

it("명세 1·10 · 독립 원자료 연결이 85개 사업·1015개 초기 행·95개 복원으로 닫힌다", () => {
  expect(audits).toHaveLength(1015);
  expect(reviewedBusiness).toHaveLength(85);
  expect(new Set(reviewedBusiness.map(businessKey)).size).toBe(85);
  expect([...groups.keys()].filter(key => !reviewedBusiness.some(site => businessKey(site) === key))).toEqual([]);
  expect(restoreIndex.size).toBe(95);
  for (const row of restored) {
    const before = groups.get(businessKey(row))?.find(item => rowKey(item) === rowKey(row));
    expect(before && [before.hazard, before.measure], businessKey(row) + "/" + rowKey(row))
      .toEqual([row.currentHazard, row.currentMeasure]);
  }
  expect(options).toHaveLength(177);
  expect(options.filter(row => !row.kept.length)).toHaveLength(5);
});

const selectedJob = (job: Job) => job.displayLabel ?? job.label;
type Finding = { scenario: string; surface: string; missing: string[]; excess: string[]; duplicate: string[] };
function compareRows(scenario: string, surface: string, rows: DisplayRow[], expected: Iterable<string>, findings: Finding[], permitted = new Set(expected)) {
  const observed = workbookPairs(rows), have = new Set(observed), want = new Set(expected);
  const duplicate = observed.filter((key, i) => i > 0 && key === observed[i - 1]);
  const missing = sorted([...want].filter(key => !have.has(key)));
  const excess = sorted([...have].filter(key => !permitted.has(key)));
  if (missing.length || excess.length || duplicate.length) findings.push({ scenario, surface, missing, excess, duplicate });
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const step = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name, exact: true });
const title = (page: Page, name: string | RegExp) => page.getByRole("heading", { name, exact: true });
const chooseTitle = /^위험 \d+개를 담았어요$/u;
const onlyVisible = (page: Page, text: string | RegExp) => page.getByText(text, { exact: typeof text === "string" }).filter({ visible: true });
let browser: Browser;
let app: Awaited<ReturnType<typeof memberBundle>>;
type Call = { route: string; method: string; status: number; body: Json; response: Json };

async function screen(f: Ledger, mode: "member" | "guest" = "member") {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", acceptDownloads: true });
  page.setDefaultTimeout(8_000);
  const calls: Call[] = [];
  const faults: string[] = [];
  page.on("pageerror", error => faults.push(error.message));
  await page.clock.install({ time: new Date(today + "T03:00:00Z") });
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/":
      case "/tools/risk-ledger":
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/qa.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/qa.js"></script></html>' });
      case "/qa.css": return route.fulfill({ contentType: "text/css", body: app.css });
      case "/brand/Wordmark.svg": return route.fulfill({ contentType: "image/svg+xml", path: "public/brand/Wordmark.svg" });
      case "/qa.js": return route.fulfill({ contentType: "text/javascript", body: app.js });
      case "/fixture-session": return route.fulfill({ json: { access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: f.owner, aud: "authenticated", user_metadata: { full_name: "QA 담당" }, app_metadata: {} } } });
      case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>QA 로그인 경계</h1>" });
      case "/api/operator-session": return route.fulfill({ status: 204 });
    }
    if (url.pathname.startsWith("/mem/")) {
      if (request.method() === "PUT") {
        f.files.put(url.href, request.postDataBuffer()!);
        return route.fulfill({ status: 200 });
      }
      return route.fulfill({ contentType: xlsxMime, body: Buffer.from(f.files.get(url.href)),
        headers: { "Content-Disposition": "attachment; filename=QA-artifact.xlsx" } });
    }
    const parts = /^\/api\/risk-v0\/(ledger|first-time-guest)\/(.+)$/u.exec(url.pathname);
    if (!parts) return route.abort();
    const [, api, action] = parts;
    const method = request.method();
    const body = request.postData() ? request.postDataJSON() as Json : {};
    const result = api === "ledger" ? await f.api(method, action, body, url.searchParams) : await guest(action, body);
    const response = action === "context" && method === "GET" ? { ...result.body, canAnalyzePhotos: true } : result.body;
    calls.push({ route: action, method, status: result.status, body, response });
    return route.fulfill({ status: result.status, json: response });
  });
  const member = () => page.goto(origin + "/#workspace-resume");
  if (mode === "member") await member(); else await page.goto(origin + "/#guest");
  const search = async (name: string) => {
    const box = page.getByRole("searchbox", { name: "업종 검색" });
    if (!(await box.isVisible())) await button(page, /^처음 만들어요/u).click();
    await box.fill(name);
  };
  const choose = async (site: Business, query = site.label) => {
    await search(query);
    const result = page.getByRole("button", { name: new RegExp("^" + site.label + "(?:\\s|$)", "u") });
    if (await result.count() > 1) await result.first().click(); else await result.click();
    if (await title(page, "어떤 곳인가요?").isVisible()) await button(page, site.label).click();
    await title(page, chooseTitle).waitFor();
  };
  const last = (route: string) => calls.filter(call => call.route === route && call.method === "POST").at(-1);
  const select = async (id: string) => {
    await page.reload();
    const cycles = page.getByRole("combobox", { name: "회차", exact: true });
    const disclosure = onlyVisible(page, "저장한 평가표 열기");
    if (!(await cycles.isVisible())) await disclosure.click();
    await cycles.selectOption(id);
    await expect.poll(() => calls.some(call => call.method === "GET" && call.route === "assessments" &&
      (call.response.cycle as { id?: string } | undefined)?.id === id)).toBe(true);
  };
  return { page, member, search, choose, last, select, calls, faults };
}

async function displayedPairs(page: Page) {
  const groups = page.getByRole("button", { name: / · 위험 \d+개/u }).and(page.locator("button[aria-expanded]"));
  await groups.first().waitFor();
  const observed: string[] = [];
  const count = await groups.count();
  for (let i = 0; i < count; i++) {
    const group = groups.nth(i);
    if (await group.getAttribute("aria-expanded") !== "true") await group.click();
    const section = group.locator("../..");
    const more = section.getByRole("button", { name: /^나머지 \d+줄 보기$/u });
    if (await more.isVisible()) await more.click();
    const cards = section.locator("article:visible").filter({ has: page.locator("summary", { hasText: "대책 보기" }) });
    await cards.first().waitFor();
    observed.push(...await cards.evaluateAll(elements => elements.map(card =>
      JSON.stringify([card.querySelector("p")?.textContent, card.querySelector("details p")?.textContent]))));
  }
  return observed;
}

describe("delta_10 · 단일 Chromium 화면과 실제 원장", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    app = await memberBundle();
    browser = await chromium.launch();
  }, 90_000);
  afterAll(async () => { await browser?.close(); });

  it.each([
    ["beauty", "미용실", "member"], ["butcher", "정육점", "guest"], ["solar-ground", "태양광", "member"],
    ["cafe", "카페", "guest"], ["repair", "카센터", "member"], ["building", "건설사", "guest"],
  ] as const)("%s · 고르기 기본, 일 뺄 때와 더할 때, 질문 경로", async (type, query, mode) => {
    const site = forType(type);
    const a = await screen(ledger(), mode);
    const p = a.page;
    try {
      await a.choose(site, query);
      const starting = await displayedPairs(p);
      expect.soft(sorted(starting), "기본 화면 문장").toEqual(sorted(site.initial.map(row => pair(row.hazard, row.measure))));
      expect.soft(await onlyVisible(p, /\d+개 넣음/u).count(), "위험 수 중복").toBe(0);
      const dropped = p.locator("article:visible").first().getByRole("button", { name: "빼기", exact: true });
      await dropped.click();
      await onlyVisible(p, /\d+개 넣음 · 1개 뺌/u).first().waitFor();
      await dropped.click();
      await button(p, "일 더하거나 빼기").click();
      const option = site.additions.find(item => item.kept.length > 0);
      const checkboxes = p.getByRole("group", { name: "하는 일" }).getByRole("checkbox", { checked: true });
      if (await checkboxes.count() > 1) await checkboxes.first().uncheck();
      if (option) await p.getByRole("checkbox", { name: option.label, exact: true }).check();
      await onlyVisible(p, "목록에 없는 일이 있어요").waitFor();
      await button(p, "다음").click();
      await title(p, chooseTitle).waitFor();
      const altered = await displayedPairs(p);
      expect.soft(altered.length).toBeGreaterThan(0);
      expect.soft(altered.filter(value => !allowed(site).has(value)), "변경 뒤 미검수 문장").toEqual([]);
      if (option) expect.soft(option.kept.filter(row => !altered.includes(pair(row.hazard, row.measure))), "더한 일 누락").toEqual([]);
      await p.screenshot({ path: logs + "/screen-" + type + ".png", fullPage: true });
      await button(p, "질문으로 하나씩 확인하기").click();
      const progress = p.getByRole("progressbar", { name: "답한 질문" });
      await progress.waitFor();
      const route = a.last(mode === "guest" ? "preview" : "first-time-preview");
      const rows = route?.response.rows as ResponseRow[];
      expect(rows.length).toBeGreaterThan(0);
      expect.soft(rows.filter(row => !allowed(site).has(pair(row.hazard, row.controlMeasure)))).toEqual([]);
      const answer = button(p, "있어요");
      await answer.click();
      const detail = p.getByText("어느 일에서요?", { exact: true }).filter({ visible: true });
      if (await detail.isVisible()) {
        const sections = p.locator("details:visible").filter({ has: p.locator('input[type="checkbox"]') });
        for (const section of await sections.all()) {
          await section.locator("summary").click();
          const labels = await section.locator("label > span").allTextContents();
          for (const label of labels) expect.soft(rows.some(row => label.startsWith(row.hazard)), label).toBe(true);
        }
        await button(p, "다음 질문").click();
      }
      const pageText = await p.locator("body").innerText();
      expect.soft(pageText).not.toContain(fieldPrompt);
      const approvedHazards = new Set([...site.initial, ...site.additions.flatMap(option => option.kept)].map(row => row.hazard));
      for (const droppedOption of site.additions.flatMap(option => option.dropped)) {
        if (!approvedHazards.has(droppedOption.hazard)) expect.soft(pageText).not.toContain(droppedOption.hazard);
      }
      expect(a.faults).toEqual([]);
    } finally {
      await p.screenshot({ path: logs + "/screen-" + type + "-final.png", fullPage: true });
      await p.context().close();
    }
  });

  it("명세 3·5 · 검수 유형 안내·직접 입력, 건설사 첫 두 결과, 옛 all", async () => {
    const f = ledger(), a = await screen(f), p = a.page;
    try {
      await a.search("건설사");
      const both = p.getByRole("button", { name: /^(?:건축공사|토목·굴착공사)(?:\s|$)/u });
      await both.nth(1).waitFor();
      expect(await both.allTextContents()).toMatchObject([expect.stringMatching(/^건축공사/u), expect.stringMatching(/^토목·굴착공사/u)]);
      expect(await both.evaluateAll(nodes => nodes[0].parentElement === nodes[1].parentElement)).toBe(true);
      await p.reload();
      await a.search("음식및숙박업");
      await button(p, /음식및숙박업/u).click();
      const types = p.getByRole("group", { name: "사업 유형" });
      await types.waitFor();
      expect(await button(p, "여러 가지 해요").count()).toBe(0);
      await onlyVisible(p, "주로 하는 것 하나를 골라 주세요. 다른 일은 다음 화면에서 더할 수 있어요").waitFor();
      expect((await types.getByRole("button").allTextContents()).at(-1)?.trim()).toBe("여기에 없어요");
      await button(p, "여기에 없어요").click();
      await p.getByLabel("일 이름", { exact: true }).waitFor();
      const answers = { business: "91002", typeId: "all", jobs: ["T05534"], presence: {} };
      expect((await guest("draft", { answers })).status).toBe(200);
      expect((await f.api("POST", "first-time-preview", { answers })).status).toBe(200);
    } finally { await p.context().close(); }
  });

  it.each(["member", "guest"] as const)("명세 6 · %s 직접 적은 일 5개와 이행 증거 경계", async mode => {
    const f = ledger(), a = await screen(f, mode), p = a.page;
    try {
      await a.choose(forType("korean"));
      await button(p, "일 더하거나 빼기").click();
      await button(p, "목록에 없는 일이 있어요").click();
      for (const name of directNames) {
        await p.getByLabel("일 이름", { exact: true }).fill(name);
        await button(p, "일 추가").click();
      }
      await button(p, "다음").click();
      await title(p, chooseTitle).waitFor();
      if (mode === "guest") {
        await button(p, "평가표 초안 보기").click();
        const table = p.getByRole("table", { name: "평가표 초안" });
        await table.waitFor();
        for (const name of directNames) {
          const row = table.getByRole("row").filter({ has: p.getByRole("cell", { name, exact: true }) });
          expect(await row.getByRole("cell", { name: fieldPrompt, exact: true }).count()).toBe(1);
        }
        await Promise.all([p.waitForURL("**/login?next=/tools/risk-ledger"), button(p, "로그인하고 이어서 저장").click()]);
        await a.member();
        const site = p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
        await site.or(title(p, "정하기")).first().waitFor();
        if (await site.isVisible()) await site.selectOption({ label: "QA 합성 조직 · QA 합성 사업장" });
      } else await button(p, "평가표 만들기").click();
      await title(p, "정하기").waitFor();
      const id = String(a.last("first-time")?.response.cycleId);
      const initial = f.db.tables.assessments.filter(row => row.cycle_id === id);
      expect(initial.filter(row => directNames.includes(row.process)).map(row => row.process).sort()).toEqual(sorted(directNames));
      const evidenceRow = initial.find(row => !directNames.includes(row.process))!;
      const patch = await f.api("PATCH", "assessments/" + evidenceRow.id, { fields: {
        completedDate: "2026-12-20", verificationDate: "2026-12-21",
      } });
      expect(patch.status).toBe(200);
      expect(patch.body.assessment).toMatchObject({ fields: { completedDate: "2026-12-20", verificationDate: "2026-12-21" } });
      const action = await f.post("actions", { assessmentId: evidenceRow.id, measure: "합성 실행 증빙 대조" });
      const actionId = String((action.action as Json).id);
      await f.post("action-events", { actionId, toStatus: "in_progress" });
      await f.post("action-events", { actionId, toStatus: "evidence_submitted", evidenceRefs: ["QA 이행 사진 참조"] });
      await f.post("action-events", { actionId, toStatus: "effect_verified", checkedBy: "QA 확인자", checkedOn: "2026-12-21" });
      const sourceActions = await f.get("actions", id);
      expect(sourceActions.body.actions).toMatchObject([{ status: "effect_verified", evidence_refs: ["QA 이행 사진 참조"] }]);
      await f.confirm(id);
      const next = await f.post("cycles", { cycleLabel: "QA 다음 평가", assessmentType: "regular", previousCycleId: id });
      const target = String((next.cycle as Json).id);
      const metadata = { assessment_type: "regular", previous_cycle_id: id,
        conducted_from: "2026-12-22", conducted_to: "2026-12-23", person_in_charge: "새 회차 합성 담당" };
      const changed = await f.api("PATCH", "cycles/" + target, { assessmentType: "regular",
        conductedFrom: metadata.conducted_from, conductedTo: metadata.conducted_to, personInCharge: metadata.person_in_charge });
      expect(changed.status).toBe(200);
      expect(changed.body.cycle).toMatchObject(metadata);
      expect(await f.post("carryover", { cycleId: target, fromCycleId: id })).toMatchObject({ fromCycleId: id, carried: initial.length });
      const saved = await f.get("assessments", target);
      expect(saved.body.cycle).toMatchObject(metadata);
      expect((await f.get("actions", target)).body.actions).toEqual([]);
      expect((await f.get("actions", id)).body.actions).toEqual(sourceActions.body.actions);
      const carried = saved.body.assessments as { id: string; fields: Record<string, string> }[];
      const carriedEvidence = carried.find(row => row.fields.hazard === evidenceRow.hazard_text);
      expect(carriedEvidence).toBeDefined();
      expect(carriedEvidence?.fields.completedDate ?? "").toBe("");
      expect(carriedEvidence?.fields.verificationDate ?? "").toBe("");
      expect(carried.filter(row => directNames.includes(row.fields.process)).map(row => row.fields.process).sort()).toEqual(sorted(directNames));
      await a.select(target);
      await title(p, "정하기").waitFor();
      for (const name of directNames) {
        const group = button(p, new RegExp("^" + name + " · 위험 1개", "u"));
        expect.soft(await group.count(), name).toBe(1);
        expect.soft(await group.innerText(), name).toContain("정할 것 1개");
      }
      const copied = await readWorkbook(await f.download(target));
      expect(copied.rows.filter(row => directNames.includes(row.job)).map(row => [row.job, row.hazard]).sort())
        .toEqual(sorted(directNames).map(name => [name, fieldPrompt]));
      await p.screenshot({ path: logs + "/carry-" + mode + ".png", fullPage: true });
    } finally { await p.context().close(); }
  });

  it("명세 4·7 및 확정본 · 새 배정, 사진, 다운로드, 확정 후 편집 잠금", async () => {
    const f = ledger(), a = await screen(f), p = a.page;
    try {
      await a.choose(forType("beauty"));
      await button(p, "평가표 만들기").click();
      await title(p, "정하기").waitFor();
      const id = String(a.last("first-time")?.response.cycleId);
      const batch = p.getByText(/^맡을 사람 .+ · 기한/u).first();
      await batch.waitFor();
      await button(p, "한꺼번에 바꾸기").click();
      const nextOwner = "새 합성 배정자", nextDue = "2027-01-19";
      await p.getByLabel("맡을 사람", { exact: true }).fill(nextOwner);
      await p.getByLabel("기한", { exact: true }).fill(nextDue);
      const save = p.getByRole("button", { name: /^\d+줄 바꾸기$/u }).filter({ visible: true });
      await save.click();
      await expect.poll(() => a.calls.filter(call => call.method === "PATCH" && call.route.startsWith("assessments/")).length).toBeGreaterThan(0);
      const assigned = Number(a.last("first-time")?.response.rowCount);
      expect(assigned).toBeGreaterThan(0);
      await p.getByText(new RegExp("^" + assigned + "줄을 저장했어요\\.", "u")).waitFor({ timeout: 35_000 });
      await expect.poll(async () => batch.innerText(), { timeout: 8_000 }).toMatch(/맡을 사람 새 합성 배정자 · 기한/u);
      await onlyVisible(p, "위험 더하기").click();
      expect(await onlyVisible(p, "참고 위험요인 찾기").count()).toBe(0);
      await onlyVisible(p, "사진으로 위험 더하기").waitFor();
      const form = p.locator("form:visible").filter({ has: button(p, "더하기") });
      const entry = { 일: "합성 정리", 위험: "합성 통로 턱에 발이 걸린다", 대책: "합성 통로 턱을 표시한다" };
      for (const [name, value] of Object.entries(entry)) await form.getByLabel(name, { exact: true }).fill(value);
      await form.getByRole("button", { name: "더하기", exact: true }).click();
      await expect.poll(() => a.last("assessments")?.status).toBe(201);
      const saved = await f.get("assessments", id);
      expect((saved.body.assessments as { fields: Json }[]).find(row => row.fields.hazard === entry.위험)?.fields)
        .toMatchObject({ process: entry.일, controlMeasure: entry.대책, owner: nextOwner, due: nextDue });
      await button(p, "확인하고 받기").click();
      await button(p, "확정하고 엑셀 받기").click();
      const remaining = p.getByLabel(/남은 것을 채우지 못한 이유/u);
      if (await remaining.isVisible()) await remaining.fill("QA 합성 표 확정 시험");
      const finalize = button(p, "이대로 확정하고 받기");
      if (await finalize.isVisible()) {
        const [file] = await Promise.all([p.waitForEvent("download"), finalize.click()]);
        expect(await file.failure()).toBeNull();
        const artifact = await readWorkbook(readFileSync(await file.path()));
        expect(artifact.rows).toContainEqual({ job: entry.일, hazard: entry.위험, controlMeasure: entry.대책 });
      }
      await onlyVisible(p, "평가를 확정했어요.").waitFor();
      const confirmed = await f.get("assessments", id);
      expect(confirmed.body.cycle).toMatchObject({ status: "confirmed" });
      const [download] = await Promise.all([p.waitForEvent("download"), button(p, "엑셀 받기").click()]);
      expect(await download.failure()).toBeNull();
      const artifact = await readWorkbook(readFileSync(await download.path()));
      expect(artifact.rows).toContainEqual({ job: entry.일, hazard: entry.위험, controlMeasure: entry.대책 });
      const cover = artifact.workbook.getWorksheet("0 표지·결재");
      expect(cover).toBeDefined();
      const statuses: string[] = [];
      cover?.eachRow(row => row.eachCell((cell, column) => {
        if (cell.text === "상태") statuses.push(row.getCell(column + 1).text);
      }));
      expect(statuses).toEqual([expect.stringMatching(/^확정 v\d+$/u)]);
      await step(p, "정하기").click();
      const review = p.locator("#risk-step-fix");
      expect(await review.getByText("위험 더하기", { exact: true }).count()).toBe(0);
      const testGroup = review.getByRole("button", { name: /^합성 정리 · 위험/u });
      if (await testGroup.getAttribute("aria-expanded") !== "true") await testGroup.click();
      await review.getByRole("button", { name: /^합성 통로 턱에 발이 걸린다/u }).click();
      expect(await review.getByRole("button", { name: /고치기|한꺼번에 바꾸기|저장/u }).count()).toBe(0);
      expect(await review.locator("input:visible, textarea:visible").count()).toBe(0);
      const writes = await f.api("POST", "assessments", { cycleId: id, fields: { process: "확정 뒤", hazard: "확정 뒤" } });
      expect(writes.status).toBe(409);
      const old = (confirmed.body.assessments as { id: string }[])[0];
      expect((await f.api("PATCH", "assessments/" + old.id, { fields: { hazard: "확정 뒤" } })).status).toBe(409);
      await p.screenshot({ path: logs + "/confirmed-lock.png", fullPage: true });
    } finally {
      writeFileSync(logs + "/assignment-confirm-traffic.json", JSON.stringify(a.calls.map(call =>
        ({ route: call.route, method: call.method, status: call.status,
          ...((call.method === "PATCH" || call.status >= 400) && { body: call.body, response: call.response }) })), null, 2));
      await p.screenshot({ path: logs + "/assignment-confirm-final.png", fullPage: true });
      await p.context().close();
    }
  });

  it("명세 4 · 올린 평가표에서도 참고 검색이 없고 API는 남는다", async () => {
    const f = ledger(), a = await screen(f), p = a.page;
    try {
      const outside = ledger();
      const seed = await outside.post("first-time", { answers: { business: "91002", typeId: "korean", jobs: [], presence: {} } });
      const bytes = await outside.download(String(seed.cycleId));
      await button(p, /^쓰던 서식이 있어요/u).click();
      await p.getByTestId("start-upload").setInputFiles({
        name: "QA-외부.xlsx", mimeType: xlsxMime, buffer: Buffer.from(bytes),
      });
      await title(p, "시트·영역·열 확인").waitFor();
      await button(p, "연결 확인 · 평가표 저장").click();
      await expect.poll(() => a.last("bindings")?.status).toBe(201);
      await title(p, "점검 결과").waitFor();
      await button(p, "고치기로").click();
      await title(p, "고치기").waitFor();
      expect(await onlyVisible(p, "참고 위험요인 찾기").count()).toBe(0);
      const api = await f.api("GET", "hazard-suggestions", {}, new URLSearchParams({ procCd: "T07287" }));
      expect(api.status).toBe(200);
    } finally {
      writeFileSync(logs + "/upload-traffic.json", JSON.stringify(a.calls.map(call =>
        ({ route: call.route, method: call.method, status: call.status, ...(call.status >= 400 && { response: call.response }) })), null, 2));
      await p.screenshot({ path: logs + "/uploaded-review.png", fullPage: true });
      await p.context().close();
    }
  });
});

it("명세 9·10 · 지적한 7개 문구의 복원과 실제 생성 문장의 KRAS 중복을 확인한다", async () => {
  const corrections = [
    ["beauty", "S-77334dd822f888a2:N-63e534bd366eab7f"],
    ["civil", "S-5e42587f772c3b3a:C-STRUCK_FALLING-VEHICLE-GENERAL"],
    ["heat", "S-6f377c60ba19b46b:C-STRUCK_FALLING-VEHICLE-GENERAL"],
    ["electrical", "S-a434bf2ef0829e1e:C-ELECTRIC-ELECTRICAL-MAINTENANCE"],
    ["care", "S-de6dac5d7da2cdb5:C-BIOLOGICAL-NONE-COOKING"],
    ["structure", "S-c6cd6c8842239962:N-0d57523185845eef"],
    ["building", "T01226:C-COLLAPSE-SCAFFOLD-WORK_AT_HEIGHT"],
  ] as const;
  for (const [type, key] of corrections) {
    const entry = restored.filter(row => row.typeId === type && rowKey(row) === key);
    expect.soft(entry, type + " 복원 원문").toHaveLength(1);
    const site = forType(type);
    const response = await guest("preview", { answers: { business: site.industry, typeId: type, jobs: [], presence: {} } });
    const rows = response.body.rows as ResponseRow[];
    for (const row of entry) {
      const expected = revisePair(row, row);
      expect.soft(rows.some(found => found.hazard === expected.hazard && found.controlMeasure === expected.measure), type).toBe(true);
    }
  }
  const rowsForKras: { id: string; hazard: string; measures: string[] }[] = [];
  for (const site of reviewedBusiness) {
    const base = { business: site.industry, typeId: site.typeId, presence: {} };
    const listed = await guest("jobs", base);
    expect(listed.status).toBe(200);
    const jobs = (listed.body.jobs as Job[]).flatMap(job => job.codes ?? [job.id]);
    const response = await guest("draft", { answers: { ...base, jobs } });
    expect(response.status).toBe(200);
    const rows = response.body.rows as ResponseRow[];
    expect.soft(new Set(rows.map(row => row.hazard)).size, site.label + " 중복").toBe(rows.length);
    rows.forEach((row, i) => rowsForKras.push({ id: businessKey(site) + "/" + i, hazard: row.hazard,
      measures: row.controlMeasure.split(/\r?\n/u).filter(Boolean) }));
  }
  const input = logs + "/reviewed-kras-input.json", output = logs + "/reviewed-kras-report.json";
  writeFileSync(input, JSON.stringify(rowsForKras));
  const library = process.env.QA8_KRAS_ROOT ?? "D:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/library";
  execFileSync(process.env.QA8_PYTHON ?? "python", ["-B", "scripts/kras/library_overlap.py",
    "--std", library + "/raw/std_factors.json", "--con", library + "/raw/construction_factors.json", "--laws", library + "/raw/laws.json",
    "--allow", library + "/allow.txt", "--cand", input, "--out", output],
  { timeout: 75_000, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  const report = JSON.parse(readFileSync(output, "utf8")) as { rows: { id: string; verdict: string; sentences: unknown[] }[] };
  expect(sorted(report.rows.map(row => row.id))).toEqual(sorted(rowsForKras.map(row => row.id)));
  expect(report.rows.reduce((sum, row) => sum + row.sentences.length, 0)).toBe(rowsForKras.reduce((sum, row) => sum + 1 + row.measures.length, 0));
  expect(report.rows.filter(row => row.verdict === "FAIL")).toEqual([]);
}, 120_000);

const restaurantCases = legacyRestaurants.flatMap(({ id, jobs }) => {
  const names = Object.keys(jobs);
  return [...names.map(name => [name, [name]] as const), ["all-jobs", names] as const]
    .map(([label, jobIds]) => [id, label, jobIds, new Map(Object.entries(jobs))] as const);
});

describe("명세 1·2 · 옛 음식점 답을 91002의 같은 일 및 검수 원문과 대조", () => {
  it.each(restaurantCases)("%s / %s", async (business, label, jobs, legacyCodes) => {
    const f = ledger();
    const findings: Finding[] = [];
    const statuses: Json[] = [];
    const coverage: Record<string, Record<string, number>> = {};
    const sites = [forType("korean"), forType("chinese")].filter(site => business === "other" || site.typeId === business);
    expect(sites, "옛 식당 답과 짝지을 검수 유형").not.toHaveLength(0);

    const current = sites.map(site => {
      const codes = new Set<string>();
      const expected = new Set<string>();
      for (const job of jobs) {
        const oldCodes = legacyCodes.get(job) ?? [];
        const initial = site.initial.filter(row => oldCodes.includes(row.job));
        const additions = site.additions.filter(option => option.kept.length && oldCodes.some(code => option.codes.includes(code)));
        expect(initial.length + additions.length, `${site.typeId}/${job}의 검수 원문`).toBeGreaterThan(0);
        initial.forEach(row => { codes.add(row.job); expected.add(pair(row.hazard, row.measure)); });
        additions.forEach(option => {
          option.codes.forEach(code => codes.add(code));
          option.kept.forEach(row => expected.add(pair(row.hazard, row.measure)));
        });
      }
      return { typeId: site.typeId, jobs: [...codes], expected };
    });
    // delta_21 68항에서 중식당의 뜨거운 그릇 문장이 한식당과 갈렸다. 어느 가게인지 모르는 옛 답에는 같은 일의 같은 위험이 한 번만, 앞 유형의 문장으로 나온다.
    const other = new Set(current.slice(1).flatMap(({ typeId }) => revisions.filter(row => row.industry === "91002" && row.typeId === typeId
      && current[0].expected.has(pair(row.currentHazard, row.currentMeasure))).map(row => pair(row.hazard, row.measure))));
    // 81항: 72항 뒤로 새로 더한 위험은 유형을 고른 평가표에만 나온다. 그 앞부터 있던 검수 문장은 옛 답도 모두 받는다.
    const added = new Set([...finalChanges(1), ...finalChanges(2)].filter(change => change[1] === "새로 넣음").map(change => pair(change[4], change[6])));
    const once = (pairs: Iterable<string>) => new Set([...pairs].filter(text => !other.has(text) && !added.has(text)));
    expect([...other].every(text => text.includes("짬뽕 그릇")), "문장이 갈린 위험").toBe(true);

    async function capture(name: string, answers: Json, expected: Set<string>) {
      const observed = new Map<string, DisplayRow[]>();
      const [member, preview, draft] = await Promise.all([
        f.api("POST", "first-time-preview", { answers }), guest("preview", { answers }), guest("draft", { answers }),
      ]);
      for (const [surface, reply] of [["회원 미리보기", member], ["비회원 미리보기", preview], ["비회원 초안", draft]] as const) {
        if (reply.status === 200) observed.set(surface, reply.body.rows as ResponseRow[]);
        else statuses.push({ name, surface, expectedStatus: 200, ...reply });
      }
      const saved = await f.api("POST", "first-time", { answers });
      if (saved.status === 201) {
        const id = String(saved.body.cycleId);
        const fetched = await f.get("assessments", id);
        if (fetched.status === 200) {
          observed.set("저장 원장", (fetched.body.assessments as { fields: { process: string; hazard: string; controlMeasure?: string } }[])
            .map(({ fields }) => ({ job: fields.process, hazard: fields.hazard, controlMeasure: fields.controlMeasure ?? "" })));
        } else statuses.push({ name, surface: "저장 원장", expectedStatus: 200, ...fetched });
        observed.set("실제 XLSX", (await readWorkbook(await f.download(id))).rows);
      } else statuses.push({ name, surface: "회원 저장", expectedStatus: 201, ...saved });
      coverage[name] = Object.fromEntries([...observed].map(([surface, rows]) => [surface, rows.length]));
      for (const [surface, rows] of observed) compareRows(name + " vs 검수 원문", surface, rows, expected, findings);
      return observed;
    }

    const typed = [];
    for (const { typeId, jobs: codes, expected } of current) {
      typed.push(await capture("91002/" + typeId, { business: "91002", typeId, jobs: codes, presence: {} }, expected));
    }
    // There is no 91002/other type. Compare it with the union of the two corresponding typed answers.
    const old = await capture(business, { business, jobs, presence: {} }, once(current.flatMap(option => [...option.expected])));
    for (const [surface, rows] of old) {
      const typedRows = typed.map(result => result.get(surface));
      if (typedRows.every(result => result !== undefined)) {
        compareRows(business + " vs 91002", surface, rows, once(workbookPairs(typedRows.flat())), findings);
      }
    }

    const evidence = `${logs}/head-ed121acdf/legacy-${business}-${label}.json`;
    mkdirSync(`${logs}/head-ed121acdf`, { recursive: true });
    writeFileSync(evidence, JSON.stringify({ business, jobs, typed: current.map(({ typeId, jobs }) => ({ typeId, jobs })), coverage, statuses, findings }, null, 2));
    expect(findings.length + statuses.length, evidence).toBe(0);
  }, 60_000);
});

describe("명세 1·2·8·10 · 회원, 비회원, 저장 원장과 실제 XLSX", () => {
  it.each(reviewedBusiness.map(site => [site.label, site] as const))("%s · 처음·한 일씩 제외·한 일씩 추가·혼합", async (_, site) => {
    const f = ledger();
    const base = { business: site.industry, typeId: site.typeId, jobs: [] as string[], presence: {} };
    const [memberChoices, guestChoices] = await Promise.all([
      f.post("first-time-jobs", base, 200), guest("jobs", base),
    ]);
    expect(guestChoices.status).toBe(200);
    const jobs = memberChoices.jobs as Job[];
    expect(guestChoices.body.jobs).toEqual(jobs);
    const initial = jobs.filter(job => job.initial);
    const extra = jobs.filter(job => !job.initial);
    const approvedOptions = site.additions.filter(option => option.kept.length);
    const diagnostics: Json[] = [];
    if (JSON.stringify(sorted(extra.map(selectedJob))) !== JSON.stringify(sorted(approvedOptions.map(option => option.label)))) {
      diagnostics.push({ surface: "더하기 목록", expected: sorted(approvedOptions.map(option => option.label)), actual: sorted(extra.map(selectedJob)) });
    }
    // The route supplies selectable IDs, never expected text. Source audit labels and IDs identify the removed rows.
    const candidates = new Map(extra.map(job => [selectedJob(job), job]));
    const mixed = [
      { name: "앞쪽 초기 일 제외 + 모든 검수 옵션", removed: initial.slice(0, 2), additions: approvedOptions },
      { name: "뒤쪽 초기 일 제외 + 앞쪽 검수 옵션", removed: initial.slice(-2), additions: approvedOptions.slice(0, 2) },
    ];
    const cases = [
      { name: "처음 그대로", removed: [], additions: [] },
      ...initial.map(job => ({ name: "제외 " + selectedJob(job), removed: [job], additions: [] })),
      ...approvedOptions.map(option => ({ name: "추가 " + option.label, removed: [], additions: [option] })),
      ...mixed,
    ];
    const findings: Finding[] = [];
    const permitted = allowed(site);
    for (const scenario of cases) {
      const kept = initial.filter(job => !scenario.removed.includes(job));
      const include = scenario.additions.map(option => candidates.get(option.label)).filter((job): job is Job => job !== undefined);
      const ids = [...new Set([...kept, ...include].flatMap(job => job.codes ?? [job.id]))];
      // [] is the old public answer meaning default. Exercise the no-default UI path with a directly entered job.
      const customOnly = scenario.removed.length > 0 && !ids.length;
      const custom = scenario.removed.length && !approvedOptions.length && scenario.name.includes("+") ? directNames.slice(0, 2)
        : customOnly ? [directNames[0]] : [];
      const inputs = { ...base, jobs: scenario.name === "처음 그대로" ? [] : ids,
        ...(custom.length > 0 && { customJobs: custom }), ...(customOnly && { customOnly: true }) };
      const selected = new Set(kept.flatMap(job => [job.id, ...(job.codes ?? [])]));
      const selectedLabels = new Set(kept.flatMap(job => [job.label, selectedJob(job)]));
      const initialLabels = new Set(initial.flatMap(job => [job.label, selectedJob(job)]));
      const retained = !scenario.removed.length ? site.initial : site.initial.filter(row => {
        const label = site.typeId === "clinic" && row.concept === "F-BIOLOGICAL-NONE-HEALTHCARE" ? "접수·대기 안내"
          : site.typeId === "clinic" && row.concept === "N-9ecf68baa6d2cc2c" ? "진료실 소독"
          : site.typeId === "repair" && row.job === "T06710" ? "고장 진단·부품 교환과 정비" : row.label;
        return initialLabels.has(label) ? selectedLabels.has(label) : row.job !== undefined && selected.has(row.job);
      });
      const expected = [...retained, ...scenario.additions.flatMap(option => option.kept)].map(row => pair(row.hazard, row.measure));
      // Approved shared risks may remain under another selected job. The source audit often lists only one display group.
      const valid = (wanted: string[]) => new Set(scenario.removed.length ? [...wanted, ...permitted] : wanted);
      const [member, preview, draft] = await Promise.all([
        f.api("POST", "first-time-preview", { answers: inputs }),
        guest("preview", { answers: inputs }),
        guest("draft", { answers: inputs }),
      ]);
      for (const [surface, response] of [["회원 미리보기", member], ["비회원 미리보기", preview], ["비회원 초안", draft]] as const) {
        if (response.status !== 200) {
          diagnostics.push({ scenario: scenario.name, surface, status: response.status, body: response.body });
          continue;
        }
        const rows = response.body.rows as ResponseRow[];
        if (surface !== "비회원 초안") {
          const bad = rows.filter(row => !row.question || !permitted.has(pair(row.hazard, row.controlMeasure)) || row.question.includes(fieldPrompt));
          if (bad.length) diagnostics.push({ scenario: scenario.name, surface: surface + " 질문", rows: bad.map(row => [row.job, row.hazard, row.question]) });
        }
        const direct = surface === "비회원 초안" ? rows.filter(row => row.hazard === fieldPrompt && custom.includes(row.job)) : [];
        if (surface === "비회원 초안") {
          expect.soft(sorted(direct.map(row => row.job)), scenario.name + " 비회원 직접 적은 일").toEqual(sorted(custom));
          expect.soft(direct.filter(row => row.controlMeasure).map(row => row.job), scenario.name + " 비회원 빈 대책").toEqual([]);
        }
        compareRows(scenario.name, surface, rows.filter(row => !direct.includes(row)), expected, findings,
          customOnly ? new Set(expected) : valid(expected));
      }
      const saved = await f.api("POST", "first-time", { answers: inputs });
      if (saved.status !== 201) {
        diagnostics.push({ scenario: scenario.name, surface: "회원 저장", status: saved.status, body: saved.body });
        continue;
      }
      const id = String(saved.body.cycleId);
      const fetched = await f.get("assessments", id);
      expect(fetched.status).toBe(200);
      const persisted = (fetched.body.assessments as { fields: { process: string; hazard: string; controlMeasure?: string } }[])
        .map(({ fields }) => ({ job: fields.process, hazard: fields.hazard, controlMeasure: fields.controlMeasure ?? "" }));
      const xlsx = await readWorkbook(await f.download(id));
      for (const [surface, rows] of [["저장 원장", persisted], ["실제 XLSX", xlsx.rows]] as const) {
        const direct = rows.filter(row => row.hazard === fieldPrompt && custom.includes(row.job));
        expect.soft(sorted(direct.map(row => row.job)), scenario.name + " " + surface + " 직접 적은 일").toEqual(sorted(custom));
        expect.soft(direct.filter(row => row.controlMeasure).map(row => row.job), scenario.name + " " + surface + " 빈 대책").toEqual([]);
        compareRows(scenario.name, surface, rows.filter(row => !direct.includes(row)), expected, findings,
          customOnly ? new Set(expected) : valid(expected));
      }
      if (JSON.stringify(sorted(xlsx.rows.map(row => JSON.stringify(row)))) !== JSON.stringify(sorted(persisted.map(row => JSON.stringify(row))))) {
        diagnostics.push({ scenario: scenario.name, surface: "엑셀·원장 일/위험/대책 대조" });
      }
      if (site.label === "카센터" && scenario.name === "처음 그대로") {
        expect.soft(new Set(persisted.filter(row => /부품 교환과 정비/u.test(row.job)).map(row => row.job)))
          .toEqual(new Set(["고장 진단·부품 교환과 정비"]));
      }
      if (site.typeId === "clinic" && scenario.name === "처음 그대로") {
        expect.soft(persisted.find(row => row.hazard.startsWith("접수 직원이 가까이서"))?.job).toBe("접수·대기 안내");
        expect.soft(persisted.find(row => row.hazard.includes("락스에 산성 세제를 섞다가"))?.job).toBe("진료실 소독");
      }
    }
    for (const option of site.additions.filter(row => !row.kept.length)) {
      for (const code of option.codes) {
        const reply = await guest("draft", { answers: { ...base, jobs: [code] } });
        if (reply.status !== 200 || (reply.body.rows as ResponseRow[]).some(row => !permitted.has(pair(row.hazard, row.controlMeasure)))) {
          diagnostics.push({ scenario: "옛 일 번호 " + code, surface: "비회원", reply });
        }
        const member = await f.api("POST", "first-time-preview", { answers: { ...base, jobs: [code] } });
        if (member.status !== 200 || (member.body.rows as ResponseRow[]).some(row => !permitted.has(pair(row.hazard, row.controlMeasure)))) {
          diagnostics.push({ scenario: "옛 일 번호 " + code, surface: "회원", member });
        }
      }
    }
    writeFileSync(logs + "/reviewed-" + site.industry + "-" + site.typeId + ".json",
      JSON.stringify({ business: site.label, cases: cases.length, findings, diagnostics }, null, 2));
    expect(findings.length + diagnostics.length, JSON.stringify([...findings, ...diagnostics].slice(0, 3))).toBe(0);
  }, 90_000);
});

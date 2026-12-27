import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import type { SheetDecision, SheetProposal } from "@/lib/risk-v0/proposal";
import { memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { localEngine, slideTexts } from "./helpers/launch-ux-d2-engine";
import { button, memberBundle } from "./helpers/launch-ux-d-page";
import { walkXlsxEngine, xlsxMime } from "./helpers/walk-xlsx";
import { businessKey, pair, revisePair, reviewedBusiness } from "./helpers/reviewed-source";
import { finalChanges } from "./helpers/use-changes";

type Body = Record<string, unknown>;
type Job = { id: string; label: string; displayLabel?: string; codes?: string[]; initial: boolean };
type Risk = { key: string; job: string; hazard: string; controlMeasure: string };
type Pair = { hazard: string; measure: string };
type Correction = {
  industry: string; typeId: string; label: string; initialJobs: string[]; moreJobs: string[];
  remove: { hazard: string }[]; replace: (Pair & { before: string; jobName: string })[];
  add: (Pair & { jobName: string })[]; addJobs: { name: string; hazards: Pair[] }[];
  renameJobs: { from: string; to: string }[]; mergeJobs: { from: string[]; to: string }[];
};
type Registered = { standard?: boolean; sourceFile: { id: string }; sheetDecisions: SheetDecision[]; proposals: SheetProposal[] };
const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const corrections = read<{ types: Correction[]; construction: { initialJobs: string[]; addJobs: { code?: string }[] } }>("evaluation/audit84/fix.json");
const rewrites = read<(Pair & { industry: string; typeId: string; beforeHazard: string; beforeMeasure: string })[]>("evaluation/text84/rewrite.json");
const restores = read<(Pair & { industry: string; typeId: string; currentHazard: string; currentMeasure: string })[]>("evaluation/text84/restore.json");
const optionAudit = read<{ industry: string; typeId: string; label: string; kept: Pair[]; dropped: { hazard: string }[] }[]>("evaluation/optional85/optional.json");
function rewritten(c: Pick<Correction, "industry" | "typeId">, hazard: string, measure: string): Pair {
  const first = rewrites.find(row => row.industry === c.industry && row.typeId === c.typeId
    && row.beforeHazard === hazard && row.beforeMeasure === measure) ?? { hazard, measure };
  const restored = restores.find(row => row.industry === c.industry && row.typeId === c.typeId
    && row.currentHazard === first.hazard && row.currentMeasure === first.measure) ?? first;
  return revisePair(c, restored);
}
const origin = "http://127.0.0.1";
const date = "2026-12-24";
const assessmentSheet = "3 위험성평가표";
const coverSheet = "0 표지·결재";
const together = /현장을 함께 둘러봤|함께\s*(?:둘러봄|본 기록을 저장)|(?:현장|사업장)\s*순회|site_walkthrough/u;
const fieldPrompt = "어떤 상황인지 현장에서 확인해 적어 주세요";
const logs = process.env.QA_ACCEPTANCE_LOG_DIR ?? "evaluation/qa11_logs";
const reference = supabaseHazardSuggestionReader(snapshotClient().client);
const options = { enabled: true, allIndustries: true, hazards: reference };
const names = ["디자이너 채용·급여·교육", "고객 감사카드 손글씨 쓰기", "견본 색상 이름 정하기", "온라인 자막 오탈자 찾기", "종이 모형 촬영과 색상 기록"];
const guest = (action: string, body: Body) => handleGuestFirstTime({ method: "POST", action, body, clientKey: randomUUID() }, options);
const jobLabel = (job: Job) => job.displayLabel ?? job.label;
const byJob = (jobs: Job[]) => jobs.flatMap(job => job.codes ?? [job.id]);
const sorted = (values: Iterable<string>) => [...values].sort();

async function defaults(selection: Body) {
  const listed = await guest("jobs", selection);
  expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  const jobs = listed.body.jobs as Job[];
  const answers = { ...selection, jobs: byJob(jobs.filter(job => job.initial)), presence: {} };
  const preview = await guest("preview", { answers });
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  return { jobs, answers, rows: preview.body.rows as Risk[] };
}

let population: Promise<(Awaited<ReturnType<typeof defaults>> & { correction: Correction })[]> | undefined;
function populationResults() {
  return population ??= (async () => {
    const results = [];
    for (const correction of corrections.types) {
      results.push({ correction, ...await defaults({ business: correction.industry, typeId: correction.typeId }) });
    }
    return results;
  })();
}

let engine: ReturnType<typeof walkXlsxEngine>;
let meetingEngine: Extract<Awaited<ReturnType<typeof localEngine>>, { worker: unknown }>;
let bundle: Awaited<ReturnType<typeof memberBundle>>;
let browser: Browser;
let page: Page | undefined;
const pageErrors: string[] = [];

function workspace() {
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: scope.organizationId, name: "합성 조직", owner_id: user }],
    [{ id: scope.siteId, name: "합성 사업장", organization_id: scope.organizationId }]);
  const jobs: OfficeJobRequest[] = [];
  const runXlsx = engine.worker(files, jobs);
  const runMeeting = meetingEngine.worker(files);
  const service = createLedgerService({ store: db.store, scopeReader: db.reader, files: files.store,
    newId: randomUUID, today: () => date, qualityPolicy: "reason", async runJob<T>(job: OfficeJobRequest) {
      if (job.op !== "pptx.meeting") return runXlsx<T>(job);
      jobs.push(job);
      return runMeeting<T>(job);
    } });
  const api = (method: string, action: string, body: Body = {}, query = new URLSearchParams()) =>
    handleLedgerApi(service, user, { method, segments: action.split("/"), body, query }, options);
  async function request(action: string, body: Body, status = 201, method = "POST") {
    const response = await api(method, action, { ...scope, ...body });
    expect(response.status, `${method} ${action}: ${JSON.stringify(response.body)}`).toBe(status);
    return response.body;
  }
  async function download(cycleId: string) {
    const body = await request("standard-exports", { cycleId });
    return Buffer.from(files.get((body.download as { url: string }).url));
  }
  async function upload(cycleId: string, bytes: Buffer) {
    const fileName = "왕복.xlsx";
    const { path, upload } = await service.createUpload(user, scope, { cycleId, fileName });
    files.put(upload.url, bytes);
    return service.registerSource(user, scope, { cycleId, path, fileName });
  }
  async function adopt(source: Registered, useCoverType: boolean) {
    const proposal = source.proposals.find(p => p.sheet === assessmentSheet)!;
    expect(proposal.rows.adopted.length).toBeGreaterThan(0);
    return request("bindings", { sourceFileId: source.sourceFile.id,
      ...proposal.binding, columns: proposal.binding.columns.map(({ col, target }) => ({ col, target })),
      sheetDecisions: source.sheetDecisions, useCoverType });
  }
  return { user, scope, service, files, db: db.tables, jobs, api, request, download, upload, adopt };
}

async function open(f: ReturnType<typeof workspace>, mode: "guest" | "member" = "member") {
  const p = page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Seoul",
    acceptDownloads: true, serviceWorkers: "block" });
  p.setDefaultTimeout(8_000);
  p.on("pageerror", error => pageErrors.push(error.message));
  await p.clock.setFixedTime(new Date("2026-12-24T03:00:00Z"));
  const calls: { action: string; method: string; body: Body; status: number; reply: Body }[] = [];
  await p.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/": return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
      case "/app.css": return route.fulfill({ contentType: "text/css", body: bundle.css });
      case "/app.js": return route.fulfill({ contentType: "text/javascript", body: bundle.js });
      case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>Fixture login</h1>" });
      case "/fixture-session": return route.fulfill({ json: { access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: f.user, aud: "authenticated", user_metadata: { full_name: "합성 담당자" }, app_metadata: {} } } });
      case "/api/operator-session": return route.fulfill({ status: 204 });
    }
    if (/^\/(?:fonts\/[\w-]+\.ttf|brand\/[\w-]+\.svg)$/.test(url.pathname)) return route.fulfill({ path: "public" + url.pathname });
    if (url.pathname.startsWith("/mem/")) {
      if (req.method() === "PUT") {
        f.files.put(url.href, req.postDataBuffer()!);
        return route.fulfill({ status: 200 });
      }
      return route.fulfill({ contentType: xlsxMime, headers: { "Content-Disposition": 'attachment; filename="qa.xlsx"' },
        body: Buffer.from(f.files.get(url.href)) });
    }
    const match = /^\/api\/risk-v0\/(ledger|first-time-guest)\/(.+)$/.exec(url.pathname);
    if (!match) return route.abort();
    const [, target, action] = match;
    const method = req.method(), body: Body = req.postData() ? req.postDataJSON() : {};
    const result = target === "ledger" ? await f.api(method, action, body, url.searchParams) : await guest(action, body);
    calls.push({ action, method, body, status: result.status, reply: result.body });
    return route.fulfill({ status: result.status, json: result.body });
  });
  const member = () => p.goto(origin + "/#workspace-resume");
  if (mode === "guest") await p.goto(origin + "/#guest");
  else await member();
  const last = (action: string) => calls.filter(c => c.action === action).at(-1);
  async function search(term: string) {
    const input = p.getByRole("searchbox", { name: "업종 검색" });
    if (!(await input.isVisible())) await button(p, /^처음 만들어요/).click();
    await input.fill(term);
  }
  async function pick(term: string, label: RegExp) {
    await search(term);
    await button(p, label).click();
    await p.getByRole("heading", { name: /^위험 \d+개를 담았어요$/ }).waitFor();
    const preview = last(mode === "guest" ? "preview" : "first-time-preview")!;
    expect(preview.status).toBe(200);
    return preview;
  }
  return { p, calls, last, member, search, pick };
}

async function workbook(bytes: Buffer) {
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}

function sheetsText(book: ExcelJS.Workbook) {
  const values: string[] = [];
  book.eachSheet(sheet => {
    values.push(sheet.name);
    sheet.eachRow(row => row.eachCell(cell => values.push(cell.text)));
  });
  return values.join("\n");
}

function cover(book: ExcelJS.Workbook) {
  const cells = new Map<string, ExcelJS.Cell>();
  book.getWorksheet(coverSheet)!.eachRow(row => cells.set(row.getCell(1).text, row.getCell(2)));
  return (label: string) => {
    const cell = cells.get(label);
    if (!cell) throw new Error(`Missing cover field: ${label}`);
    return cell;
  };
}

async function savedDownload(p: Page, name: string) {
  const [download] = await Promise.all([p.waitForEvent("download"), button(p, name).click()]);
  expect(await download.failure()).toBeNull();
  return readFileSync(await download.path());
}

async function fullyReadable(label: Locator, actions?: Locator) {
  const clipped = () => label.evaluate(node => {
    const style = getComputedStyle(node);
    return (style.overflowX === "hidden" && node.scrollWidth > node.clientWidth + 1)
      || (style.overflowY === "hidden" && node.scrollHeight > node.clientHeight + 1);
  });
  await label.waitFor();
  if (await clipped()) await (actions ?? label).click();
  expect(await clipped(), await label.innerText()).toBe(false);
}

describe("delta_8 · 첫 제안과 검수자료", { timeout: 90_000 }, () => {
  it("W01 84개 유형 최초 제안에서 빈 문장과 대책 0건, 한식당은 기존 6개 일의 38행이고 옛 답은 새로 더한 위험만 빼고 같다", async () => {
    const cases = await populationResults();
    expect(cases).toHaveLength(84);
    const catalog = industryOptions.filter(industry => industry.label !== "건축공사")
      .flatMap(industry => (industry.types ?? []).map(type => `${industry.id}/${type.id}`));
    const reviewed = cases.map(({ correction: c }) => `${c.industry}/${c.typeId}`);
    expect(reviewed.filter(key => !catalog.includes(key))).toEqual([]);
    expect(new Set(reviewed).size).toBe(84);
    for (const { correction, rows } of cases) {
      expect.soft(rows.length, correction.label).toBeGreaterThanOrEqual(8);
      expect.soft(rows.filter(row => !row.hazard.trim() || !row.controlMeasure.trim() || row.hazard.includes(fieldPrompt)), correction.label).toEqual([]);
    }
    const { correction, rows: current } = cases.find(row => row.correction.label === "한식당")!;
    const legacy = await guest("preview", { answers: { business: "korean", jobs: ["storage", "prep", "cooking", "serving", "washing", "waste"] } });
    expect(legacy.status).toBe(200);
    // The review changed these display labels. Compare every sentence within the corresponding job.
    const namesByLegacyJob: Record<string, string> = {
      "재료 받아 보관": "식재료 주문·입고와 보관", "다듬기·썰기": "전처리", "조리": "조리",
      "음식 나르기": "주문·서빙·계산", "설거지·세척": "세척·위생 점검", "쓰레기 버리기": "폐기물 처리",
    };
    const canonical = (rows: Risk[], labels: Record<string, string> = {}) =>
      sorted(rows.map(({ job, hazard, controlMeasure }) => JSON.stringify([labels[job] ?? job, hazard, controlMeasure])));
    expect(sorted(new Set(current.map(row => row.job)))).toEqual(sorted(Object.values(namesByLegacyJob)));
    expect(current).toHaveLength(38);
    const rewrittenLegacy = (legacy.body.rows as Risk[]).map(row => {
      const next = rewritten(correction, row.hazard, row.controlMeasure);
      return { ...row, hazard: next.hazard, controlMeasure: next.measure };
    });
    // 81항: 72항 뒤로 새로 더한 위험은 유형을 고른 평가표에만 나온다.
    const added = [...finalChanges(1), ...finalChanges(2)].filter(change => change[0] === "korean" && change[1] === "새로 넣음").map(change => change[4]);
    expect(added).toHaveLength(1);
    expect(canonical(current.filter(row => !added.includes(row.hazard)))).toEqual(canonical(rewrittenLegacy, namesByLegacyJob));
  });

  it("W09 84개 검수안의 제외·새 문장·대표 일을 공개 선택과 최초 제안에 반영한다", async () => {
    const summary = [];
    for (const { correction: c, jobs, rows, answers } of await populationResults()) {
      const displayed = new Set(jobs.flatMap(job => [job.label, jobLabel(job)]));
      const defaultNames = new Set(jobs.filter(job => job.initial).flatMap(job => [job.label, jobLabel(job)]));
      const optionReview = optionAudit.filter(row => row.industry === c.industry && row.typeId === c.typeId);
      const retired = optionReview.filter(row => !row.kept.length).map(row => row.label);
      if (c.typeId === "repair") retired.push("부품 교환과 정비");
      if (c.typeId === "academy") retired.push("유아 수업·놀이 지도"); // delta_21 68항
      expect.soft(retired.filter(name => displayed.has(name)), c.label + " 검수에서 뺀 일").toEqual([]);
      const expectedOptions = [...c.initialJobs, ...c.moreJobs, ...c.addJobs.map(job => job.name)]
        .filter(name => !retired.includes(name));
      const absent = expectedOptions.filter(name => !displayed.has(name));
      const remaining = rows.filter(row => c.remove.some(removal => removal.hazard === row.hazard)
        || c.replace.some(replacement => replacement.before === row.hazard)).map(row => row.hazard);
      const targetName = (name: string) => c.renameJobs.find(job => job.from === name)?.to
        ?? c.mergeJobs.find(job => job.from.includes(name))?.to ?? name;
      const oldAdded = [...c.replace, ...c.add, ...c.addJobs.flatMap(job => job.hazards.map(h => ({ ...h, jobName: job.name })))]
        .map(h => ({ ...h, ...rewritten(c, h.hazard, h.measure) }));
      const dropped = new Set(optionReview.flatMap(row => row.dropped.map(item => item.hazard)));
      const audit = reviewedBusiness.find(site => businessKey(site) === businessKey(c));
      expect(audit, c.label + " 독립 검수안").toBeDefined();
      const approvedInitial = new Set(audit?.initial.map(row => pair(row.hazard, row.measure)));
      const added = oldAdded.filter(row => !dropped.has(row.hazard) || approvedInitial.has(pair(row.hazard, row.measure)));
      expect.soft(rows.filter(row => dropped.has(row.hazard) && !approvedInitial.has(pair(row.hazard, row.controlMeasure))),
        c.label + " 더하기에서 뺀 원문").toEqual([]);
      const selectable = jobs.filter(job => !job.initial && added.some(h => [job.label, jobLabel(job)].includes(targetName(h.jobName))));
      let allRows = rows;
      if (selectable.length) {
        const result = await guest("preview", { answers: { ...answers, jobs: [...answers.jobs, ...byJob(selectable)] } });
        expect.soft(result.status, c.label).toBe(200);
        allRows = (result.body.rows as Risk[] | undefined) ?? [];
      }
      const missing = added.filter(h => !((defaultNames.has(targetName(h.jobName)) ? rows : allRows)
        .some(row => row.hazard === h.hazard && row.controlMeasure === h.measure))).map(h => h.hazard);
      summary.push({ type: c.label, jobs: jobs.length, risks: rows.length, absent, remaining, missing });
      expect.soft(absent, `${c.label} 대표 일`).toEqual([]);
      expect.soft(remaining, `${c.label} 제외 원문`).toEqual([]);
      expect.soft(missing, `${c.label} 새 문장과 대책`).toEqual([]);
    }
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "walk-review-84.json"), JSON.stringify(summary, null, 2));
  });

  it("W05 비회원 일 한도 40개에 직접 적은 일도 포함된다", async () => {
    const business = "91002";
    const listed = await guest("jobs", { business });
    expect(listed.status).toBe(200);
    const jobs = [...new Set(byJob(listed.body.jobs as Job[]))].slice(0, 40);
    expect(jobs).toHaveLength(40);
    const answers = { business, jobs, customJob: names[0], presence: {} };
    const atLimit = await guest("draft", { answers: { ...answers, jobs: jobs.slice(0, -1) } });
    expect(atLimit.status).toBe(200);
    expect((atLimit.body.rows as Risk[]).filter(row => row.job === names[0])).toHaveLength(1);
    const overLimit = await guest("draft", { answers });
    expect(overLimit.status).toBe(400);
    expect(overLimit.body.code).toBe("TOO_MANY_JOBS");
  });

  it("W10 처음 담긴 모든 위험·대책이 KRAS 대조를 통과하고 전처리 문장을 교체한다", async () => {
    const types = await populationResults();
    const building = industryOptions.find(option => option.label === "건축공사")!;
    const construction = await defaults({ business: building.id, typeId: "building" });
    const sources = [...types.map(({ correction, rows }) => ({ type: correction.label, rows })), { type: "건축공사", rows: construction.rows }];
    const candidate = sources.flatMap(({ type, rows }) => rows.map((row, index) => ({
      id: `${type}/${index + 1}`, hazard: row.hazard, measures: row.controlMeasure.split(/\r?\n/u).filter(line => line.trim()),
    })));
    const prep = types.find(({ correction }) => correction.label === "한식당")!.rows.filter(row => row.job === "전처리");
    expect.soft(prep.some(row => /근골격계 부담 위험/u.test(row.hazard))).toBe(false);
    expect.soft(prep.some(row => /손목|어깨|허리/u.test(row.hazard))).toBe(true);
    const root = process.env.QA8_KRAS_ROOT ?? "D:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/library";
    const input = join(logs, "walk-kras-input.json"), output = join(logs, "walk-kras-report.json");
    mkdirSync(logs, { recursive: true });
    writeFileSync(input, JSON.stringify(candidate));
    const stdout = execFileSync(process.env.QA8_PYTHON ?? "python", ["-B", "scripts/kras/library_overlap.py", "--std", join(root, "raw/std_factors.json"),
      "--con", join(root, "raw/construction_factors.json"), "--laws", join(root, "raw/laws.json"), "--allow", join(root, "allow.txt"),
      "--cand", input, "--out", output], { timeout: 60_000, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    console.info(stdout.trim());
    const report = read<{ rows: { id: string; verdict: string; sentences: unknown[] }[] }>(output).rows;
    expect(sorted(report.map(row => row.id))).toEqual(sorted(candidate.map(row => row.id)));
    expect(report.reduce((total, row) => total + row.sentences.length, 0)).toBe(candidate.reduce((total, row) => total + 1 + row.measures.length, 0));
    expect(report.filter(row => row.verdict === "FAIL")).toEqual([]);
  });
});

const cycleFields = (f: ReturnType<typeof workspace>, id: string) => {
  const value = f.db.cycles.find(c => c.id === id)!;
  return [value.conducted_from || "", value.conducted_to || "", value.person_in_charge || "", value.assessment_type];
};

async function seededWorkbook(f: ReturnType<typeof workspace>) {
  const created = await f.request("first-time", { answers: { business: "91002", typeId: "korean", jobs: [], presence: {} } });
  const cycleId = String(created.cycleId);
  await f.request("cycles/" + cycleId, { assessmentType: "ad_hoc", conductedFrom: "2026-12-19",
    conductedTo: "2026-12-22", personInCharge: "합성 윤담당" }, 200, "PATCH");
  return f.download(cycleId);
}

async function category(p: Page, name: string) {
  return p.getByLabel(`${name} 분류`, { exact: true }).inputValue();
}

async function uploadFromScreen(p: Page, bytes: Buffer) {
  await button(p, /^쓰던 서식이 있어요/).click();
  await p.getByTestId("start-upload").setInputFiles({ name: "QA 위험성평가.xlsx", mimeType: xlsxMime, buffer: bytes });
  await p.getByRole("heading", { name: "시트·영역·열 확인" }).waitFor();
}

const createCycle = async (f: ReturnType<typeof workspace>, assessmentType = "regular", previousCycleId?: string) => {
  const created = await f.request("cycles", { cycleLabel: `QA 새 회차 ${randomUUID()}`, assessmentType, previousCycleId });
  return (created.cycle as { id: string }).id;
};

const constructionSourceNames = () => {
  const codes = new Set(corrections.construction.addJobs.flatMap(job => job.code ? [job.code] : []));
  const source = read<{ id: string; label: string }[]>("lib/risk-v0/first-time/industry-options.json");
  const matches = source.filter(industry => codes.has(industry.id));
  expect(matches).toHaveLength(codes.size);
  return matches.map(industry => industry.label);
};

describe("delta_8 · 브라우저에서 원장과 문서까지", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    engine = walkXlsxEngine();
    console.info(`Local XLSX engine: ${engine.commit}`);
    const local = await localEngine();
    if (!local.worker) throw new Error(local.skip);
    meetingEngine = local;
    bundle = await memberBundle();
    browser = await chromium.launch();
  }, 120_000);
  afterEach(async () => {
    await page?.context().close();
    page = undefined;
    expect(pageErrors.splice(0)).toEqual([]);
  });
  afterAll(async () => { await browser?.close(); meetingEngine?.close(); });

  it.each(["건설사", "건설회사", "건축공사"])("W02 %s에서 건축공사 선택 · 화면, 원장, 실제 엑셀에 원 업종명 없음", async alias => {
    const f = workspace();
    const { p, pick, last } = await open(f);
    const preview = await pick(alias, /^건축공사(?:\s|$)/);
    const answers = preview.body.answers as { business: string };
    expect(answers.business).not.toBe("C00012");
    const risks = preview.reply.rows as Risk[];
    expect(risks.length).toBeGreaterThanOrEqual(8);
    expect(risks.length).toBeLessThanOrEqual(35);
    expect(sorted(new Set(risks.map(row => row.job)))).toEqual(sorted(corrections.construction.initialJobs));
    const forbidden = [...constructionSourceNames(), "조적·미장·견출", "C00012"];
    const verifyName = (surface: string, requireName = true) => {
      if (requireName) expect.soft(surface).toContain("건축공사");
      for (const name of forbidden) expect.soft(surface, `${alias} / ${name}`).not.toContain(name);
    };
    for (const job of new Set(risks.map(row => row.job))) {
      const group = button(p, new RegExp(`^${job} · 위험`));
      if (await group.getAttribute("aria-expanded") === "false") await group.click();
      verifyName(await p.locator("body").innerText(), false);
    }
    await button(p, "평가표 만들기").click();
    await p.getByRole("heading", { name: "정하기" }).waitFor();
    const created = last("first-time")!;
    expect(created.status).toBe(201);
    const cycleId = String(created.reply.cycleId);
    const saved = f.db.assessments.filter(row => row.cycle_id === cycleId);
    expect(saved).toHaveLength(risks.length);
    verifyName(JSON.stringify({ cycle: f.db.cycles.find(c => c.id === cycleId), rows: saved }));
    await button(p, "확인하고 받기").click();
    const bytes = await savedDownload(p, "초안 엑셀 받기");
    verifyName(sheetsText(await workbook(bytes)));
  });

  it("W03·04 받은 표준 엑셀을 화면에서 다시 올리면 표지와 평가표만 채택한 결과가 저장된다", async () => {
    const bytes = await seededWorkbook(workspace());
    const book = await workbook(bytes);
    expect(cover(book)("평가 종류").text).toBe("수시");
    const f = workspace();
    const { p, last } = await open(f);
    await uploadFromScreen(p, bytes);
    const source = last("sources")!;
    expect(source.status).toBe(201);
    expect(source.reply.standard).toBe(true);
    const reference = p.locator("summary").getByText("참고 시트 7개는 평가표가 아니라 뺐어요", { exact: true });
    expect(await p.getByRole("table").filter({ hasText: "제외 사유" }).count()).toBe(0);
    await reference.click();
    for (const sheet of book.worksheets) {
      expect(await category(p, sheet.name)).toBe(sheet.name === assessmentSheet ? "adopted" : "excluded");
      if (sheet.name !== assessmentSheet) expect(await p.getByLabel(`${sheet.name} 제외 사유`, { exact: true }).inputValue()).toBe("표준 서식의 참고 시트");
    }
    expect(await category(p, "2 사전조사")).toBe("excluded");
    const sizes = await p.getByRole("table").filter({ hasText: "제외 사유" }).evaluate(table => ({
      viewport: innerWidth, document: document.documentElement.scrollWidth, right: table.getBoundingClientRect().right,
      reasons: [...table.querySelectorAll("input")].map(input => input.getBoundingClientRect().right),
    }));
    expect(sizes.viewport).toBe(390);
    expect(sizes.document).toBeLessThanOrEqual(390);
    expect(sizes.right).toBeLessThanOrEqual(390);
    expect(Math.max(...sizes.reasons)).toBeLessThanOrEqual(390);
    await button(p, "연결 확인 · 평가표 저장").click();
    await expect.poll(() => last("bindings")?.status).toBe(201);
    expect(f.db.cycles).toHaveLength(1);
    expect(cycleFields(f, f.db.cycles[0].id)).toEqual(["2026-12-19", "2026-12-22", "합성 윤담당", "ad_hoc"]);
    expect(f.db.assessments).toHaveLength(38);
    expect(new Set(f.db.assessments.map(row => row.anchor_sheet))).toEqual(new Set([assessmentSheet]));
  });

  it.each([
    { label: "최초", type: "initial" }, { label: "정기", type: "regular" },
    { label: "수시", type: "ad_hoc" }, { label: "상시", type: "continuous" },
  ])("W03 표지에서 고친 종류 $label, 기간, 담당자를 읽고 기존 입력은 지킨다", async ({ label, type }) => {
    const book = await workbook(await seededWorkbook(workspace()));
    const value = cover(book);
    value("실시 기간").value = "2026-11-07 ~ 2026-11-09";
    value("평가 담당자").value = "수정한 송담당";
    value("평가 종류").value = label;
    const bytes = Buffer.from(await book.xlsx.writeBuffer());
    const f = workspace();
    const restored = await createCycle(f);
    await f.adopt(await f.upload(restored, bytes), true);
    expect(cycleFields(f, restored)).toEqual(["2026-11-07", "2026-11-09", "수정한 송담당", type]);
    const protectedCycle = await createCycle(f, "regular");
    await f.request("cycles/" + protectedCycle, { conductedFrom: "2026-12-01", conductedTo: "2026-12-08",
      personInCharge: "이미 적은 오담당", assessmentType: "regular" }, 200, "PATCH");
    await f.adopt(await f.upload(protectedCycle, bytes), false);
    expect(cycleFields(f, protectedCycle)).toEqual(["2026-12-01", "2026-12-08", "이미 적은 오담당", "regular"]);
  });

  it("W03 빈 초안 회차에서 엑셀을 올리면 기간·담당자는 보존하고 표지 평가 종류를 쓴다", async () => {
    const bytes = await seededWorkbook(workspace());
    const f = workspace();
    const id = await createCycle(f);
    await f.request("cycles/" + id, { conductedFrom: "2026-12-03", conductedTo: "2026-12-04",
      personInCharge: "기존 이담당", assessmentType: "regular" }, 200, "PATCH");
    expect(f.db.assessments.filter(row => row.cycle_id === id)).toHaveLength(0);
    const { p, last } = await open(f);
    await p.getByRole("combobox", { name: "회차", exact: true }).selectOption(id);
    await expect.poll(() => (last("assessments")?.reply.cycle as { id?: string } | undefined)?.id).toBe(id);
    await uploadFromScreen(p, bytes);
    await button(p, "연결 확인 · 평가표 저장").click();
    await expect.poll(() => last("bindings")?.status).toBe(201);
    expect(f.db.cycles.map(cycle => cycle.id)).toEqual([id]);
    expect(cycleFields(f, id)).toEqual(["2026-12-03", "2026-12-04", "기존 이담당", "ad_hoc"]);
    expect(f.db.assessments.filter(row => row.cycle_id === id)).toHaveLength(38);
  });

  it.each([false, true])("W03 날짜 아닌 글은 막지 않고 옛 표지 종류는 그대로 둔다 (옛 표지 %s)", async legacy => {
    const book = await workbook(await seededWorkbook(workspace()));
    const value = cover(book);
    value("실시 기간").value = "날짜는 나중에 정함";
    if (legacy) {
      const row = value("평가 종류").row;
      book.getWorksheet(coverSheet)!.getCell(`A${row}`).value = null;
      value("평가 종류").value = null;
    }
    const f = workspace();
    const id = await createCycle(f);
    await f.adopt(await f.upload(id, Buffer.from(await book.xlsx.writeBuffer())), true);
    expect(cycleFields(f, id)).toEqual(["", "", "합성 윤담당", legacy ? "regular" : "ad_hoc"]);
    expect(f.db.assessments.filter(r => r.cycle_id === id)).toHaveLength(38);
  });

  it("W04 남의 엑셀에서 위험이 있는 다른 시트는 사람이 채택할 수 있다", async () => {
    const book = new ExcelJS.Workbook();
    for (const [name, risk] of [["물류센터 평가표", "상자가 떨어진다"], ["협력사 현장 위험", "운반 수레가 보행자와 부딪힌다"]]) {
      const sheet = book.addWorksheet(name);
      sheet.addRow(["공정", "위험요인", "감소대책", "위험성", "담당자"]);
      sheet.addRow(["운반", risk, "통로를 나누고 과적하지 않는다", "중", "합성 담당자"]);
    }
    const f = workspace();
    const { p, last } = await open(f);
    await uploadFromScreen(p, Buffer.from(await book.xlsx.writeBuffer()));
    expect(last("sources")!.reply.standard).toBeUndefined();
    expect(await category(p, "협력사 현장 위험")).toBe("unknown");
    expect(await p.getByLabel("협력사 현장 위험 제외 사유", { exact: true }).count()).toBe(0);
    await p.getByLabel("협력사 현장 위험 분류", { exact: true }).selectOption("adopted");
    await p.getByLabel("물류센터 평가표 분류", { exact: true }).selectOption("excluded");
    await p.getByLabel("물류센터 평가표 제외 사유", { exact: true }).fill("이번 회차는 협력사 위험을 먼저 검토");
    await button(p, "연결 확인 · 평가표 저장").click();
    await expect.poll(() => last("bindings")?.status).toBe(201);
    expect(f.db.assessments.map(row => row.anchor_sheet)).toEqual(["협력사 현장 위험"]);
    expect(JSON.stringify(f.db.assessments)).toContain("운반 수레가 보행자와 부딪힌다");
  });

  it.each(["guest", "member"] as const)("W05 %s에서 직접 적은 일 5개를 각각 저장하고 다시 열고 이월한다", async mode => {
    const f = workspace();
    const { p, pick, last, member, calls } = await open(f, mode);
    await pick("한식당", /^한식당(?:\s|$)/);
    await button(p, "일 더하거나 빼기").click();
    await button(p, "목록에 없는 일이 있어요").click();
    const input = p.getByLabel("일 이름", { exact: true });
    const add = button(p, "일 추가");
    const addName = async (name: string) => { await input.fill(name); await add.click(); };
    const remove = (name: string) => button(p, name + " 빼기");
    await addName(names[0]);
    await input.fill(names[0]);
    expect(await add.isEnabled()).toBe(false);
    expect(await remove(names[0]).count()).toBe(1);
    for (const name of names.slice(1)) await addName(name);
    for (const name of names) expect(await remove(name).count()).toBe(1);
    expect(await input.count()).toBe(0);
    await remove(names[2]).click();
    expect(await remove(names[2]).count()).toBe(0);
    for (const name of names.filter(name => name !== names[2])) expect(await remove(name).count()).toBe(1);
    await addName(names[2]);
    await button(p, "다음").click();
    const next = p.getByRole("heading", { name: "비슷한 위험이 있나요?" });
    const proposal = p.getByRole("heading", { name: /^위험 \d+개를 담았어요$/ });
    await proposal.waitFor();
    expect(await next.count()).toBe(0);
    expect(await p.getByText("직접 적은 일 5개(현장 확인)", { exact: false }).filter({ visible: true }).count()).toBe(1);
    if (mode === "guest") {
      await button(p, "평가표 초안 보기").click();
      const draft = p.getByRole("table", { name: "평가표 초안" });
      await draft.waitFor();
      for (const name of names) expect(await draft.getByRole("cell", { name, exact: true }).count()).toBe(1);
      await Promise.all([p.waitForURL("**/login?next=/tools/risk-ledger"), button(p, "로그인하고 이어서 저장").click()]);
      const packet = await p.evaluate(() => JSON.parse(sessionStorage.getItem("safeclaw:first-time-carry") ?? "null") as {
        answers: { customJobs: string[] }; requestId: string;
      } | null);
      expect(sorted(packet!.answers.customJobs)).toEqual(sorted(names));
      await member();
      // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
      await button(p, "여기에 저장").waitFor();
      expect(last("first-time")).toBeUndefined();
      await button(p, "여기에 저장").click();
      await expect.poll(() => last("first-time")?.status).toBe(201);
      expect(last("first-time")!.body.requestId).toBe(packet!.requestId);
      expect(await p.evaluate(() => sessionStorage.getItem("safeclaw:first-time-carry"))).toBeNull();
    } else {
      await button(p, "평가표 만들기").click();
    }
    await p.getByRole("heading", { name: "정하기" }).waitFor();
    const saved = last("first-time")!;
    expect(saved.status).toBe(201);
    expect(calls.filter(call => call.action === "first-time")).toHaveLength(1);
    const id = String(saved.reply.cycleId);
    const checkRows = (cycleId: string) => {
      expect(sorted(f.db.assessments.filter(row => row.cycle_id === cycleId && names.includes(row.process)).map(row => row.process))).toEqual(sorted(names));
    };
    const checkExcel = async (cycleId: string) => {
      const table = (await workbook(await f.download(cycleId))).getWorksheet(assessmentSheet)!;
      const occurrences: string[] = [];
      table.eachRow(row => row.eachCell(cell => { if (names.includes(cell.text) && !cell.isMerged) occurrences.push(cell.text); }));
      expect(sorted(occurrences)).toEqual(sorted(names));
    };
    checkRows(id);
    await checkExcel(id);
    await p.reload();
    await p.getByRole("combobox", { name: "회차", exact: true }).selectOption(id);
    const reopened = p.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: /^정하기/ });
    await reopened.click();
    await p.getByRole("heading", { name: "정하기" }).waitFor();
    const distinctGroups = [];
    for (const name of names) {
      if (await button(p, new RegExp(`^${name} · 위험 1개`)).isVisible()) distinctGroups.push(name);
    }
    const grouped = await p.getByRole("button", { name: /^현장에서 적을 위험 \d+개/ }).allTextContents();
    console.info(`${mode}: reopened individual groups=${JSON.stringify(distinctGroups)} combined=${JSON.stringify(grouped)}`);
    expect.soft(sorted(distinctGroups), "이어 열었을 때 직접 입력한 일의 개별 묶음").toEqual(sorted(names));
    expect.soft(grouped).toEqual([]);
    await f.request("confirm", { cycleId: id, measuresCompletedOn: date, confirmedByName: "합성 확인자",
      overrideReason: "현장에서 확인할 것은 다음에 적습니다." }, 200);
    const target = await createCycle(f, "regular", id);
    await f.request("carryover", { cycleId: target, fromCycleId: id });
    checkRows(target);
    await checkExcel(target);
    console.info(`${mode}: five custom jobs verified in source/carryover ledger and XLSX`);
  });

  it("W05 delta_12 §2 · 현재 이어쓰기의 한 일을 원장과 엑셀에 남긴다", async () => {
    const f = workspace();
    const { p, member, last } = await open(f, "guest");
    await p.goto(origin + "/login");
    await p.evaluate(name => sessionStorage.setItem("safeclaw:first-time-carry", JSON.stringify({ v: 3, savedAt: Date.now(), requestId: crypto.randomUUID(),
      answers: { business: "korean", jobs: ["cooking"], customJob: name, rowAnswers: {} } })), names[0]);
    await member();
    // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
    await button(p, "여기에 저장").waitFor();
    expect(last("first-time")).toBeUndefined();
    await button(p, "여기에 저장").click();
    await expect.poll(() => last("first-time")?.status).toBe(201);
    expect(f.db.assessments.filter(row => row.process === names[0])).toHaveLength(1);
    expect(sheetsText(await workbook(await f.download(String(last("first-time")!.reply.cycleId))))).toContain(names[0]);
  });

  it.each([names[0], "관리·교육·점검·작업·업무·직원"])("W06 %s에 벌채·체인톱을 제안하지 않고 비슷한 위험을 건너뛴다", async customJob => {
    const f = workspace();
    const { p, pick, last } = await open(f);
    await pick("한식당", /^한식당(?:\s|$)/);
    await button(p, "일 더하거나 빼기").click();
    await button(p, "목록에 없는 일이 있어요").click();
    await p.getByLabel("일 이름", { exact: true }).fill(customJob);
    await button(p, "일 추가").click();
    await button(p, "다음").click();
    const proposal = p.getByRole("heading", { name: /^위험 \d+개를 담았어요$/ });
    const similar = p.getByRole("heading", { name: "비슷한 위험이 있나요?" });
    await proposal.waitFor();
    expect(await similar.count()).toBe(0);
    expect(await p.locator("body").innerText()).not.toMatch(/벌채|체인톱/u);
    const preview = last("first-time-preview")!;
    expect(preview.body.answers).toMatchObject({ customJob });
    expect(preview.reply).not.toHaveProperty("customJobCandidates");
  });

  it.each(["", "0"])("W07 직원 수 %j는 화면, 기록, 초안·확정 엑셀과 회의 확정본에 참여를 남기지 않는다", async count => {
    const f = workspace();
    const { p, pick, last, calls } = await open(f);
    await pick("한식당", /^한식당(?:\s|$)/);
    await button(p, "평가표 만들기").click();
    await button(p, "확인하고 받기").click();
    const input = p.getByRole("spinbutton", { name: "함께 본 직원 수" });
    await input.waitFor();
    await input.fill("3");
    await p.getByText(/12월 24일\s*·\s*현장을 함께 둘러봤어요/).getByRole("button", { name: "바꾸기" }).waitFor();
    await input.fill(count);
    expect(await input.inputValue()).toBe(count);
    expect(await p.locator("body").innerText()).not.toMatch(together);
    const draft = await workbook(await savedDownload(p, "초안 엑셀 받기"));
    expect(sheetsText(draft)).not.toMatch(together);
    await button(p, "확정하고 엑셀 받기").click();
    await p.getByLabel(/남은 것을 채우지 못한 이유/).fill("참여 기록을 다음 평가에서 작성 예정");
    const final = await workbook(await savedDownload(p, "이대로 확정하고 받기"));
    expect(cover(final)("상태").text).toMatch(/^확정 v\d+$/u);
    expect(sheetsText(final)).not.toMatch(together);
    const id = String(last("first-time")!.reply.cycleId);
    expect(calls.filter(call => call.method === "POST" && call.action === "participation")).toEqual([]);
    expect(f.db.participation).toEqual([]);
    const records = await f.service.listRecords(f.user, f.scope, id);
    expect(records.participation).toEqual([]);
    expect(JSON.stringify(records)).not.toMatch(together);
    const deck = await f.request("meeting-exports", { cycleId: id, kind: "final" });
    expect(deck.artifact).toBeDefined();
    const meeting = f.jobs.find(job => job.op === "pptx.meeting" && job.args?.kind === "final");
    expect(meeting?.args?.snapshot).toBeDefined();
    expect(JSON.stringify(meeting!.args!.snapshot)).not.toMatch(together);
    const bytes = Buffer.from(f.files.get((deck.download as { url: string }).url));
    expect((await slideTexts(bytes)).join("\n")).not.toMatch(together);
  });

  it("W08 모바일에서 위험 요약은 하나의 수만 말하고 긴 일 이름과 문장을 끝까지 읽을 수 있다", async () => {
    const { p, pick } = await open(workspace());
    const offered = await pick("건축공사", /^건축공사(?:\s|$)/);
    const risks = offered.reply.rows as Risk[];
    const summary = p.locator('[aria-live="polite"]').filter({ hasText: /위험 \d+개를 담았어요/ });
    expect(await summary.innerText()).toBe(`위험 ${risks.length}개를 담았어요`);
    const job = risks.reduce((long, row) => row.job.length > long.length ? row.job : long, "");
    const group = button(p, new RegExp(`^${job} · 위험`));
    await fullyReadable(group.locator("strong"), group);
    const longest = risks.reduce((long, row) => row.hazard.length > long.hazard.length ? row : long);
    const hazardGroup = button(p, new RegExp(`^${longest.job} · 위험`));
    if (await hazardGroup.getAttribute("aria-expanded") === "false") await hazardGroup.click();
    const hazard = longest.hazard;
    const sentence = p.getByText(hazard, { exact: true }).filter({ visible: true });
    await fullyReadable(sentence);
    const card = sentence.locator("..");
    const remove = card.getByRole("button", { name: "빼기", exact: true });
    await remove.click();
    expect(await summary.allTextContents()).toEqual([`위험 ${risks.length - 1}개를 담았어요`]);
    expect(await p.getByText(/^뺀 위험 \d+개$/).allTextContents()).toEqual(["뺀 위험 1개"]);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { button, disclosure, memberBundle } from "./helpers/launch-ux-d-page";
import { decide, heading, nav, origin } from "./one-path-fixture";
import { walkXlsxEngine, xlsxMime } from "./helpers/walk-xlsx";
import { businessKey, pair, reviewedBusiness } from "./helpers/reviewed-source";

type Body = Record<string, unknown>;
type Risk = {
  key: string; job: string; hazard: string; controlMeasure: string;
};
type Job = { id: string; label: string; displayLabel?: string; codes?: string[]; initial: boolean };
const logs = process.env.QA_ACCEPTANCE_LOG_DIR ?? "evaluation/qa11_logs";
const today = "2026-12-24";
const owner = "합성 배정담당";
const due = "2027-01-07";
const carryKey = "safeclaw:first-time-carry";
const restaurant = { business: "91002", typeId: "korean", jobs: [], presence: {} };
const noSimilar = /비슷한 위험이 있나요/u;
const fieldPrompt = "이 일에서 다칠 수 있는 상황을 적어 주세요";
const obsoletePrompt = "준비된 질문이 없어요";
const customNames = ["시식 접시 사진 찍기", "대기표 손글씨 쓰기", "메뉴 그림 색칠", "포장 스티커 재고 세기", "메뉴 글자 크기 확인"];
const tableName = "3 위험성평가표";
const sort = (values: Iterable<string>) => [...values].sort();
const options = { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) };
const guest = (action: string, body: Body, extras = options) =>
  handleGuestFirstTime({ method: "POST", action, body, clientKey: randomUUID() }, extras);
const proposalTitle = (p: Page) => p.getByRole("heading", { name: /^위험 \d+개를 담았어요$/ });

let engine: ReturnType<typeof walkXlsxEngine>;
let browser: Browser;
let bundle: Awaited<ReturnType<typeof memberBundle>>;
let page: Page | undefined;
const errors: string[] = [];

function ledger(extras = options) {
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: scope.organizationId, name: "합성 회사", owner_id: user }], [
    { id: scope.siteId, organization_id: scope.organizationId, name: "첫 사업장" },
    { id: randomUUID(), organization_id: scope.organizationId, name: "둘째 사업장" },
  ]);
  const service = createLedgerService({ store: db.store, scopeReader: db.reader, files: files.store,
    runJob: engine.worker(files, []), newId: randomUUID, today: () => today, qualityPolicy: "reason" });
  const api = (method: string, action: string, body: Body = {}, query = new URLSearchParams()) =>
    handleLedgerApi(service, user, { method, segments: action.split("/"), body: { ...scope, ...body }, query }, extras);
  async function write(action: string, body: Body, status = 201) {
    const result = await api("POST", action, body);
    expect(result.status, JSON.stringify(result.body)).toBe(status);
    return result.body;
  }
  const confirm = (cycleId: string) => write("confirm", { cycleId, measuresCompletedOn: today, confirmedByName: owner,
    overrideReason: "합성 시험에서 미결 항목을 사유와 함께 확정" }, 200);
  const rows = (cycleId: string) => db.tables.assessments.filter(row => row.cycle_id === cycleId);
  async function assessments(cycleId: string) {
    const result = await api("GET", "assessments", {}, new URLSearchParams({ ...scope, cycleId }));
    expect(result.status).toBe(200);
    return result.body.assessments as { id: string; firstTime: boolean; fields: Record<string, string>;
      recommended: { riskLevel: string } | null }[];
  }
  const download = async (cycleId: string) => {
    const result = await write("standard-exports", { cycleId });
    return Buffer.from(files.get((result.download as { url: string }).url));
  };
  return { user, api, write, files, rows, assessments, confirm, download, extras };
}

async function open(f: ReturnType<typeof ledger>, mode: "member" | "guest" = "member", hostileCandidate = false) {
  const p = page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", acceptDownloads: true });
  await p.clock.setFixedTime(new Date(today + "T03:00:00Z"));
  p.setDefaultTimeout(7_000);
  p.on("pageerror", error => errors.push(error.message));
  const traffic: { action: string; method: string; status: number; body: Body; reply: Body }[] = [];
  let rejectAdd = false;
  await p.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/" || url.pathname === "/tools/risk-ledger") return route.fulfill({ contentType: "text/html", body:
      '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true};if(!location.hash)history.replaceState(null,"",location.pathname+"#workspace-resume")</script><script src="/app.js"></script></html>' });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: bundle.css });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: bundle.js });
    if (url.pathname === "/login") return route.fulfill({ contentType: "text/html", body: "<h1>Fixture login</h1>" });
    if (url.pathname === "/fixture-session") return route.fulfill({ json: { access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: f.user, aud: "authenticated", user_metadata: { full_name: owner }, app_metadata: {} } } });
    if (url.pathname === "/api/operator-session") return route.fulfill({ status: 204 });
    if (url.pathname.startsWith("/mem/")) {
      if (request.method() === "PUT") {
        f.files.put(url.href, request.postDataBuffer()!);
        return route.fulfill({ status: 200 });
      }
      return route.fulfill({ contentType: xlsxMime, body: Buffer.from(f.files.get(url.href)),
        headers: { "Content-Disposition": 'attachment; filename="qa.xlsx"' } });
    }
    const match = /^\/api\/risk-v0\/(ledger|first-time-guest)\/(.+)$/.exec(url.pathname);
    if (!match) return route.abort();
    const [, target, action] = match;
    const method = request.method(), body: Body = request.postData() ? request.postDataJSON() : {};
    const result = rejectAdd && action === "assessments" && method === "POST"
      ? { status: 503, body: { message: "시험용 저장 장애. 다시 시도해 주세요." } }
      : target === "ledger" ? await f.api(method, action, body, url.searchParams) : await guest(action, body, f.extras);
    const reply = result.body as Body;
    traffic.push({ action, method, status: result.status, body, reply });
    const json = hostileCandidate && action.endsWith("preview") ? { ...reply,
      customJobCandidates: [{ concept: "FAKE-CANDIDATE", hazard: "엉뚱한 업종의 시험 위험" }] } : reply;
    return route.fulfill({ status: result.status, json });
  });
  const member = () => p.goto(origin + "/#workspace-resume");
  if (mode === "guest") await p.goto(origin + "/#guest"); else await member();
  const last = (action: string, method = "POST") => traffic.filter(call => call.action === action && call.method === method).at(-1);
  async function search(query: string) {
    const input = p.getByRole("searchbox", { name: "업종 검색" });
    if (!(await input.isVisible())) await button(p, /^처음 만들어요/).click();
    await input.fill(query);
  }
  async function pick(label = "한식당") {
    await search(label);
    await button(p, new RegExp("^" + label + "(?:\\s|$)")).click();
    await proposalTitle(p).waitFor();
  }
  async function addJobs(names: string[], customOnly = false) {
    await button(p, "일 더하거나 빼기").click();
    if (customOnly) {
      const selected = p.getByRole("group", { name: "하는 일" }).getByRole("checkbox", { checked: true });
      expect(await selected.count()).toBeGreaterThan(0);
      while (await selected.count()) await selected.first().uncheck();
    }
    await button(p, "목록에 없는 일이 있어요").click();
    for (const name of names) {
      await p.getByLabel("일 이름", { exact: true }).fill(name);
      await button(p, "일 추가").click();
    }
    await button(p, "다음").click();
    await proposalTitle(p).waitFor();
  }
  async function make() {
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(last("first-time")?.status).toBe(201);
    return String(last("first-time")?.reply.cycleId);
  }
  async function selectCycle(id: string) {
    await p.reload();
    const select = p.getByRole("combobox", { name: "회차", exact: true });
    if (!(await select.isVisible())) await disclosure(p, /^저장한 평가표 열기$/).click();
    await select.selectOption(id);
    await expect.poll(() => (last("assessments", "GET")?.reply.cycle as { id: string } | undefined)?.id).toBe(id);
    await expect.poll(() => nav(p).locator('[aria-current="step"]').count()).toBe(1);
  }
  async function reopen(id: string) {
    await selectCycle(id);
    await nav(p).getByRole("button", { name: "정하기", exact: true }).click();
    await decide(p);
  }
  async function resume() {
    await member();
    await p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).selectOption({ label: "합성 회사 · 첫 사업장" });
  }
  return { p, traffic, last, search, pick, addJobs, make, member, resume, reopen, selectCycle, failAdd: (fail: boolean) => { rejectAdd = fail; } };
}

async function xlsx(bytes: Buffer) {
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([80, 75, 3, 4]));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}

function exportedRows(book: ExcelJS.Workbook) {
  const table = book.getWorksheet(tableName);
  expect(table).toBeDefined();
  const result: string[][] = [];
  table!.eachRow(row => {
    const cells: string[] = [];
    row.eachCell(cell => cells.push(cell.text));
    result.push(cells);
  });
  return result;
}

const riskGroup = (p: Page, name: string) => button(p, new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " · 위험 "));

describe("delta_9 · 화면에서 원장과 엑셀까지", { timeout: 45_000 }, () => {
  beforeAll(async () => {
    engine = walkXlsxEngine();
    console.info("XLSX engine", engine.commit);
    bundle = await memberBundle();
    browser = await chromium.launch();
  }, 90_000);
  afterEach(async () => {
    await page?.context().close();
    page = undefined;
    expect(errors.splice(0)).toEqual([]);
  });
  afterAll(async () => { await browser?.close(); });

  it.each([["member", false], ["guest", false], ["member", true], ["guest", true]] as const)(
    "D01 %s 직접 입력만 %s · 제안으로 직행하고 옛 후보 응답도 화면에 표시하지 않는다", async (mode, customOnly) => {
    const probes: string[] = [];
    const f = ledger({ ...options, hazards: { ...options.hazards, firstTimeKeywordCandidates: async query => {
      probes.push(query);
      return [{ concept: "FAKE-CANDIDATE", hazard: "엉뚱한 업종의 시험 위험" }];
    } } });
    const a = await open(f, mode, true);
    await a.pick();
    await a.p.evaluate(() => {
      const shown: string[] = [];
      Object.assign(window, { qaShown: shown });
      new MutationObserver(() => {
        if (document.body.innerText.includes("비슷한 위험이 있나요")) shown.push(document.body.innerText);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    probes.length = 0;
    await a.addJobs(["전동 지게차로 상자 옮기기"], customOnly);
    const preview = a.last(mode === "guest" ? "preview" : "first-time-preview");
    expect(preview?.status).toBe(200);
    expect(preview?.reply).not.toHaveProperty("customJobCandidates");
    expect(probes).toEqual([]);
    expect(await a.p.getByText(noSimilar).count()).toBe(0);
    expect(await a.p.getByText("엉뚱한 업종의 시험 위험").count()).toBe(0);
    expect(await a.p.evaluate(() => (window as Window & { qaShown?: string[] }).qaShown)).toEqual([]);
    if (customOnly) expect(preview?.body.answers).toMatchObject({ jobs: [], customOnly: true });
    if (mode === "guest") {
      await button(a.p, "평가표 초안 보기").click();
      await a.p.getByRole("table", { name: "평가표 초안" }).waitFor();
      expect(a.last("draft")?.reply).not.toHaveProperty("customJobCandidates");
    } else await a.make();
    expect(probes).toEqual([]);
    expect(await a.p.getByText(noSimilar).count()).toBe(0);
  });

  it("D01 delta_12 §2 · 옛 후보 이어쓰기는 폐기하고 이미 만든 평가표 문장은 그대로 연다", async () => {
    const f = ledger();
    const historic = "옛 평가표에 기록한 위험 문장. 마침표도 보존한다.";
    const old = await f.write("first-time", { answers: restaurant });
    const oldId = String(old.cycleId);
    await f.write("assessments", { cycleId: oldId, fields: { process: "옛 일", hazard: historic, controlMeasure: "접근을 막는다" } });
    const a = await open(f, "guest");
    await a.p.goto(origin + "/login");
    await a.p.evaluate(({ key, answers }) => sessionStorage.setItem(key, JSON.stringify({ v: 1, savedAt: Date.now(), answers })),
      { key: carryKey, answers: { ...restaurant, customJob: "옛 이어쓰기 일", customConcept: "F-LEGACY-CANDIDATE", jobs: ["cooking"], business: "korean", typeId: undefined } });
    await a.member();
    await a.p.getByText("사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.", { exact: true }).waitFor();
    expect(await a.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).count()).toBe(0);
    expect(a.last("first-time-preview")).toBeUndefined();
    expect(a.last("first-time")).toBeUndefined();
    expect(await a.p.evaluate(key => sessionStorage.getItem(key), carryKey)).toBeNull();
    expect(await a.p.getByText(noSimilar).count()).toBe(0);
    await a.reopen(oldId);
    await riskGroup(a.p, "옛 일").click();
    await button(a.p, new RegExp("^" + historic.replaceAll(".", "\\."))).waitFor();
    expect(exportedRows(await xlsx(await f.download(oldId))).filter(row => row.includes(historic))).toHaveLength(1);
  });

  it.each(["건설사", "건설회사"])("D02 %s의 첫 두 결과는 같은 목록과 모양으로 나온다", async query => {
    const { p, search } = await open(ledger());
    await search(query);
    const first = button(p, /^건축공사(?:\s|$)/), second = button(p, /^토목·굴착공사(?:\s|$)/);
    await first.waitFor();
    await second.waitFor();
    const a = await first.elementHandle(), b = await second.elementHandle();
    expect(await first.evaluate((element, other) => {
      const x = getComputedStyle(element), y = getComputedStyle(other);
      return { sameParent: element.parentElement === other.parentElement,
        firstTwo: Array.from(element.parentElement!.querySelectorAll("button")).slice(0, 2).every((node, i) => node === [element, other][i]),
        sameStyle: ["display", "fontSize", "fontWeight", "padding", "borderRadius", "backgroundColor"]
          .every(key => x[key as "display"] === y[key as "display"]) };
    }, b!)).toEqual({ sameParent: true, firstTwo: true, sameStyle: true });
    expect(await a?.getAttribute("aria-pressed")).toBe(await b?.getAttribute("aria-pressed"));
  });

  it.each(["member", "guest"] as const)("D03 %s에서 일 5개가 정하기·엑셀·다시 열기·이월에서 개별 묶음으로 남는다", async mode => {
    const f = ledger();
    const a = await open(f, mode);
    await a.pick();
    await a.addJobs(customNames);
    let id: string;
    if (mode === "guest") {
      await button(a.p, "평가표 초안 보기").click();
      const table = a.p.getByRole("table", { name: "평가표 초안" });
      await table.waitFor();
      for (const name of customNames) {
        const row = table.getByRole("row").filter({ has: a.p.getByRole("cell", { name, exact: true }) });
        expect.soft(await row.getByRole("cell", { name: fieldPrompt, exact: true }).count(), name).toBe(1);
      }
      await Promise.all([a.p.waitForURL("**/login?next=/tools/risk-ledger"), button(a.p, "로그인하고 이어서 저장").click()]);
      await a.resume();
      await decide(a.p);
      expect(a.last("first-time")?.status).toBe(201);
      id = String(a.last("first-time")?.reply.cycleId);
    } else id = await a.make();
    async function verify(cycleId: string, stage: string) {
      const rows = f.rows(cycleId).filter(row => customNames.includes(row.process));
      expect.soft(sort(rows.map(row => row.process)), stage).toEqual(sort(customNames));
      const exported = exportedRows(await xlsx(await f.download(cycleId)));
      for (const name of customNames) {
        const group = riskGroup(a.p, name);
        const count = await group.count();
        expect.soft(count, stage + " / " + name).toBe(1);
        if (count === 1) {
          expect.soft(await group.innerText()).toMatch(/위험 1개/u);
          if (await group.getAttribute("aria-expanded") === "false") await group.click();
          const card = group.locator("../..").getByRole("button", { name: new RegExp(fieldPrompt) });
          expect.soft(await card.count(), name).toBe(1);
          expect.soft(await card.filter({ hasText: "정할 것" }).count(), name).toBe(1);
        }
        expect.soft(exported.filter(row => row.includes(name) && row.some(cell => cell.includes(fieldPrompt))), stage + " / " + name).toHaveLength(1);
      }
      expect.soft(exported.flat().join("\n"), stage).not.toContain(obsoletePrompt);
      expect.soft(await a.p.locator("body").innerText(), stage).not.toContain(obsoletePrompt);
      const blocked = await f.api("POST", "confirm", { cycleId, measuresCompletedOn: today, confirmedByName: owner });
      expect.soft(blocked.status, stage + " / 빈 위험의 확정 차단").toBe(422);
    }
    await verify(id, "처음 정하기");
    await a.reopen(id);
    await verify(id, "다시 열기");
    await f.confirm(id);
    const next = await f.write("cycles", { cycleLabel: "QA 다음 회차", assessmentType: "regular", previousCycleId: id });
    const nextId = (next.cycle as { id: string }).id;
    await f.write("carryover", { cycleId: nextId, fromCycleId: id });
    const carried = (await f.assessments(nextId)).filter(row => customNames.includes(row.fields.process));
    expect.soft(sort(carried.map(row => row.fields.process))).toEqual(sort(customNames));
    expect.soft(carried.map(row => row.fields.hazard)).toEqual(customNames.map(() => fieldPrompt));
    await a.selectCycle(nextId);
    const nextStep = nav(a.p).getByRole("button", { name: "정하기", exact: true });
    const steps = (await nav(a.p).getByRole("button").allTextContents()).map(label => label.trim());
    console.info(mode + " carried rows: " + carried.length + ", first-time rows: " + carried.filter(row => row.firstTime).length
      + ", visible stages: " + JSON.stringify(steps));
    expect.soft(await nextStep.count(), "이월 회차에도 정하기 단계가 있어야 한다").toBe(1);
    if (await nextStep.count() === 1) await nextStep.click();
    await verify(nextId, "이월");
  });

  it("D04 있는 일과 새 일에 위험을 더하면 배정·원장·엑셀·다시 열기에 남고 확정 뒤 막힌다", async () => {
    const f = ledger();
    const a = await open(f);
    await a.pick();
    const id = await a.make();
    const existing = (await f.assessments(id)).map(row => row.fields).find(row => row.process && row.controlMeasure);
    expect(existing).toBeDefined();
    const add = disclosure(a.p, /^위험 더하기$/);
    await add.click();
    const form = a.p.locator("form:visible").filter({ has: button(a.p, "더하기") });
    expect(await form.locator("input:visible, textarea:visible, select:visible").count()).toBe(3);
    for (const label of ["일", "위험", "대책"]) expect(await form.getByLabel(label, { exact: true }).count()).toBe(1);
    expect(await form.getByRole("button").allTextContents()).toEqual(["더하기", "지우기"]);
    const draft = { 일: "점검", 위험: "부딪힐 위험", 대책: "통로를 비운다" };
    for (const [label, value] of Object.entries(draft)) await form.getByLabel(label, { exact: true }).fill(value);
    await form.getByRole("button", { name: "지우기", exact: true }).click();
    for (const label of Object.keys(draft)) expect(await form.getByLabel(label, { exact: true }).inputValue()).toBe("");
    const reference = disclosure(a.p, /^참고 위험요인 찾기$/);
    expect(await a.p.getByRole("radiogroup", { name: "찾는 방법" }).count()).toBe(0);
    expect(await reference.count()).toBe(0);
    const entry = form.getByLabel("일", { exact: true });
    const list = await entry.getAttribute("list");
    expect(await a.p.locator("datalist").evaluateAll((nodes, id) =>
      nodes.find(node => node.id === id)?.querySelectorAll("option").length, list)).toBeGreaterThan(0);
    const records = [
      { work: existing!.process, hazard: "모서리 덮개를 열다 손가락이 끼일 위험", measure: "덮개를 열기 전에 지지대를 세운다" },
      { work: "보온함 온도계 검교정", hazard: "온도계를 꺼내다 뜨거운 덮개에 손이 닿을 위험", measure: "덮개가 식은 뒤 장갑을 끼고 온도계를 꺼낸다" },
    ];
    const before = f.rows(id).length;
    for (const [index, record] of records.entries()) {
      await entry.fill(record.work);
      await form.getByLabel("위험", { exact: true }).fill(record.hazard);
      await form.getByLabel("대책", { exact: true }).fill(record.measure);
      await form.getByRole("button", { name: "더하기", exact: true }).click();
      await expect.poll(() => a.traffic.filter(call => call.action === "assessments" && call.method === "POST").length).toBe(index + 1);
      expect(a.last("assessments")).toMatchObject({ status: 201, body: { cycleId: id,
        fields: { process: record.work, hazard: record.hazard, controlMeasure: record.measure } } });
      await expect.poll(() => entry.inputValue()).toBe("");
      const saved = (await f.assessments(id)).map(row => row.fields).filter(row => row.hazard === record.hazard);
      expect.soft(saved).toMatchObject([{ process: record.work, controlMeasure: record.measure, owner: existing!.owner, due: existing!.due }]);
      expect.soft(saved[0]?.owner?.trim()).toBeTruthy();
      expect.soft(saved[0]?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(f.rows(id)).toHaveLength(before + 2);
    const showAdded = async () => {
      for (const record of records) {
        const group = riskGroup(a.p, record.work);
        if (await group.getAttribute("aria-expanded") === "false") await group.click();
        await group.locator("../..").getByRole("button", { name: new RegExp("^" + record.hazard) }).waitFor();
      }
    };
    await showAdded();
    await button(a.p, "확인하고 받기").click();
    const [file] = await Promise.all([a.p.waitForEvent("download"), button(a.p, "초안 엑셀 받기").click()]);
    expect(await file.failure()).toBeNull();
    const exported = exportedRows(await xlsx(readFileSync(await file.path())));
    for (const record of records) expect.soft(exported.filter(row =>
      [record.work, record.hazard, record.measure, existing!.owner, existing!.due].every(cell => row.includes(cell ?? "")))).toHaveLength(1);
    await a.reopen(id);
    await showAdded();
    await f.confirm(id);
    await a.reopen(id);
    expect(await add.count()).toBe(0);
    const locked = await f.api("POST", "assessments", { cycleId: id, fields: { process: "확정 뒤", hazard: "새 위험" } });
    expect(locked.status).toBe(409);
    expect(f.rows(id)).toHaveLength(before + 2);
  });

  it("D04 저장 실패는 일·위험·대책을 보존하고 저장 완료로 표시하지 않는다", async () => {
    const f = ledger(), a = await open(f);
    await a.pick();
    const id = await a.make();
    await disclosure(a.p, /^위험 더하기$/).click();
    const form = a.p.locator("form:visible").filter({ has: button(a.p, "더하기") });
    const values = { 일: "물품 검수 재점검", 위험: "상자 철심에 손을 긁힐 위험", 대책: "철심을 먼저 빼고 장갑을 끼고 연다" };
    for (const [label, value] of Object.entries(values)) await form.getByLabel(label, { exact: true }).fill(value);
    const submit = form.getByRole("button", { name: "더하기", exact: true });
    const before = f.rows(id).length;
    a.failAdd(true);
    await submit.click();
    await expect.poll(() => a.last("assessments")?.status).toBe(503);
    await a.p.getByText("시험용 저장 장애. 다시 시도해 주세요.", { exact: true }).waitFor();
    for (const [label, value] of Object.entries(values)) expect(await form.getByLabel(label, { exact: true }).inputValue()).toBe(value);
    expect(await a.p.getByText(/저장(?:됐|되었|했|했습니다)|추가(?:했|됐|했습니다)/u).filter({ visible: true }).count()).toBe(0);
    expect(f.rows(id)).toHaveLength(before);
    a.failAdd(false);
    await submit.click();
    await expect.poll(() => a.last("assessments")?.status).toBe(201);
    expect(f.rows(id).filter(row => row.hazard_text === values.위험)).toHaveLength(1);
    await expect.poll(() => form.getByLabel("위험", { exact: true }).inputValue()).toBe("");
  });

  it("D05 만든 뒤 고르기는 끝난 단계이고 별도 처음 화면 길은 작동한다", async () => {
    const a = await open(ledger());
    await a.pick();
    await a.make();
    const step = nav(a.p).getByRole("button", { name: "고르기", exact: true });
    expect(await step.isDisabled()).toBe(true);
    expect(await step.getAttribute("aria-description")).toBe("끝난 단계");
    await step.evaluate(node => (node as HTMLButtonElement).click());
    expect(await heading(a.p, "정하기").isVisible()).toBe(true);
    expect(await a.p.getByRole("searchbox", { name: "업종 검색" }).count()).toBe(0);
    await a.p.getByRole("navigation", { name: "푸터 메뉴" })
      .getByRole("link", { name: "위험성평가표", exact: true }).click();
    await button(a.p, /^처음 만들어요/).waitFor();
  });

  it("D06 고르기에서 총수는 제목 하나이고 뺀 수는 뺐을 때만 나온다", async () => {
    const a = await open(ledger());
    await a.pick();
    const rows = a.last("first-time-preview")!.reply.rows as Risk[];
    const n = rows.length;
    const summary = async (total: number, removed: number) => {
      expect(await heading(a.p, `위험 ${total}개를 담았어요`).isVisible()).toBe(true);
      expect(await a.p.getByText(/^위험 \d+개를 담았어요$/, { exact: true }).count()).toBe(1);
      const excluded = a.p.getByText(/^뺀 위험 \d+개$/);
      expect(await excluded.allTextContents()).toEqual(removed ? [`뺀 위험 ${removed}개`] : []);
    };
    await summary(n, 0);
    await riskGroup(a.p, rows[0].job).click();
    const drop = button(a.p, "빼기").first();
    await drop.click();
    await summary(n - 1, 1);
    await drop.click();
    await summary(n, 0);
  });

  it("D07 겹친 위험은 남은 일에 표시하고 고르기에서 일을 껐다 다시 켠다", async () => {
    const a = await open(ledger());
    await a.p.setViewportSize({ width: 1280, height: 900 });
    await a.pick("납품 도매상");
    await button(a.p, "모두 펼치기").click();
    const snapshot = () => a.p.locator("article:visible").allTextContents();
    const original = await snapshot();
    const before = a.last("first-time-preview")!.reply.rows as Risk[];
    expect(original).toHaveLength(before.length);
    const setReceiving = async (checked: boolean) => {
      await button(a.p, /^(?:일 더하거나 빼기|일 고치기)$/u).press("Enter");
      const entry = a.p.getByRole("group", { name: "하는 일", exact: true })
        .getByRole("checkbox", { name: /^입고 및 검수(?:\s|$)/u });
      await entry.first().waitFor();
      for (const choice of await entry.all()) await choice.setChecked(checked);
      await button(a.p, "다음").press("Enter");
    };
    await setReceiving(false);
    await expect.poll(() => a.p.getByText(/뺀 일에 있던 위험 중 \d+개는 다른 일에도 있어 남겨 두었어요/u).count()).toBe(1);
    const after = a.last("first-time-preview")!.reply.rows as Risk[];
    const takenOut = before.filter(row => row.job === "입고 및 검수");
    const retained = takenOut.filter(row => after.some(other => other.job !== row.job && other.hazard === row.hazard));
    expect(retained.length).toBeGreaterThan(0);
    expect(await a.p.getByText(`뺀 일에 있던 위험 중 ${retained.length}개는 다른 일에도 있어 남겨 두었어요`, { exact: true }).count()).toBe(1);
    expect(after.filter(row => row.job === "입고 및 검수")).toEqual([]);
    const expand = button(a.p, "모두 펼치기");
    if (await expand.isVisible()) await expand.click();
    for (const row of retained) {
      const surviving = after.find(other => other.hazard === row.hazard)!;
      const group = riskGroup(a.p, surviving.job).locator("../..");
      expect.soft(await group.getByText(row.hazard, { exact: true }).count(), surviving.job + " / " + row.hazard).toBe(1);
    }
    await setReceiving(true);
    await expect.poll(() => a.last("first-time-preview")?.reply.rows).toEqual(before);
    if (await expand.isVisible()) await expand.click();
    expect(await snapshot()).toEqual(original);
    expect(await a.p.getByText(/다른 일에도 있어 남겨 두었어요/u).count()).toBe(0);
  });

  it.each([true, false])("D08 업로드 표준 여부 %s에 따라 참고 시트를 접거나 기존 표를 보여 준다", async standard => {
    const f = ledger();
    let bytes: Buffer;
    let expected: string[];
    if (standard) {
      const created = await f.write("first-time", { answers: restaurant, defaults: { owner, due, personInCharge: owner, conductedFrom: today } });
      bytes = await f.download(String(created.cycleId));
      expected = (await xlsx(bytes)).worksheets.map(sheet => sheet.name);
      expect(expected).toHaveLength(8);
    } else {
      const book = new ExcelJS.Workbook();
      expected = ["외부 평가표", "별도 기록"];
      for (const name of expected) {
        const sheet = book.addWorksheet(name);
        sheet.addRows([["일", "위험요인", "감소대책", "위험성"], ["운반", "상자가 떨어질 위험", "고정띠를 맨다", "중"]]);
      }
      bytes = Buffer.from(await book.xlsx.writeBuffer());
    }
    const a = await open(ledger());
    await button(a.p, /^쓰던 서식이 있어요/).click();
    await a.p.getByTestId("start-upload").setInputFiles({ name: "qa-위험성평가.xlsx", buffer: bytes, mimeType: xlsxMime });
    await heading(a.p, "시트·영역·열 확인").waitFor();
    const table = a.p.getByRole("table").filter({ hasText: "제외 사유" });
    const details = disclosure(a.p, /^참고 시트 7개는 평가표가 아니라 뺐어요$/);
    if (standard) {
      expect(await details.count()).toBe(1);
      expect(await table.isVisible()).toBe(false);
      await details.click();
      await table.waitFor();
      for (const name of expected) expect(await table.getByLabel(name + " 분류", { exact: true }).inputValue())
        .toBe(name === tableName ? "adopted" : "excluded");
    } else {
      expect(await details.count()).toBe(0);
      await table.waitFor();
      for (const name of expected) expect(await table.getByLabel(name + " 분류", { exact: true }).count()).toBe(1);
    }
  });

  it("D09 사업장 잠금 사유는 필요할 때만 보이고 접근성 설명으로 읽힌다", async () => {
    const a = await open(ledger());
    await a.pick();
    const add = button(a.p, "사업장 추가");
    const reason = "작성 중에는 사업장을 바꿀 수 없어요. 먼저 저장하거나 처음 화면으로 돌아가 주세요.";
    const hint = a.p.getByText(reason, { exact: true });
    expect(await hint.isVisible()).toBe(false);
    expect(await add.isDisabled()).toBe(true);
    const cdp = await a.p.context().newCDPSession(a.p);
    const tree = await cdp.send("Accessibility.getFullAXTree");
    expect(tree.nodes.find(node => node.name?.value === "사업장 추가")?.description?.value).toBe(reason);
    await cdp.detach();
    const site = a.p.getByRole("combobox", { name: /사업장/ });
    expect(await site.isDisabled()).toBe(true);
    const selected = await site.inputValue();
    await add.focus();
    await hint.waitFor();
    await add.press("Escape");
    expect(await hint.isVisible()).toBe(false);
    expect(await site.inputValue()).toBe(selected);
    expect(a.traffic.filter(call => call.action === "workspaces")).toEqual([]);
  });

  it("D10 건축공사에서 더 고른 두 일은 수정 문장과 기존 수준·근거를 원장에 보존한다", async () => {
    const f = ledger(), a = await open(f);
    await a.pick("건축공사");
    await button(a.p, "일 더하거나 빼기").click();
    for (const job of ["현장 안전교육", "사무 업무"]) {
      await a.p.getByRole("checkbox", { name: job, exact: true }).check();
    }
    await button(a.p, "다음").click();
    await proposalTitle(a.p).waitFor();
    const id = await a.make();
    const rows = await f.assessments(id);
    expect(rows.filter(row => row.fields.process === "현장 안전교육")).toMatchObject([{
      fields: { hazard: "교육 담당자가 작업 방법을 보여 주려고 가동 중인 장비 곁으로 다가가다 장비에 치인다",
        controlMeasure: "장비를 멈추고 이동로와 떨어진 곳에 교육 자리를 마련한다" }, recommended: { riskLevel: "상" },
    }]);
    const desk = rows.filter(row => row.fields.process === "사무 업무");
    expect(desk).toMatchObject([{
      fields: { hazard: "담당자가 작업 일지를 오래 내려다보며 입력하다 목이 아프다",
        controlMeasure: "입력할 자료를 화면 옆에 세우고 화면을 눈높이에 맞춘다" }, recommended: { riskLevel: "중" },
    }]);
    expect(desk[0].fields.legalRequirement).toContain("산업안전보건기준에 관한 규칙 제667조");
  });
});

it("D10 84개 유형과 건축의 검수·복원 문장, 선택 일, 중복과 KRAS를 대조한다", { timeout: 120_000 }, async () => {
  expect(reviewedBusiness).toHaveLength(85);
  expect(reviewedBusiness.some(row => row.industry === "C00000" && row.typeId === "building")).toBe(true);
  const candidates: { id: string; hazard: string; measures: string[] }[] = [];
  const evidence = [];
  for (const site of reviewedBusiness) {
    const key = businessKey(site);
    const input = { business: site.industry, typeId: site.typeId };
    const listed = await guest("jobs", input);
    expect(listed.status, key).toBe(200);
    const jobs = listed.body.jobs as Job[];
    const jobIds = (entries: Job[]) => [...new Set(entries.flatMap(job => job.codes ?? [job.id]))];
    const preview = async (selected: string[]) => {
      const result = await guest("preview", { answers: { ...input, jobs: selected, presence: {} } });
      expect(result.status, key).toBe(200);
      return result.body.rows as Risk[];
    };
    const initialIds = jobIds(jobs.filter(job => job.initial));
    expect(initialIds.length, key).toBeGreaterThan(0);
    const initial = await preview(initialIds);
    const full = jobIds(jobs);
    expect(full.length, key).toBeLessThanOrEqual(40);
    const all = await preview(full);
    const expectedOptions = site.additions.filter(option => option.kept.length);
    expect.soft(jobs.filter(job => !job.initial).map(job => job.displayLabel ?? job.label).sort(), key)
      .toEqual(expectedOptions.map(option => option.label).sort());
    const actual = (rows: Risk[]) => sort(rows.map(row => pair(row.hazard, row.controlMeasure)));
    const expected = site.initial.map(row => pair(row.hazard, row.measure));
    expect.soft(actual(initial), key + " 초기 짝").toEqual(sort(expected));
    expect.soft(actual(all), key + " 전체 짝").toEqual(sort(new Set(
      [...expected, ...expectedOptions.flatMap(option => option.kept.map(row => pair(row.hazard, row.measure)))],
    )));
    const duplicates = [initial, all].flatMap(rows => rows.filter((row, i) =>
      rows.findIndex(other => other.hazard === row.hazard) !== i).map(row => row.hazard));
    expect.soft(duplicates, key + " 같은 사업 안의 같은 위험").toEqual([]);
    evidence.push({ type: key, initial: initial.length, all: all.length, duplicates });
    const verified = new Map([...initial, ...all].map(row => [pair(row.hazard, row.controlMeasure), row]));
    for (const [index, row] of [...verified.values()].entries()) {
      candidates.push({ id: key + "/" + index, hazard: row.hazard, measures: row.controlMeasure.split(/\r?\n/u).filter(Boolean) });
    }
  }
  mkdirSync(logs, { recursive: true });
  writeFileSync(logs + "/delta9-text-coverage.json", JSON.stringify(evidence, null, 2));
  const root = process.env.QA8_KRAS_ROOT ?? "D:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/library";
  const input = logs + "/delta9-kras-input.json", output = logs + "/delta9-kras-report.json";
  writeFileSync(input, JSON.stringify(candidates));
  console.info(execFileSync(process.env.QA8_PYTHON ?? "python", ["-B", "scripts/kras/library_overlap.py",
    "--std", root + "/raw/std_factors.json", "--con", root + "/raw/construction_factors.json", "--laws", root + "/raw/laws.json",
    "--allow", root + "/allow.txt", "--cand", input, "--out", output],
  { encoding: "utf8", timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: "utf-8" } }).trim());
  const report = JSON.parse(readFileSync(output, "utf8")) as { rows: { id: string; verdict: string; sentences: unknown[] }[] };
  expect(sort(report.rows.map(row => row.id))).toEqual(sort(candidates.map(row => row.id)));
  expect(report.rows.reduce((n, row) => n + row.sentences.length, 0)).toBe(candidates.reduce((n, row) => n + row.measures.length + 1, 0));
  expect(report.rows.filter(row => row.verdict === "FAIL")).toEqual([]);
});

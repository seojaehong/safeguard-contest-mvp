import { BUILTIN_SPECS } from "@/lib/risk-v0/scale-spec";
import { randomUUID } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { memberBundle, button, disclosure } from "./helpers/launch-ux-d-page";
import { snapshotClient } from "./helpers/batch-snapshot";
import { memoryLedger, fakeWorker } from "../helpers/risk-ledger-fakes";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";

export { button, disclosure };
export const origin = "http://127.0.0.1";
export const today = "2026-12-23";
export const due = "2027-01-06";
export const owner = "김점장";
export const suffix = " — 어떤 상황인지 현장에서 확인해 적어 주세요";
export const heading = (p: Page, name: string) => p.getByRole("heading", { name, exact: true });
export const nav = (p: Page) => p.getByRole("navigation", { name: "위험성평가 진행 단계" });
export const card = (p: Page, text: string) => p.getByRole("button").filter({ hasText: text });
export const field = (p: Page, name: string | RegExp) => p.getByLabel(name, { exact: true }).filter({ visible: true });
export const text = (p: Page) => p.locator("body").innerText();
export const finish = (p: Page) => heading(p, "평가표가 준비됐어요").waitFor();
export const decide = (p: Page) => heading(p, "정하기").waitFor();
export async function receive(p: Page, name: string) {
  const [file] = await Promise.all([p.waitForEvent("download"), button(p, name).click()]);
  expect(await file.failure()).toBeNull();
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/i);
}
export async function steps(p: Page, current: string, old = false) {
  const labels = old ? ["시작하기", "평가표 확인", "점검 결과", "고치기", "확정·내려받기"] : ["고르기", "정하기", "받기"];
  await nav(p).waitFor();
  expect(await nav(p).getByRole("button").count()).toBe(labels.length);
  for (const [index, name] of labels.entries()) {
    const item = nav(p).getByRole("button", { name: new RegExp("^" + name) });
    expect(await item.and(nav(p).getByRole("button").nth(index)).count()).toBe(1);
    expect((await item.getAttribute("aria-current")) === "step").toBe(current === name);
  }
}
export type Body = Record<string, unknown>;
type Entry = { path: string; method: string; body: Body; at: number; status?: number };
export function risk(n: number, level = "중", process = "조리") {
  const acceptable = level === "하" ? "acceptable" : "unacceptable";
  return {
    id: "line-" + n, firstTime: true, anchorSheet: null, anchorRow: null, scaleId: "levels",
    fields: { process, hazard: "조리대 화상 " + String(n).padStart(2, "0"), controlMeasure: "가림판 설치", owner, due, acceptanceCondition: "" },
    acceptable, scale: { riskLevel: level }, recommended: { riskLevel: level, acceptable, severity: level === "상" ? 4 : level === "중" ? 3 : 2 },
  };
}
export type Row = ReturnType<typeof risk>;
export function sheet(id: string, rows: Row[] = [risk(1)]) {
  return {
    cycle: { id, cycle_label: "합성 평가표 " + id, assessment_type: "initial", status: "draft",
      previous_cycle_id: null as string | null, created_at: "2026-12-22T16:30:00Z",
      conducted_from: today, conducted_to: "", person_in_charge: owner as string | null },
    rows, participation: [] as Body[], sharing: [] as Body[], bindings: [] as Body[], actions: [] as Body[],
  };
}
type Sheet = ReturnType<typeof sheet>;
function report(s: Sheet, policy: string) {
  const findings: Body[] = [];
  function add(ruleId: string, message: string, row?: Row, key?: string, level = "required") {
    findings.push({ ruleId, message, level, basis: [], field: key, target: row
      ? { kind: "row", assessmentId: row.id, anchorRow: null, hazardId: null } : { kind: "cycle" } });
  }
  if (!s.cycle.conducted_from) add("RQ-C01", "위험성평가 실시 시기가 비어 있습니다.");
  if (!s.cycle.person_in_charge) add("RQ-C02", "위험성평가 담당자가 비어 있습니다.");
  if (!s.participation.some(x => Number(x.participant_count) > 0)) add("RQ-P01", "근로자 참여 기록이 없습니다.");
  for (const r of s.rows) {
    const f = r.fields;
    if (!r.scale.riskLevel) add("RQ-R01", "위험성 수준이 비어 있습니다.", r, "riskLevel");
    if (!f.controlMeasure && r.acceptable !== "acceptable") add("RQ-R02", "감소대책이 없습니다.", r, "controlMeasure");
    if (!s.actions.some(a => a.assessmentId === r.id && a.owner && a.due_on) && f.controlMeasure && !(r.acceptable === "acceptable" && f.controlMeasure === "현 수준 유지")) {
      if (!f.owner) add("RQ-R03", "담당이 비어 있습니다.", r, "owner");
      if (!f.due) add("RQ-R04", "기한이 비어 있습니다.", r, "due");
    }
    if (r.scale.riskLevel === r.recommended.riskLevel && r.acceptable === r.recommended.acceptable)
      add("RQ-R16", "추천값 그대로입니다.", r, "riskLevel", "warning");
    if (f.hazard.endsWith(suffix) || f.hazard.includes("현장 확인"))
      add("RQ-R14", "현장 확인이 필요합니다.", r, "hazard", "warning");
  }
  const required = findings.filter(f => f.level === "required").length;
  return { policy, findings, summary: { required, warning: findings.length - required } };
}

// Exercise the public service for actual first-time defaults and subsequent manual edits.
// All reads, writes and office jobs stay in the fixture, including the reference tables.
function restaurantApi(user: string, organizationId: string, siteId: string) {
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: organizationId, name: "한식당", owner_id: user }],
    [{ id: siteId, name: "한식당", organization_id: organizationId }]);
  const service = createLedgerService({ store: db.store, files: files.store, scopeReader: db.reader,
    runJob: fakeWorker(files), today: () => today, newId: randomUUID });
  const hazards = supabaseHazardSuggestionReader(snapshotClient().client);
  return (method: string, path: string, body: Body, query: URLSearchParams) =>
    handleLedgerApi(service, user, { method, segments: path.split("/"), body, query }, { allIndustries: true, hazards });
}

export function workspace() {
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  let browser: Browser;
  let page: Page;
  let errors: string[];
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 90_000);
  afterAll(async () => { await browser?.close(); }, 60_000);
  beforeEach(async () => {
    errors = [];
    page = await browser.newPage({ serviceWorkers: "block", acceptDownloads: true, timezoneId: "Asia/Seoul" });
    page.on("pageerror", e => errors.push(e.message));
    await page.clock.install({ time: new Date("2026-12-22T16:30:00Z") });
  });
  afterEach(async () => {
    await page?.close();
    expect(errors).toEqual([]);
  });
  return async (sheets: Sheet[] = [], real = false) => {
    const p = page;
    const siteId: string = randomUUID(), organizationId = randomUUID();
    const state = { holdCreation: false, photos: false, user: String(randomUUID()), name: owner, siteId, hasSite: true, policy: "reason",
      /** 둘째 사업장부터 */ moreSites: [] as { id: string; name: string }[], /** 다른 탭이 사업장을 먼저 만들었다 */ siteTaken: false,
      catalog: [risk(1), risk(2)], sheets, latency: 0, active: 0, peak: 0, skipRecord: false };
    const api = real ? restaurantApi(state.user, organizationId, siteId) : null;
    const log: Entry[] = [];
    const calls = (path: string | RegExp, method = "POST") => log.filter(c => c.method === method &&
      (typeof path === "string" ? c.path === path : path.test(c.path)));
    const patches = () => calls(/^assessments\//, "PATCH");
    const failures = new Map<string, number[]>();
    const fail = (path: string, ...codes: number[]) => failures.set(path, codes);
    const ids = new Map<string, Sheet>();
    const proposals = () => state.catalog.map((r, i) => ({
      jobId: "T" + String(1 + [...new Set(state.catalog.map(x => x.fields.process))].indexOf(r.fields.process)).padStart(5, "0"),
      job: r.fields.process, key: "T00001:C-" + i, group: "C-" + i, question: "위험 " + i + "이 있나요?",
      hazard: r.fields.hazard, controlMeasure: r.fields.controlMeasure, harmLabel: "화상", harmCode: "BURN",
    })).map(r => ({ ...r, key: r.jobId + ":" + r.group }));
    const attach = async (tab: Page) => {
      tab.setDefaultTimeout(15_000);
      await tab.route("**/*", async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
        switch (url.pathname) {
          case "/": return route.fulfill({ contentType: "text/html", body:
            '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
          case "/app.js": return route.fulfill({ contentType: "application/javascript", body: assets.js });
          case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
          case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>Login</h1>" });
          case "/fixture-session": return json({ access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
            user: { id: state.user, aud: "authenticated", user_metadata: { full_name: state.name }, app_metadata: {} } });
          case "/download": return route.fulfill({ headers: { "Content-Disposition": 'attachment; filename="fixture.xlsx"' }, body: "fixture" });
        }
        if (!url.pathname.startsWith("/api/risk-v0/")) return route.abort();
        const path = url.pathname.replace(/^\/api\/risk-v0\/(ledger\/)?/, "");
        const method = req.method();
        const body: Body = req.postData() ? req.postDataJSON() : {};
        const entry: Entry = { path, method, body, at: Date.now() };
        log.push(entry);
        const patch = method === "PATCH" && path.startsWith("assessments/");
        if (patch) state.peak = Math.max(state.peak, ++state.active);
        const reply = (value: unknown, status = 200) => {
          entry.status = status;
          return json(value, status);
        };
        try {
          if (patch && state.latency) await new Promise(resolve => setTimeout(resolve, state.latency));
          const status = failures.get(path)?.shift();
          if (status === 0) return route.abort("internetdisconnected"); // 오프라인
          if (status) {
            entry.status = status;
            return route.fulfill({ status, headers: { "Retry-After": "1" },
              json: { code: "FAILED", message: "합성 오류 " + path } });
          }
          if (path === "usage") return reply({});
          if (path === "context") {
            if (method === "POST") {
              state.hasSite = true;
              if (state.siteTaken) return reply({ code: "WORKSPACE_CHANGED", message: "이미 저장된 이름이 입력한 이름과 달라요." }, 409);
            }
            return reply({ canAnalyzePhotos: state.photos, organizations: state.hasSite ? [{ id: organizationId, name: body.companyName ?? "한식당",
              sites: [{ id: state.siteId, name: body.siteName ?? "한식당" }, ...state.moreSites] }] : [] });
          }
          if (api && path !== "standard-exports") {
            const result = await api(method, path, body, url.searchParams);
            return reply(result.body, result.status);
          }
          const catalog = proposals();
          if (path.endsWith("-jobs") || path.endsWith("/jobs"))
            return reply({ jobs: [...new Map(catalog.map(r => [r.jobId, { id: r.jobId, label: r.job,
              initial: true }])).values()] });
          if (path === "first-time-preview" || path.endsWith("/preview"))
            return reply({ rows: catalog, hasEarlierCycles: state.sheets.length > 0, customJobCandidates: [] });
          if (path === "first-time-guest/draft" || path === "first-time") {
            const a = body.answers as { presence: Record<string, string> };
            const kept = catalog.filter(r => a.presence[r.key] !== "no");
            if (path !== "first-time") return reply({ rows: kept.map(r => ({ ...r, needsCheck: a.presence[r.key] !== "yes" })) });
            const key = String(body.requestId ?? randomUUID());
            if (!ids.has(key)) {
              const defaults = body.defaults as Record<string, string> | undefined;
              const created = sheet(key, kept.map(r => structuredClone(state.catalog[catalog.indexOf(r)])));
              for (const row of created.rows) {
                row.fields.owner = row.fields.controlMeasure ? defaults?.owner ?? "" : "";
                row.fields.due = row.fields.controlMeasure ? defaults?.due ?? "" : "";
              }
              created.cycle.conducted_from = state.skipRecord ? "" : defaults?.conductedFrom ?? "";
              created.cycle.person_in_charge = state.skipRecord ? null : defaults?.personInCharge || null;
              state.sheets.push(created);
              ids.set(key, created);
            }
            const saved = ids.get(key)!;
            if (state.holdCreation) {
              await tab.waitForEvent("framenavigated", { predicate: frame => frame === tab.mainFrame() });
              return route.abort();
            }
            return reply({ cycleId: saved.cycle.id, cycleLabel: saved.cycle.cycle_label, rowCount: saved.rows.length,
              needsCheck: 0, excluded: catalog.length - kept.length }, 201);
          }
          if (path === "cycles") return reply({ cycles: state.sheets.map(s => s.cycle) });
          if (path === "standard-exports") return reply({ download: { url: origin + "/download", fileName: "fixture.xlsx",
            expiresInSeconds: 600 }, artifact: { id: randomUUID(), edition: "초안" } }, 201);
          const cycleId = body.cycleId ?? url.searchParams.get("cycleId");
          const s = state.sheets.find(x => x.cycle.id === cycleId || path === "cycles/" + x.cycle.id ||
            x.rows.some(r => path === "assessments/" + r.id));
          if (!s) throw Error("Unexpected scope " + path);
          if (path === "assessments" && method === "POST") {
            const photo = risk(s.rows.length + 1);
            photo.firstTime = false;
            Object.assign(photo.fields, { controlMeasure: "", owner: "", due: "" }, body.fields);
            photo.scale.riskLevel = "";
            s.rows.push(photo);
            return reply({ assessment: photo, assessmentId: photo.id }, 201);
          }
          if (path === "assessments" && method === "GET")
            return reply({ cycle: s.cycle, assessments: s.rows, bindings: s.bindings, scales: [{ ...BUILTIN_SPECS.three_level_v1, id: "levels", builtin: true, shape: "level", note: "" },
              ...(s.rows.some(r => r.scaleId === "matrix") ? [{ ...BUILTIN_SPECS.kosha_3x3_v1, id: "matrix", builtin: true, shape: "frequency_severity", note: "" }] : [])] });
          if (path === "quality") return reply(report(s, state.policy));
          if (path === "export-preview") return reply({ sheet: "평가표", counts: { updatedCells: 0, newRows: 0, idCells: 0, missingMarked: 0 }, changes: [], conflicts: [], idColumn: "J" });
          if (path === "actions") return reply({ actions: s.actions });
          if (path === "decisions") return reply({ decisions: [] });
          if (path === "scales") return reply({ builtins: [], registered: [] });
          if (path === "records") return reply({ participation: s.participation, sharing: s.sharing, tbmCards: [] });
          if (patch) {
            const r = s.rows.find(row => path === "assessments/" + row.id)!;
            Object.assign(r.fields, body.fields);
            Object.assign(r.scale, body.scale);
            if (typeof body.acceptable === "string") r.acceptable = body.acceptable;
            return reply({ assessment: r });
          }
          if (method === "PATCH" && path.startsWith("cycles/")) {
            for (const [key, column] of [["personInCharge", "person_in_charge"], ["conductedFrom", "conducted_from"],
              ["conductedTo", "conducted_to"]] as const) if (key in body) s.cycle[column] = String(body[key]);
            return reply({ cycle: s.cycle });
          }
          if (path === "participation") {
            const record = { id: randomUUID(), held_at: body.heldAt, method: body.method, participant_count: body.participantCount,
              stage: body.stage, participant_roles: body.participantRoles, note: body.note };
            s.participation.push(record);
            return reply(record, 201);
          }
          if (path === "confirm") {
            if (s.cycle.status === "confirmed") return reply({ message: "이미 확정" }, 409);
            if (Number(report(s, state.policy).summary.required) && (state.policy === "block" || !body.overrideReason))
              return reply({ message: "남은 항목" }, 422);
            s.cycle.status = "confirmed";
            return reply({ cycle: s.cycle, issued: s.rows.length });
          }
          throw Error("Unexpected request " + path);
        } catch (error) {
          errors.push(String(error));
          return route.abort();
        } finally {
          if (patch) state.active--;
        }
      });
    };
    await attach(p);
    const member = (tab = p) => tab.goto(origin + "/#workspace-resume");
    const open = async (id: string) => {
      if (p.url() === origin + "/#workspace-resume") await p.reload();
      else await member();
      const choice = p.getByRole("combobox", { name: /^(회차|평가표)$/ });
      await disclosure(p, /^저장한 평가표 열기$/).waitFor();
      if (!(await choice.isVisible())) await disclosure(p, /^저장한 평가표 열기$/).click();
      await choice.selectOption(id);
    };
    const proposal = async (guest = false) => {
      if (guest) await p.goto(origin + "/#guest");
      else await member();
      await button(p, /^처음 만들어요/).click();
      await p.getByRole("searchbox", { name: "업종 검색" }).fill(real ? "한식 음식점" : "건물등의종합관리사업");
      await button(p, real ? /한식 음식점/ : /건물등의종합관리사업/).first().click();
      const typeQuestion = heading(p, "어떤 곳인가요?");
      if (!real) {
        await typeQuestion.waitFor();
        await p.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
      }
      await button(p, guest ? "평가표 초안 보기" : "평가표 만들기").waitFor();
      expect(await typeQuestion.count()).toBe(0);
    };
    return { p, state, log, calls, patches, fail, open, member, proposal, attach };
  };
}


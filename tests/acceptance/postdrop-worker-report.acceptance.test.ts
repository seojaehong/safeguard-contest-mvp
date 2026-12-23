/// <reference types="vite/client" />
// QA-Spec G2-1. Route requests run in-process. Only login, PostgREST and Office I/O are synthetic.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { getRouteMatcher } from "next/dist/shared/lib/router/utils/route-matcher";
import { getRouteRegex } from "next/dist/shared/lib/router/utils/route-regex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as admin from "@/lib/supabase-admin";
import { PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";
import * as files from "@/lib/risk-v0/file-store";
import * as office from "@/lib/risk-v0/office-worker-client";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import { runSampleCheck, sampleWorkbookRows } from "@/lib/risk-v0/sample-trial";
import { fakeWorker } from "../helpers/risk-ledger-fakes";
import { localEngine, slideTexts } from "./helpers/launch-ux-d2-engine";
import { label, site } from "./helpers/launch-ux-d-page";

type Row = Record<string, unknown>;
type Site = { organizationId: string; siteId: string };
type Scope = Site & { cycleId: string };
type Link = { id: string; token: string; taskKey: string };
type Ticket = Link & { reportId: string; receipt: string };
type Handler = (req: NextRequest, ctx: { params: Promise<Row> }) => Promise<Response>;
const routes = import.meta.glob<Record<string, Handler>>([
  "/app/api/risk-v0/ledger/**/route.ts", "/app/api/risk-v0/participate/**/route.ts",
]);
const paths = Object.entries(routes).map(([file, load]) => {
  const path = file.slice("/app".length, -"/route.ts".length);
  return { path, match: getRouteMatcher(getRouteRegex(path)), load };
}).sort((a, b) => Number(a.path.includes("...")) - Number(b.path.includes("...")));

const owner = randomUUID();
const a = { organizationId: randomUUID(), siteId: randomUUID() };
const b = { organizationId: randomUUID(), siteId: randomUUID() };
const task = "하역";
const otherTask = "배관 용접";
const worker = "김합성";
const description = "발판 깨짐";
const measure = "발판 교체";
const dueOn = "2026-12-26";
const result = "새 발판을 고정했어요";
const times = ["2026-12-21T15:05:00Z", "2026-12-22T01:00:00Z", "2026-12-22T09:00:00Z", "2026-12-22T15:05:00Z"];
const ledger = "/api/risk-v0/ledger/";
const participate = "/api/risk-v0/participate/";
let ipIndex = 0;
const nextIp = () => "192.0.2." + (++ipIndex);
let ip: string;
let mem: files.MemoryRiskFileStore;
let tables: Record<string, Row[]>;

// Like tests/helpers/hazard-reference-server, exercise the SDK against an isolated transport.
// Table requests use generic filters. Only the confirmation RPC models a transaction.
function matches(row: Row, column: string, filter: string) {
  const value = row[column] ?? null;
  const arg = filter.slice(filter.indexOf(".") + 1);
  if (filter.startsWith("eq.")) return String(value) === arg;
  if (filter.startsWith("neq.")) return String(value) !== arg;
  if (filter.startsWith("in.(")) return arg.slice(1, -1).replaceAll('"', "").split(",").includes(String(value));
  if (filter === "is.null") return value === null;
  if (filter === "not.is.null") return value !== null;
  if (filter.startsWith("gt.")) return String(value) > arg;
  if (filter.startsWith("gte.")) return String(value) >= arg;
  throw new Error("Unhandled fixture filter " + column + "." + filter);
}

function confirmWorkerReport({ p_link_id: linkId, p_report_id: reportId, p_receipt_hash: receiptHash }: Row) {
  const time = Date.now();
  const link = tables.ra_report_links?.find(row =>
    row.id === linkId && row.revoked_at == null && Date.parse(String(row.expires_at)) > time);
  const report = tables.ra_worker_reports?.find(row => row.id === reportId && row.link_id === linkId);
  if (!link || !report || typeof receiptHash !== "string" || !receiptHash || report.receipt_hash !== receiptHash) {
    return Response.json({ code: "RA006" }, { status: 400 });
  }
  if (report.status === "worker_confirmed") return Response.json(report.id);
  if (report.status !== "action_done") return Response.json({ code: "RA007" }, { status: 400 });

  const now = new Date(time).toISOString();
  const scope = { organization_id: report.organization_id, site_id: report.site_id, cycle_id: report.cycle_id };
  const participation = {
    ...scope, id: randomUUID(), stage: "post_control_check", held_at: now, participant_count: 1,
    participant_roles: "작업자", method: "other", method_detail: "제보자 조치 결과 확인",
  };
  const event = {
    ...scope, id: randomUUID(), report_id: report.id, participation_id: participation.id,
    event_kind: "worker_confirmed", occurred_at: now,
  };
  const confirmed = { ...report, status: "worker_confirmed", worker_confirmed_at: now, updated_at: now };
  tables = {
    ...tables,
    ra_worker_report_events: [...(tables.ra_worker_report_events ?? []), event],
    ra_participation: [...(tables.ra_participation ?? []), participation],
    ra_worker_reports: tables.ra_worker_reports.map(row => row === report ? confirmed : row),
  };
  return Response.json(report.id);
}

async function postgrest(input: RequestInfo | URL, init?: RequestInit) {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (req.method === "POST" && url.pathname === "/rest/v1/rpc/ra_confirm_worker_report") {
    return confirmWorkerReport(await req.json());
  }
  if (req.method === "GET" && url.pathname === "/rest/v1/safeclaw_hazard_library") return Response.json([]);
  const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/u)?.[1];
  if (!table || !(table in tables || table.startsWith("ra_"))) throw new Error("Unexpected fixture path " + url.pathname);
  const rows = tables[table] ??= [];
  const q = url.searchParams;
  const filters = [...q].filter(([k]) => !["select", "order", "limit", "offset", "columns"].includes(k));
  let data = rows.filter(row => filters.every(([key, value]) => matches(row, key, value)));
  const now = new Date().toISOString();
  if (req.method === "POST") {
    const body: Row | Row[] = await req.json();
    data = (Array.isArray(body) ? body : [body]).map(row => ({
      id: randomUUID(), created_at: now, updated_at: now,
      ...(table === "ra_cycles" ? { status: "draft", revision_no: 1 } : {}),
      ...(table === "ra_artifacts" ? { issued_at: now } : {}),
      ...row,
    }));
    rows.push(...data);
  } else if (req.method === "PATCH") {
    const patch: Row = await req.json();
    data.forEach(row => Object.assign(row, patch, { updated_at: now }));
  } else if (req.method !== "GET") throw new Error("Unexpected fixture method " + req.method);
  const offset = Number(q.get("offset"));
  data = data.slice(offset, offset + Number(q.get("limit") ?? 1000));
  const select = q.get("select");
  if (select && select !== "*") data = data.map(row => Object.fromEntries(select.split(",").map(k => [k, row[k] ?? null])));
  if (req.headers.get("accept")?.includes("vnd.pgrst.object")) {
    if (data.length !== 1) return Response.json({ code: "PGRST116", details: "The result contains " + data.length + " rows" }, { status: 406 });
    return Response.json(data[0]);
  }
  return Response.json(data);
}

beforeEach(() => {
  at(0);
  ip = nextIp();
  tables = { organizations: [], sites: [], processing_agreements: [] };
  for (const [s, user, name] of [[a, owner, site], [b, randomUUID(), "다른 현장"]] as const) {
    tables.organizations.push({ id: s.organizationId, name: "합성 조직", owner_id: user });
    tables.sites.push({ id: s.siteId, organization_id: s.organizationId, name });
    tables.processing_agreements.push({ id: randomUUID(), organization_id: s.organizationId, user_id: user, version: PROCESSING_AGREEMENT_VERSION });
  }
  for (const key of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "VERCEL_ENV"]) {
    vi.stubEnv(key, undefined);
  }
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  const db = createClient<admin.WorkspaceDatabase>("https://offline.invalid", "fixture", {
    auth: { persistSession: false }, global: { fetch: postgrest },
  });
  vi.spyOn(admin, "createSupabaseAdminClient").mockReturnValue(db);
  vi.spyOn(admin, "getWorkspaceUser").mockImplementation(async (_, headers) =>
    headers.get("authorization") === "Bearer synthetic-token" ? { id: owner, email: "owner@example.test" } : null);
  mem = files.memoryRiskFileStore("http://127.0.0.1");
  vi.spyOn(files, "supabaseRiskFileStore").mockReturnValue(mem.store);
  vi.spyOn(office, "officeWorkerConfigFromEnv").mockReturnValue({ url: "https://offline.invalid", token: "fixture" });
  const run = fakeWorker(mem);
  vi.spyOn(office, "runOfficeJob").mockImplementation((_config, job) => run(job));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

type Options = { bearer?: string; ip?: string; receipt?: string };
async function request(method: string, path: string, body?: Row, opt: Options = {}) {
  const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": opt.ip ?? ip });
  if (opt.bearer) headers.set("authorization", "Bearer " + opt.bearer);
  if (opt.receipt) headers.set("x-report-receipt", opt.receipt);
  const req = new NextRequest("http://localhost" + path, { method, headers, body: body && JSON.stringify(body) });
  for (const route of paths) {
    const params = route.match(req.nextUrl.pathname);
    if (!params) continue;
    const handler = (await route.load())[method];
    expect(handler, method + " " + route.path).toBeTypeOf("function");
    const res = await handler(req, { params: Promise.resolve(params) });
    const text = await res.text();
    const json: Row = text ? JSON.parse(text) : {};
    return { status: res.status, body: json, route: method + " " + route.path, headers: res.headers };
  }
  throw new Error("No HTTP route for " + method + " " + req.nextUrl.pathname);
}
type Reply = Awaited<ReturnType<typeof request>>;
function ok(res: Reply) {
  expect(res.status, res.route + " " + JSON.stringify(res.body).slice(0, 180)).toBeGreaterThanOrEqual(200);
  expect(res.status, res.route + " " + JSON.stringify(res.body).slice(0, 180)).toBeLessThan(300);
  return res.body;
}
const manager = { bearer: "synthetic-token" };
const get = (path: string, scope: Site) => request("GET", ledger + path + "?" + new URLSearchParams({ ...scope }), undefined, manager);
const post = (path: string, body: Row) => request("POST", ledger + path, body, manager);
const list = async (scope: Site) => ok(await get("worker-reports", scope)).reports as Row[];
const records = async (scope: Scope) => ok(await get("records", scope)) as { participation: Row[]; sharing: Row[] };
const assessments = async (scope: Scope) => ok(await get("assessments", scope)).assessments as Row[];
const at = (index: number) => vi.setSystemTime(new Date(times[index]));

async function seed(s: Site = a, work = task): Promise<Scope> {
  const created = ok(await post("cycles", { ...s, cycleLabel: label, assessmentType: "ad_hoc" }));
  const scope = { ...s, cycleId: (created.cycle as { id: string }).id };
  ok(await post("assessments", { ...scope, fields: { process: work, task: work, hazard: "선반 낙하", controlMeasure: "고정띠 확인", owner: "반장" } }));
  return scope;
}

async function issue(s: Site = a) {
  const body = ok(await post("report-links", { organizationId: s.organizationId, siteId: s.siteId }));
  const link = (body.link ?? body) as Row;
  const token = body.token ?? link.token ?? String(body.url ?? link.url ?? "").split("/participate/")[1];
  const id = link.id ?? body.linkId;
  expect(token, "participation token").toEqual(expect.stringMatching(/^\S+$/u));
  expect(id, "revocable link ID").toEqual(expect.any(String));
  return { token: token as string, id: id as string };
}
async function openLink(s: Site = a, caller = ip): Promise<Link> {
  const link = await issue(s);
  const body = ok(await request("GET", participate + link.token, undefined, { ip: caller }));
  expect(body.tasks).toEqual([expect.objectContaining({ label: task })]);
  const taskKey = (body.tasks as { key: string }[])[0].key;
  expect(taskKey).toBeTruthy();
  return { ...link, taskKey };
}

// G1 §2-4 paths. Provisional wire names follow the ledger's camelCase requests and G1 §7.
function payload(link: Link, extra: Row = {}) {
  return { taskKey: link.taskKey, reportKind: "hazard", workerName: worker, description, requestId: randomUUID(), ...extra };
}
const submit = (link: Link, body = payload(link), caller = ip) =>
  request("POST", participate + link.token + "/reports", body, { ip: caller });
async function send(link: Link, extra: Row = {}): Promise<Ticket> {
  const body = ok(await submit(link, payload(link, extra)));
  const { reportId, receipt } = body;
  expect(reportId).toEqual(expect.any(String));
  expect(receipt).toEqual(expect.stringMatching(/^\S+$/u));
  expect(receipt).not.toBe(link.token);
  expect(JSON.stringify(body)).not.toContain(String(extra.workerName ?? worker));
  return { ...link, reportId: reportId as string, receipt: receipt as string };
}
const mine = (t: Ticket, receipt = t.receipt) =>
  request("GET", participate + t.token + "/mine?reportId=" + t.reportId, undefined, { receipt });
const confirm = (t: Ticket, receipt = t.receipt) =>
  request("POST", participate + t.token + "/responses", { reportId: t.reportId, response: "confirmed" }, { receipt });
const accept = (scope: Scope, t: Ticket) =>
  post("worker-reports/" + t.reportId, { ...scope, action: "accept", measure, dueOn });
const complete = (scope: Scope, t: Ticket) =>
  post("worker-reports/" + t.reportId, { ...scope, action: "action_done", publicResult: result });

async function status(scope: Scope, t: Ticket, expected: string) {
  const entry = (await list(scope)).find(row => row.id === t.reportId);
  expect(entry).toMatchObject({ status: expected });
  const view = ok(await mine(t));
  expect(JSON.stringify(view)).toContain(t.reportId);
  expect(JSON.stringify(view)).toContain('"' + expected + '"');
  expect(JSON.stringify(view)).not.toContain(worker);
  return entry!;
}
async function flow(scope: Scope, link: Link, check = true) {
  at(0);
  const t = await send(link);
  await status(scope, t, "received");
  at(1);
  ok(await accept(scope, t));
  await status(scope, t, "accepted");
  at(2);
  ok(await complete(scope, t));
  await status(scope, t, "action_done");
  if (check) {
    at(3);
    ok(await confirm(t));
    await status(scope, t, "worker_confirmed");
  }
  return t;
}

describe("G2-1 참여 링크와 사진 없는 위험 접수", { timeout: 30_000 }, () => {
  it("1. 로그인 없이 유효하지 않은 링크로 작업 목록과 접수를 열지 않는다", async () => {
    const link = { id: randomUUID(), token: randomUUID(), taskKey: task };
    for (const res of [await request("GET", participate + link.token), await submit(link)]) {
      expect([400, 401, 403, 404, 410]).toContain(res.status);
      expect(res.body).not.toHaveProperty("tasks");
      expect(res.body).not.toHaveProperty("receipt");
    }
  });

  it("1. 해당 사업장 작업만 열고 원장·다른 사업장에는 접근하지 못한다", async () => {
    const scope = await seed();
    const sibling = { ...a, siteId: randomUUID() };
    tables.sites.push({ id: sibling.siteId, name: "별관", organization_id: a.organizationId });
    const other = await seed(sibling, otherTask);
    const link = await openLink();
    const publicView = ok(await request("GET", participate + link.token));
    for (const hidden of ["선반 낙하", otherTask, scope.cycleId, "고정띠 확인", owner]) expect(JSON.stringify(publicView)).not.toContain(hidden);
    for (const path of ["assessments", "records", "worker-reports"]) {
      ok(await get(path, scope));
      const denied = await request("GET", ledger + path + "?" + new URLSearchParams(scope), undefined, { bearer: link.token });
      expect([401, 403]).toContain(denied.status);
    }
    const foreign = await get("worker-reports", b);
    expect([403, 404]).toContain(foreign.status);
    const otherLink = await issue(sibling);
    const otherTasks = ok(await request("GET", participate + otherLink.token)).tasks as Row[];
    expect(otherTasks).toEqual([expect.objectContaining({ label: otherTask })]);
    const cross = await submit(link, payload(link, { ...other, taskKey: otherTasks[0].key }));
    expect([400, 403, 404, 422]).toContain(cross.status);
    expect(await list(other)).toEqual([]);
    expect(await list(scope)).toEqual([]);
    await send(link);
    expect(await list(scope)).toHaveLength(1);
    expect(await list(other)).toHaveLength(0);
  });

  it("1. 폐기한 링크로 작업 열기·신규 접수·내 제보 조회·확인 모두 거절한다", async () => {
    const scope = await seed();
    const link = await openLink();
    const t = await flow(scope, link, false);
    ok(await request("DELETE", ledger + "report-links/" + link.id + "?" + new URLSearchParams(a), a, manager));
    for (const res of [await request("GET", participate + link.token), await submit(link), await mine(t), await confirm(t)]) {
      expect([401, 403, 404, 410], res.route).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(description);
    }
    expect(await list(scope)).toMatchObject([{ status: "action_done" }]);
  });

  it("2. 동일 요청 식별값은 한 건, 같은 내용의 새 식별값은 별도 제보다", async () => {
    const scope = await seed();
    const link = await openLink();
    const body = payload(link);
    const first = ok(await submit(link, body));
    const retry = await submit(link, body);
    expect([200, 201, 204, 409]).toContain(retry.status);
    expect(await list(scope)).toMatchObject([{ id: first.reportId, status: "received" }]);
    const next = await send(link);
    expect(next.reportId).not.toBe(first.reportId);
    expect(await list(scope)).toHaveLength(2);
  });

  it.each([
    ["이름 누락", { workerName: undefined }], ["빈 이름", { workerName: "" }],
    ["공백 이름", { workerName: "  \t　" }], ["이름 상한 초과", { workerName: "김".repeat(2048) }],
    ["빈 설명", { description: "   " }], ["설명 상한 초과", { description: "가".repeat(8192) }],
  ] as const)("3. %s 거절 뒤 짧은 정상 제보만 저장한다", async (_, invalid) => {
    const scope = await seed();
    const link = await openLink();
    const res = await submit(link, payload(link, invalid));
    expect([400, 422]).toContain(res.status);
    expect(await list(scope)).toEqual([]);
    await send(link, { workerName: "이솔", description: "물기" });
    expect(await list(scope)).toMatchObject([{ description: "물기" }]);
  });

  it.each(["토큰", "IP"])("3. %s별 접수 제한은 다른 축을 바꿔도 작동하며 무관한 접수는 허용한다", async axis => {
    await seed();
    const base = await openLink();
    let counter = 0;
    async function freshLink() {
      const s = { ...a, siteId: randomUUID() };
      tables.sites.push({ id: s.siteId, organization_id: s.organizationId, name: site });
      await seed(s);
      return openLink(s, "203.0.113." + (++counter));
    }
    // Bounded probe, not a prescribed product quota. No request leaves the fixture.
    let blocked = false;
    for (let i = 0; i < 120; i++) {
      const link = axis === "토큰" || i === 0 ? base : await freshLink();
      const res = await submit(link, payload(link), axis === "IP" ? ip : "198.51.100." + (i + 1));
      if (i > 0 && res.status === 429) {
        blocked = true;
        break;
      }
      ok(res);
    }
    expect(blocked, axis + "별 429").toBe(true);
    const control = await freshLink();
    ok(await submit(control, payload(control), nextIp()));
  }, 30_000);

  it("8. 접수 자격값이 없거나 다른 제보의 값이면 조회·확인이 안 된다", async () => {
    const scope = await seed();
    const link = await openLink();
    const t = await flow(scope, link, false);
    const second = await send(link, { workerName: "정가상", description: "바닥 물기" });
    expect(t.receipt).not.toBe(second.receipt);
    ok(await accept(scope, second));
    ok(await complete(scope, second));
    expect(JSON.stringify(ok(await mine(t)))).not.toContain(second.reportId);
    expect(JSON.stringify(ok(await mine(second)))).not.toContain(t.reportId);
    for (const receipt of ["", second.receipt]) {
      const denied = await mine(t, receipt);
      expect([400, 401, 403, 404]).toContain(denied.status);
      for (const value of [t.reportId, result, description]) expect(JSON.stringify(denied.body)).not.toContain(value);
      expect([400, 401, 403, 404]).toContain((await confirm(t, receipt)).status);
    }
    expect((await records(scope)).participation.map(p => p.stage)).toEqual(["hazard_identification", "hazard_identification"]);
    await status(scope, t, "action_done");
    ok(await confirm(t));
    await status(scope, t, "worker_confirmed");
    await status(scope, second, "action_done");
  });
});

describe("G2-1 받은 위험과 원장", { timeout: 30_000 }, () => {
  it("4. 기존 원장에 평가 행만 있는 동안 받은 위험 목록은 비어 있다", async () => {
    const scope = await seed();
    expect(await assessments(scope)).toHaveLength(1);
    expect(await list(scope)).toEqual([]);
  });

  it("4. 평가표에 두 번 넣어도 기존 행 옆에 근로자 제보 출처·작업·대책이 있는 행 하나만 생긴다", async () => {
    const scope = await seed();
    const original = await assessments(scope);
    expect(original).toHaveLength(1);
    const t = await send(await openLink());
    expect(await list(scope)).toMatchObject([{ id: t.reportId, status: "received", description }]);
    expect(await assessments(scope)).toEqual(original);
    ok(await accept(scope, t));
    expect([200, 201, 204, 409]).toContain((await accept(scope, t)).status);
    const rows = await assessments(scope);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(original[0]);
    const added = rows.find(row => row.id !== original[0].id)!;
    expect(added).toMatchObject({ fields: { task, hazard: description, controlMeasure: measure } });
    expect(JSON.stringify(added)).toContain("근로자 제보");
    const persisted = tables.ra_assessments.find(row => row.id === added.id)!;
    expect(JSON.stringify((persisted.raw_values as Row).origin)).toContain("worker_report");
    const entry = await status(scope, t, "accepted");
    for (const value of [measure, dueOn]) expect(JSON.stringify(entry)).toContain(value);
    expect((await records(scope)).participation).toHaveLength(1);
  });

  it("4·5. 채택·이행·확인은 순서를 지키고 세 시각을 각각 보존한다", async () => {
    const scope = await seed();
    const link = await openLink();
    const t = await send(link);
    await status(scope, t, "received");
    expect([400, 409, 422]).toContain((await complete(scope, t)).status);
    at(1);
    ok(await accept(scope, t));
    await status(scope, t, "accepted");
    expect([400, 409, 422]).toContain((await confirm(t)).status);
    at(2);
    ok(await complete(scope, t));
    await status(scope, t, "action_done");
    expect(JSON.stringify(ok(await mine(t)))).toContain(result);
    expect((await records(scope)).participation).toHaveLength(1);
    at(3);
    ok(await confirm(t));
    const entry = await status(scope, t, "worker_confirmed");
    const stamps = [entry.acceptedAt ?? entry.accepted_at, entry.actionDoneAt ?? entry.action_done_at,
      entry.workerConfirmedAt ?? entry.worker_confirmed_at];
    expect(stamps.map(v => Date.parse(String(v)))).toEqual(times.slice(1).map(Date.parse));
  });

  it("5·8. 확인을 다시 해도 같은 제보 한 건이고 링크 만료 시점부터는 거절한다", async () => {
    const scope = await seed();
    const t = await flow(scope, await openLink());
    const evidence = () => [tables.ra_worker_reports, tables.ra_worker_report_events, tables.ra_participation];
    const confirmed = structuredClone(evidence());
    const checks = tables.ra_participation.filter(row => row.stage === "post_control_check");
    expect(checks).toHaveLength(1);
    expect(tables.ra_worker_report_events.filter(row => row.event_kind === "worker_confirmed")).toMatchObject([
      { report_id: t.reportId, participation_id: checks[0].id, occurred_at: checks[0].held_at },
    ]);
    vi.setSystemTime(Date.now() + 1000);
    expect(ok(await confirm(t)).reportId).toBe(t.reportId);
    expect(evidence()).toEqual(confirmed);

    const link = tables.ra_report_links.find(row => row.id === t.id)!;
    vi.setSystemTime(new Date(String(link.expires_at)));
    expect([401, 403, 404, 410]).toContain((await confirm(t)).status);
    expect(evidence()).toEqual(confirmed);
  });

  it("5. 파악은 제보 시각, 이행 후 확인은 작업자 확인 시각이다. 공유·교육은 그대로다", async () => {
    const scope = await seed();
    const shared = { ...scope, timing: "after", sharedAt: "2026-12-20", audience: "하역반", audienceCount: 3 };
    ok(await post("sharing", { ...shared, method: "posting" }));
    ok(await post("sharing", { ...shared, method: "safety_education", course: "hire", instructorRole: "반장" }));
    const before = await records(scope);
    expect(before.sharing).toHaveLength(2);
    expect(before.participation).toHaveLength(0);
    const rules = async () => (ok(await get("quality", scope)).findings as Row[]).map(f => f.ruleId);
    expect(await rules()).toContain("RQ-P01");
    const t = await flow(scope, await openLink(), false);
    const halfway = await records(scope);
    expect(halfway.sharing).toEqual(before.sharing);
    expect(halfway.participation).toMatchObject([{ stage: "hazard_identification", participant_count: 1 }]);
    expect(Date.parse(String(halfway.participation[0].held_at))).toBe(Date.parse(times[0]));
    expect(await rules()).not.toContain("RQ-P01");
    expect(await rules()).toContain("RQ-P02");
    at(3);
    ok(await confirm(t));
    const after = await records(scope);
    expect(after.sharing).toEqual(before.sharing);
    expect(after.participation).toHaveLength(2);
    expect(after.participation).toContainEqual(halfway.participation[0]);
    const checked = after.participation.find(p => p.stage === "post_control_check");
    expect(checked).toMatchObject({ participant_count: 1 });
    expect(Date.parse(String(checked!.held_at))).toBe(Date.parse(times[3]));
    // The two missing stages still matter; the last manual entry clears the warning.
    expect(await rules()).toContain("RQ-P02");
    for (const stage of ["risk_determination", "control_planning"]) {
      ok(await post("participation", { ...scope, stage, method: "interview", heldAt: "2026-12-22", participantCount: 1 }));
    }
    expect(await rules()).not.toContain("RQ-P02");
  });
});

async function standard(scope: Scope) {
  const { download } = ok(await post("standard-exports", { ...scope, siteName: site }));
  const bytes = mem.get((download as { url: string }).url);
  const { spec } = JSON.parse(new TextDecoder().decode(bytes)) as { spec: XlsxSpec };
  expect(spec.sheets.some(s => s.name === "5 참여 기록")).toBe(true);
  return spec.sheets;
}

describe("G2-1 실명과 출력 범위", { timeout: 30_000 }, () => {
  it("6. 일반 참여 API는 계속 실명·명부를 거절하고 받은 위험에서만 제보자를 식별한다", async () => {
    const scope = await seed();
    for (const key of ["participantNames", "rosterRef", "names"]) {
      const response = await post("participation", { ...scope, stage: "hazard_identification", method: "site_walkthrough",
        heldAt: "2026-12-22", participantCount: 1, [key]: [worker] });
      expect(response).toMatchObject({ status: 400, body: { code: "NAMES_NOT_ACCEPTED" } });
    }
    expect((await records(scope)).participation).toEqual([]);
    const link = await openLink();
    const t = await flow(scope, link);
    expect(JSON.stringify(await list(scope))).toContain(worker);
    expect(tables.ra_worker_reports).toHaveLength(1);
    expect(JSON.stringify(tables.ra_worker_reports[0])).toContain(worker);
    for (const [table, rows] of Object.entries(tables)) {
      if (table !== "ra_worker_reports") expect(JSON.stringify(rows), table).not.toContain(worker);
    }
    for (const path of ["records", "assessments", "quality", "actions"]) {
      expect(JSON.stringify(ok(await get(path, scope))), path).not.toContain(worker);
    }
    for (const body of [ok(await request("GET", participate + link.token)), ok(await mine(t))]) {
      expect(JSON.stringify(body)).not.toContain(worker);
    }
  });

  it("7. 관리자 표준 엑셀 5 참여 기록에만 이름과 실제 참여일이 두 행으로 들어간다", async () => {
    const scope = await seed();
    await flow(scope, await openLink());
    const sheets = await standard(scope);
    const rows = sheets.find(s => s.name === "5 참여 기록")!.rows!;
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ step: "유해ㆍ위험 요인 파악", date: "2026-12-22" }),
      expect.objectContaining({ step: "개선대책 이행 후 위험성이 허용 가능한 수준이 되었는지 확인", date: "2026-12-23" }),
    ]));
    for (const row of rows) {
      expect(JSON.stringify(row)).toContain(worker);
      expect(row.participants).toContain("1명");
    }
    expect(JSON.stringify(sheets.filter(s => s.name !== "5 참여 기록"))).not.toContain(worker);
  });

  it("6. 회의 검토안·확정본·전파본·교육·TBM에 위험은 실리고 실명은 빠진다", async () => {
    const scope = await seed();
    await flow(scope, await openLink());
    ok(await post("confirm", { ...scope, measuresCompletedOn: "2026-12-23", confirmedByName: "합성 확인자", overrideReason: "합성 시험" }));
    const engine = await localEngine();
    const render = engine.worker?.(mem);
    const snapshots: unknown[] = [];
    const run = render ?? fakeWorker(mem);
    vi.mocked(office.runOfficeJob).mockImplementation((_config, job) => {
      snapshots.push(job.args?.snapshot);
      return run(job);
    });
    try {
      for (const kind of ["pre", "final", "broadcast", "education", "tbm"]) {
        const day = "2026-12-23";
        const path = ["education", "tbm"].includes(kind) ? kind + "-exports" : "meeting-exports";
        const fields = kind === "education" ? { educationDate: day, course: "hire" } : kind === "tbm" ? { workDate: day } : { kind };
        const body = ok(await post(path, { ...scope, siteName: site, ...fields }));
        const snapshot = JSON.stringify(snapshots.at(-1));
        expect(snapshot, kind).toContain(description);
        expect(snapshot, kind).not.toContain(worker);
        expect(JSON.stringify(body), kind).not.toContain(worker);
        if (render) {
          const output = mem.get((body.download as { url: string }).url);
          const slides = await slideTexts(Buffer.from(output));
          expect(slides.join(""), kind).toContain(site);
          expect(slides.join("").replace(/\s/gu, ""), kind).not.toContain(worker);
        }
      }
      expect(snapshots).toHaveLength(5);
    } finally {
      engine.close?.();
    }
  }, 60_000);

  it("6. 같은 사업장의 공유 링크 응답에는 제보자의 이름이 없다", async () => {
    const scope = await seed();
    await flow(scope, await openLink());
    const sessionId = randomUUID(), workerId = randomUUID(), workpackId = randomUUID();
    const tenant = { organization_id: a.organizationId, site_id: a.siteId };
    const recipient = { workerId, displayName: "가상 수신자", languageCode: "ko" };
    tables.workpack_share_sessions = [{
      ...tenant, id: sessionId, workpack_id: workpackId, share_scope: "invited", status: "active",
      recipients_snapshot: [{ ...recipient, role: "viewer", workerSnapshot: recipient }],
      access_policy: { anonymousAllowed: false, manualLanguageSwitchAllowed: true, requireKnownWorkerSnapshot: true },
      expires_at: "2099-01-01T00:00:00Z", created_by: owner, created_at: times[3],
    }];
    const row = (await assessments(scope)).find(r => JSON.stringify(r).includes(description))!;
    const fields = row.fields as Row;
    tables.workpacks = [{ ...tenant, id: workpackId, question: "하역반 공지", deliverables: {
      riskAssessmentDraft: Object.values(fields).join(" "), tbmBriefing: measure, kakaoMessage: "안전 확인",
    } }];
    const { GET } = await import("@/app/api/share-sessions/[sessionId]/route");
    const response = await GET(new NextRequest("http://localhost/api/share-sessions/" + sessionId + "?workerId=" + workerId,
      { headers: { "x-forwarded-for": ip } }), { params: Promise.resolve({ sessionId }) });
    expect(response.status).toBe(200);
    const body = JSON.stringify(await response.json());
    expect(body).toContain(description);
    expect(body).not.toContain(worker);
  });

  it("9. 짧은 제보 처리 전후 로그인 전 견본·기존 회차 편집·표준 엑셀 배치를 유지한다", async () => {
    const sample = () => runSampleCheck("2026-11-25");
    const baseline = JSON.parse(readFileSync(new URL("../fixtures/risk-v0/sample-check.snapshot.json", import.meta.url), "utf8"));
    expect(sample()).toMatchObject(baseline);
    const sampleRows = sampleWorkbookRows(sample());
    const existing = await seed();
    const [old] = await assessments(existing);
    const before = await standard(existing);
    const beforeRecords = await records(existing);
    const next = { ...a, siteId: randomUUID() };
    tables.sites.push({ id: next.siteId, organization_id: a.organizationId, name: "두 번째 현장" });
    const current = await seed(next);
    await flow(current, await openLink(next));
    expect(sample()).toMatchObject(baseline);
    expect(sampleWorkbookRows(sample())).toEqual(sampleRows);
    expect(await assessments(existing)).toEqual([old]);
    expect(await records(existing)).toEqual(beforeRecords);
    const after = await standard(existing);
    // origin/master also stamps the download day on the cover, so check only that cell separately.
    for (const [sheets, day] of [[before, "2026-12-22"], [after, "2026-12-23"]] as const) {
      const cover = sheets.find(s => s.name === "0 표지·결재");
      const basis = cover?.headerRows?.find(row => row[0] === "데이터 기준시점");
      expect(basis?.[1]).toBe(day);
      basis![1] = null;
    }
    expect(after).toEqual(before);
    ok(await request("PATCH", ledger + "assessments/" + old.id, { ...existing, fields: { owner: "정비반" } }, manager));
    expect(await assessments(existing)).toMatchObject([{ id: old.id, fields: { owner: "정비반", hazard: "선반 낙하" } }]);
  });
});

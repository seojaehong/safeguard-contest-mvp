/// <reference types="vite/client" />
// QA-Spec G2-1. Route requests run in-process. Only login, PostgREST and Office I/O are synthetic.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { getRouteMatcher } from "next/dist/shared/lib/router/utils/route-matcher";
import { getRouteRegex } from "next/dist/shared/lib/router/utils/route-regex";
import { chromium } from "playwright";
import { build } from "vite";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import * as admin from "@/lib/supabase-admin";
import { PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";
import * as files from "@/lib/risk-v0/file-store";
import * as office from "@/lib/risk-v0/office-worker-client";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import { runSampleCheck, sampleWorkbookRows } from "@/lib/risk-v0/sample-trial";
import { fakeWorker } from "../helpers/risk-ledger-fakes";
import { workerReportRpc } from "../helpers/worker-report-rpc";
import { localEngine, slideTexts } from "./helpers/launch-ux-d2-engine";
import { label, site } from "./helpers/launch-ux-d-page";

type Row = Record<string, unknown>;
type Site = { organizationId: string; siteId: string };
type Scope = Site & { cycleId: string };
type Invitation = { id: string; token: string };
type Session = { cookie: string; linkId: string };
type Link = Invitation & { session: Session; taskKey: string };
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
const origin = "http://localhost";
const participate = "/api/risk-v0/participate";
let ipIndex = 0;
const nextIp = () => "192.0.2." + (++ipIndex);
let ip: string;
let mem: files.MemoryRiskFileStore;
let tables: Record<string, Row[]>;
let failReportReads: boolean;
let rpc: ReturnType<typeof workerReportRpc>;
const writes: string[] = [];

// Like tests/helpers/hazard-reference-server, exercise the SDK against an isolated transport.
// Table requests use generic filters. Report decisions go through the 029 and 031 RPCs.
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
  if (column === "expires_at" && filter.startsWith("lt.")) return Date.parse(String(value)) < Date.parse(arg);
  if (column === "expires_at" && filter.startsWith("lte.")) return Date.parse(String(value)) <= Date.parse(arg);
  throw new Error("Unhandled fixture filter " + column + "." + filter);
}

async function postgrest(input: RequestInfo | URL, init?: RequestInit) {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (req.method !== "GET" && req.method !== "HEAD") writes.push(req.method + " " + url.pathname);
  if (req.method === "POST" && url.pathname.startsWith("/rest/v1/rpc/")) {
    return rpc(url.pathname, await req.json());
  }
  if (req.method === "GET" && url.pathname === "/rest/v1/safeclaw_hazard_library") return Response.json([]);
  const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/u)?.[1];
  if (!table || !(table in tables || table.startsWith("ra_"))) throw new Error("Unexpected fixture path " + url.pathname);
  const read = req.method === "GET" || req.method === "HEAD";
  if (failReportReads && table === "ra_worker_reports" && read) {
    return Response.json({ code: "REPORT_READ_FAILED", message: "Fixture read error" }, { status: 400 });
  }
  const rows = tables[table] ??= [];
  const q = url.searchParams;
  // The conflict target of an event upsert is not a row filter.
  const filters = [...q].filter(([k]) => !["select", "order", "limit", "offset", "columns"].includes(k)
    && !(req.method === "POST" && k === "on_conflict"));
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
  } else if (req.method === "DELETE" && table === "ra_report_sessions" && q.has("expires_at")) {
    tables[table] = rows.filter(row => !data.includes(row));
    return new Response(null, { status: 204 });
  } else if (req.method === "PATCH") {
    const patch: Row = await req.json();
    data.forEach(row => Object.assign(row, patch, { updated_at: now }));
  } else if (!read) throw new Error("Unexpected fixture method " + req.method);
  if (table === "ra_cycles" && q.get("order")?.startsWith("created_at.desc")) {
    data.sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at))
      || String(a.id).localeCompare(String(b.id)));
  }
  // PostgREST caps rows per response, but an exact count covers all matching rows.
  const total = data.length;
  const offset = Number(q.get("offset"));
  data = data.slice(offset, offset + Math.min(1000, Number(q.get("limit") ?? 1000)));
  const headers = new Headers();
  if (read && req.headers.get("prefer")?.includes("count=exact")) {
    const range = data.length ? `${offset}-${offset + data.length - 1}` : "*";
    headers.set("content-range", `${range}/${total}`);
  }
  if (req.method === "HEAD") return new Response(null, { headers });
  const select = q.get("select");
  if (select && select !== "*") data = data.map(row => Object.fromEntries(select.split(",").map(k => [k, row[k] ?? null])));
  if (req.headers.get("accept")?.includes("vnd.pgrst.object")) {
    if (data.length !== 1) return Response.json({ code: "PGRST116", details: "The result contains " + data.length + " rows" }, { status: 406 });
    return Response.json(data[0]);
  }
  return Response.json(data, { headers });
}

beforeEach(() => {
  at(0);
  ip = nextIp();
  failReportReads = false;
  writes.length = 0;
  tables = {
    organizations: [], sites: [], processing_agreements: [], ra_report_links: [], ra_worker_reports: [],
    ra_worker_report_events: [], ra_assessments: [], ra_actions: [], ra_action_events: [], ra_participation: [], ra_scales: [],
  };
  rpc = workerReportRpc(tables, report => tables.ra_report_links.some(link =>
    link.id === report.link_id && link.organization_id === report.organization_id && link.site_id === report.site_id
    && link.revoked_at == null && Date.parse(String(link.expires_at)) > Date.now()));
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

type Options = Partial<Session> & { bearer?: string; ip?: string; receipt?: string; origin?: string; contentType?: string };
async function request(method: string, path: string, body?: Row, opt: Options = {}) {
  const headers = new Headers({ "content-type": opt.contentType ?? "application/json", "x-forwarded-for": opt.ip ?? ip });
  if (opt.origin) headers.set("origin", opt.origin);
  if (opt.cookie) headers.set("cookie", opt.cookie);
  if (opt.linkId) headers.set("x-report-link", opt.linkId);
  if (opt.bearer) headers.set("authorization", "Bearer " + opt.bearer);
  if (opt.receipt) headers.set("x-report-receipt", opt.receipt);
  const req = new NextRequest(origin + path, { method, headers, body: body && JSON.stringify(body) });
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
  const token = body.token ?? link.token ?? String(body.url ?? link.url ?? "").split("/participate#")[1];
  const id = link.id ?? body.linkId;
  expect(token, "participation token").toEqual(expect.stringMatching(/^\S+$/u));
  expect(id, "revocable link ID").toEqual(expect.any(String));
  return { token: token as string, id: id as string, expiresAt: link.expiresAt };
}
const exchange = (token: string, options: Options = {}) =>
  request("POST", participate + "/session", { token }, { origin, ...options });
async function openSession(link: Invitation, caller = ip): Promise<Session> {
  const response = await exchange(link.token, { ip: caller });
  expect(response.status).toBe(201);
  expect(response.body.linkId).toBe(link.id);
  const lifetime = Date.parse(String(response.body.expiresAt)) - Date.now();
  expect(lifetime).toBeGreaterThan(0);
  expect(lifetime).toBeLessThanOrEqual(3_600_000);
  const header = response.headers.get("set-cookie") ?? "";
  const cookie = header.split(";")[0];
  expect(cookie).toMatch(/^safeclaw-participate=ps_[^;\s]+$/u);
  expect(cookie).not.toContain(link.token);
  const attributes = header.toLowerCase().split(/;\s*/u);
  expect(attributes).toEqual(expect.arrayContaining(["httponly", "secure", "samesite=strict", "path=" + participate]));
  const maxAge = Number(attributes.find(a => a.startsWith("max-age="))?.split("=")[1]);
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(3600);
  return { cookie, linkId: link.id };
}
const tasks = (session: Session, caller = ip) => request("GET", participate, undefined, { ...session, ip: caller });
async function openLink(s: Site = a, caller = ip): Promise<Link> {
  const link = await issue(s);
  const session = await openSession(link, caller);
  const body = ok(await tasks(session, caller));
  expect(body.tasks).toEqual([expect.objectContaining({ label: task })]);
  const taskKey = (body.tasks as { key: string }[])[0].key;
  expect(taskKey).toBeTruthy();
  return { ...link, session, taskKey };
}

function payload(link: Link, extra: Row = {}) {
  return { taskKey: link.taskKey, reportKind: "hazard", workerName: worker, description, requestId: randomUUID(), ...extra };
}
const submit = (link: Link, body = payload(link), caller = ip) =>
  request("POST", participate + "/reports", body, { ...link.session, ip: caller });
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
  request("GET", participate + "/mine?reportId=" + t.reportId, undefined, { ...t.session, receipt });
const history = (t: Ticket, receipt = t.receipt) =>
  request("POST", participate + "/mine", { tickets: [{ reportId: t.reportId, receipt }] }, t.session);
async function decision(fn: string, path: string, body: Row, options: Options) {
  const start = writes.length;
  const res = await request("POST", path, body, options);
  if (res.status >= 200 && res.status < 300) {
    expect(writes.slice(start), res.route).toEqual(["POST /rest/v1/rpc/" + fn]);
  }
  return res;
}
const confirm = (t: Ticket, receipt = t.receipt) =>
  decision("ra_confirm_worker_report", participate + "/responses", { reportId: t.reportId, response: "confirmed" }, { ...t.session, receipt });
const stillDangerous = (t: Ticket, receipt = t.receipt) =>
  decision("ra_reject_worker_report_result", participate + "/responses", { reportId: t.reportId, response: "still_dangerous" }, { ...t.session, receipt });
const accept = (scope: Scope, t: Ticket, hazard?: string) =>
  decision("ra_accept_worker_report", ledger + "worker-reports/" + t.reportId, { ...scope, action: "accept", measure, dueOn, hazard }, manager);
const dismiss = (scope: Site, t: Ticket, reason?: string) =>
  decision("ra_dismiss_worker_report", ledger + "worker-reports/" + t.reportId, { ...scope, action: "dismiss", reason }, manager);
const complete = (scope: Scope, t: Ticket) =>
  decision("ra_complete_worker_report", ledger + "worker-reports/" + t.reportId, { ...scope, action: "action_done", publicResult: result }, manager);

async function status(scope: Scope, t: Ticket, expected: string) {
  const entry = (await list(scope)).find(row => row.id === t.reportId);
  expect(entry).toMatchObject({ status: expected });
  const view = ok(await mine(t));
  expect(JSON.stringify(view)).toContain(t.reportId);
  expect(JSON.stringify(view)).toContain('"' + expected + '"');
  expect(JSON.stringify(view)).not.toContain(worker);
  return entry!;
}
// Each later visit is more than one hour after the previous one. Keep the original receipt.
async function revisit(t: Ticket, index: number) {
  at(index);
  t.session = await openSession(t);
}
async function flow(scope: Scope, link: Link, check = true) {
  at(0);
  const t = await send(link);
  await status(scope, t, "received");
  await revisit(t, 1);
  ok(await accept(scope, t));
  await status(scope, t, "accepted");
  await revisit(t, 2);
  ok(await complete(scope, t));
  await status(scope, t, "action_done");
  if (check) {
    await revisit(t, 3);
    ok(await confirm(t));
    await status(scope, t, "worker_confirmed");
  }
  return t;
}

describe("G2-1 참여 링크와 사진 없는 위험 접수", { timeout: 30_000 }, () => {
  it("1. 로그인 없이 유효하지 않은 링크로 작업 목록과 접수를 열지 않는다", async () => {
    await seed();
    const link = await openLink();
    const invalid = await exchange("pl_" + "0".repeat(64));
    expect(invalid.status).toBe(404);
    expect(invalid.headers.has("set-cookie")).toBe(false);
    const missing = { linkId: link.id };
    const view = await request("GET", participate, undefined, missing);
    const report = await request("POST", participate + "/reports", payload(link), missing);
    for (const res of [view, report]) expect(res).toMatchObject({ status: 401, body: { code: "SESSION_REQUIRED" } });
    for (const res of [invalid, view, report]) {
      expect(res.body).not.toHaveProperty("tasks");
      expect(res.body).not.toHaveProperty("receipt");
    }
    expect(await list(a)).toEqual([]);
  });

  it("1. 유효한 토큰도 다른 출처나 JSON 이외의 본문으로는 세션을 발급하지 않는다", async () => {
    await seed();
    const link = await issue();
    const foreign = await exchange(link.token, { origin: "https://other.invalid" });
    const plain = await exchange(link.token, { contentType: "text/plain" });
    expect(foreign).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    expect(plain).toMatchObject({ status: 415, body: { code: "UNSUPPORTED_MEDIA_TYPE" } });
    for (const res of [foreign, plain]) {
      expect(res.headers.has("set-cookie")).toBe(false);
      expect(res.body).not.toHaveProperty("linkId");
    }
    ok(await tasks(await openSession(link)));
  });

  it("1. 옛 토큰 경로의 작업 목록·접수·조회·확인 API는 모두 404다", async () => {
    const scope = await seed();
    const link = await openLink();
    const old = participate + "/" + link.token;
    const retired = {
      tasks: await request("GET", old),
      reports: await request("POST", old + "/reports", payload(link)),
      mine: await request("GET", old + "/mine?reportId=" + randomUUID()),
      responses: await request("POST", old + "/responses", { reportId: randomUUID(), response: "confirmed" }),
    };
    for (const res of Object.values(retired)) {
      expect(res.body).not.toHaveProperty("tasks");
      expect(res.body).not.toHaveProperty("receipt");
    }
    expect(await list(scope)).toEqual([]);
    expect(Object.fromEntries(Object.entries(retired).map(([name, res]) => [name, res.status]))).toEqual({
      tasks: 404, reports: 404, mine: 404, responses: 404,
    });
  });

  it("1. 참여 링크는 발급 후 90일 동안 열리고 만료 시각부터 새 세션을 발급하지 않는다", async () => {
    await seed();
    const expires = Date.now() + 90 * 86_400_000;
    const link = await issue();
    const expected = new Date(expires).toISOString();
    expect(link.expiresAt).toBe(expected);
    expect(tables.ra_report_links.find(row => row.id === link.id)?.expires_at).toBe(expected);

    vi.setSystemTime(expires - 1);
    const session = await openSession(link);
    expect(ok(await tasks(session)).tasks).toEqual([expect.objectContaining({ label: task })]);
    vi.setSystemTime(expires);
    const expired = await exchange(link.token);
    expect(expired.status).toBe(404);
    expect(expired.headers.has("set-cookie")).toBe(false);
  });

  it("1. 세션이 만료되면 다시 열어야 하며 새 세션으로 기존 접수값을 쓸 수 있다", async () => {
    const scope = await seed();
    const t = await send(await openLink());
    await status(scope, t, "received");
    vi.setSystemTime(Date.now() + 3_600_000);
    expect(await mine(t)).toMatchObject({ status: 401, body: { code: "SESSION_REQUIRED" } });
    const renewed = await openSession(t);
    expect(renewed.cookie).not.toBe(t.session.cookie);
    await status(scope, { ...t, session: renewed }, "received");
  });

  it("1. 해당 사업장 작업만 열고 원장·다른 사업장에는 접근하지 못한다", async () => {
    const scope = await seed();
    const sibling = { ...a, siteId: randomUUID() };
    tables.sites.push({ id: sibling.siteId, name: "별관", organization_id: a.organizationId });
    const other = await seed(sibling, otherTask);
    const link = await openLink();
    const publicView = ok(await tasks(link.session));
    for (const hidden of ["선반 낙하", otherTask, scope.cycleId, "고정띠 확인", owner]) expect(JSON.stringify(publicView)).not.toContain(hidden);
    for (const path of ["assessments", "records", "worker-reports"]) {
      ok(await get(path, scope));
      const denied = await request("GET", ledger + path + "?" + new URLSearchParams(scope), undefined, { bearer: link.token });
      expect([401, 403]).toContain(denied.status);
    }
    const foreign = await get("worker-reports", b);
    expect([403, 404]).toContain(foreign.status);
    const otherLink = await issue(sibling);
    const otherTasks = ok(await tasks(await openSession(otherLink))).tasks as Row[];
    expect(otherTasks).toEqual([expect.objectContaining({ label: otherTask })]);
    for (const linkId of [undefined, otherLink.id]) {
      const wrong = { cookie: link.session.cookie, linkId };
      const view = await request("GET", participate, undefined, wrong);
      const report = await request("POST", participate + "/reports", payload(link), wrong);
      for (const res of [view, report]) {
        expect(res).toMatchObject({ status: 401, body: { code: "SESSION_REQUIRED" } });
        expect(res.body).not.toHaveProperty("tasks");
        expect(res.body).not.toHaveProperty("receipt");
      }
    }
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
    ok(await tasks(t.session));
    ok(await request("DELETE", ledger + "report-links/" + link.id + "?" + new URLSearchParams(a), a, manager));
    for (const res of [await tasks(t.session), await submit(t), await mine(t), await confirm(t), await exchange(link.token)]) {
      expect(res.status, res.route).toBe(404);
      expect(res.headers.has("set-cookie")).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain(description);
    }
    expect(await list(scope)).toMatchObject([{ status: "action_done" }]);
  });

  it("2. 동일 요청 식별값은 한 건, 같은 내용의 새 식별값은 별도 제보다", async () => {
    const scope = await seed();
    const link = await openLink();
    const body = payload(link);
    const first = ok(await submit(link, body));
    const saved = structuredClone(tables.ra_worker_reports);
    expect(saved).toMatchObject([{ id: first.reportId, request_id: body.requestId, status: "received" }]);
    const retry = await submit(link, body);
    expect([200, 201, 204, 409]).toContain(retry.status);
    expect(await list(scope)).toMatchObject([{ id: first.reportId, status: "received" }]);
    expect(tables.ra_worker_reports).toEqual(saved);
    const anotherSession = await openSession(link);
    const renewedRetry = await submit({ ...link, session: anotherSession }, body);
    for (const res of [retry, renewedRetry]) {
      if (res.status === 409) {
        expect(res.body.code).toBe("REPORT_CONFLICT");
        expect(res.body).not.toHaveProperty("receipt");
      } else {
        expect(ok(res)).toMatchObject({ reportId: first.reportId, status: "received" });
      }
    }
    expect(tables.ra_worker_reports).toEqual(saved);
    expect(await list(scope)).toMatchObject([{ id: first.reportId, status: "received" }]);
    const next = await send(link);
    expect(next.reportId).not.toBe(first.reportId);
    expect(await list(scope)).toHaveLength(2);
  });

  async function workerPage(link: Invitation, dropReplyAt?: number) {
    const bundle = await build({
      configFile: false, envDir: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: { write: false, lib: { entry: resolve("tests/helpers/worker-report-page.ts"), name: "Form", formats: ["iife"] } },
    });
    const output = Array.isArray(bundle) ? bundle[0] : bundle;
    const js = "output" in output && output.output.find(part => part.type === "chunk");
    if (!js) throw new Error("Missing worker report form bundle");
    const attempts: { requestId: unknown; receipt: string; reportId: unknown }[] = [];
    const browser = await chromium.launch();
    onTestFinished(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/participate") return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/form.js"></script>' });
      if (url.pathname === "/form.js") return route.fulfill({ contentType: "application/javascript", body: js.code });
      if (!url.pathname.startsWith(participate)) return route.abort();
      const headers = await req.allHeaders();
      const body: Row | undefined = req.postData() ? req.postDataJSON() : undefined;
      const receipt = headers["x-report-receipt"];
      const res = await request(req.method(), url.pathname + url.search, body, {
        origin: headers.origin, cookie: headers.cookie, linkId: headers["x-report-link"], receipt,
      });
      if (url.pathname === participate + "/reports") {
        attempts.push({ requestId: body?.requestId, receipt, reportId: res.body.reportId });
        // Drop the selected reply only after the in-process route has persisted the report.
        if (attempts.length === dropReplyAt) return route.abort();
      }
      return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), json: res.body });
    });
    const submitForm = async (text = description) => {
      await page.getByLabel("이름", { exact: true }).fill(worker);
      await page.getByRole("combobox", { name: /작업/ }).selectOption({ label: task });
      await page.getByLabel("어떤 위험").fill(text);
      await page.getByRole("button", { name: "보내기", exact: true }).click();
    };
    const visit = async (target: Invitation) => {
      await page.goto("about:blank");
      await page.goto(origin + "/participate#" + target.token);
      await page.getByRole("combobox", { name: /작업/ }).waitFor();
    };
    const forget = page.getByRole("button", { name: "이 기기에서 내역 지우기", exact: true });
    const stored = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)
      .filter(([name]) => name.startsWith("safeclaw:report:"))
      .map(([name, value]) => [name, name.endsWith(":pending") ? JSON.parse(value) as unknown : value])));
    await visit(link);
    return { page, submitForm, attempts, visit, forget, stored };
  }

  it("2. 접수 직후 응답이 끊겨 화면을 다시 열어도 같은 요청 번호와 접수증으로 한 건만 남긴다", async () => {
    const scope = await seed();
    const link = await issue();
    const { page, submitForm, attempts } = await workerPage(link, 1);
    await submitForm();
    await page.getByRole("alert").waitFor();
    expect(attempts).toEqual([{ requestId: expect.any(String), receipt: expect.stringMatching(/^pr_[a-f0-9]{64}$/u), reportId: expect.any(String) }]);
    const [first] = attempts;
    expect(tables.ra_worker_reports).toMatchObject([{ id: first.reportId, request_id: first.requestId }]);
    at(1);
    await page.reload();
    await submitForm();
    await page.getByText("접수했어요", { exact: true }).waitFor();
    expect(attempts).toEqual([first, first]);
    expect(await list(scope)).toMatchObject([{ id: first.reportId, status: "received", description }]);
    expect(tables.ra_worker_report_events).toMatchObject([{ report_id: first.reportId, event_kind: "received" }]);
  }, 60_000);

  it("2. 이 기기에서 내역을 지우면 이 링크의 접수증과 재시도 값만 사라지고 다른 링크와 서버 기록은 남는다", async () => {
    const scope = await seed();
    const other = await issue();
    const link = await issue();
    const { page, submitForm, attempts, visit, forget, stored } = await workerPage(other, 4);
    const articles = page.getByRole("article");
    await submitForm("다른 링크의 위험");
    await articles.getByText(/다른 링크의 위험/).waitFor();
    const keep = await stored();
    expect(keep).toEqual({ [`safeclaw:report:${other.id}:${attempts[0].reportId}`]: attempts[0].receipt });

    await visit(link);
    await submitForm();
    await articles.getByText(/발판 깨짐/).waitFor();
    await submitForm("통로 물기");
    await articles.getByText(/통로 물기/).waitFor();
    await submitForm("난간 파손");
    await page.getByRole("alert").waitFor();
    expect(await articles.count()).toBe(2);
    const [, first, second, pending] = attempts;
    const key = "safeclaw:report:" + link.id;
    expect(await stored()).toEqual({
      ...keep, [key + ":" + first.reportId]: first.receipt, [key + ":" + second.reportId]: second.receipt,
      [key + ":pending"]: { requestId: pending.requestId, receipt: pending.receipt },
    });
    const before = await list(scope);
    expect(before).toHaveLength(4);
    await forget.click();
    expect(await articles.count()).toBe(0);
    expect(await stored()).toEqual(keep);
    expect(await list(scope)).toEqual(before);

    // A later submission in the same tab must not retry the previous worker's request.
    await submitForm("다음 작업자의 위험");
    await articles.getByText(/다음 작업자의 위험/).waitFor();
    expect(attempts[4].requestId).not.toBe(pending.requestId);
    expect(attempts[4].receipt).not.toBe(pending.receipt);
    await page.getByRole("button", { name: "결과 새로고침" }).click();
    await page.waitForLoadState("networkidle");
    expect(await articles.count()).toBe(1);
    await page.reload();
    await articles.getByText(/다음 작업자의 위험/).waitFor();
    expect(await articles.count()).toBe(1);
    await forget.click();
    await page.reload({ waitUntil: "networkidle" });
    expect(await page.getByRole("combobox", { name: /작업/ }).isVisible()).toBe(true);
    expect(await articles.count()).toBe(0);
    expect(await stored()).toEqual(keep);
    await visit(other);
    await articles.getByText(/다른 링크의 위험/).waitFor();
    expect(await articles.count()).toBe(1);
    expect(await list(scope)).toEqual(expect.arrayContaining(before));
  }, 60_000);

  it("2. 이전 버전에서 한 목록으로 저장한 접수증도 지우고 같은 링크를 다시 열어도 제보가 나타나지 않는다", async () => {
    const scope = await seed();
    const ticket = await send(await openLink());
    const { page, forget, stored } = await workerPage(ticket);
    await page.evaluate(({ key, reportId, receipt }) => {
      localStorage.setItem(key, JSON.stringify([{ reportId, receipt }]));
    }, { key: "safeclaw:report:" + ticket.id, reportId: ticket.reportId, receipt: ticket.receipt });
    await page.reload();
    const articles = page.getByRole("article");
    await articles.getByText(/발판 깨짐/).waitFor();
    await forget.click();
    expect(await articles.count()).toBe(0);
    expect.soft(Object.keys(await stored())).toEqual([]);
    await page.reload({ waitUntil: "networkidle" });
    expect(await page.getByRole("combobox", { name: /작업/ }).isVisible()).toBe(true);
    expect(await list(scope)).toMatchObject([{ id: ticket.reportId, description, status: "received" }]);
    expect(await articles.allTextContents()).toEqual([]);
  }, 60_000);

  it("2. 첫 접수 응답이 끊겨 재시도 값만 남아도 이 기기에서 내역을 지울 수 있다", async () => {
    const scope = await seed();
    const link = await issue();
    const { page, submitForm, attempts, forget, stored } = await workerPage(link, 1);
    await submitForm();
    await page.getByRole("alert").waitFor();
    expect(await stored()).toEqual({
      ["safeclaw:report:" + link.id + ":pending"]: { requestId: attempts[0].requestId, receipt: attempts[0].receipt },
    });
    expect(await forget.isVisible(), "재시도 값이 저장된 기기에서 내역 지우기").toBe(true);
    await forget.click();
    expect(await stored()).toEqual({});
    expect(await list(scope)).toMatchObject([{ id: attempts[0].reportId, description, status: "received" }]);
  }, 60_000);

  it("2. 내역을 지우기 전에 요청한 결과가 늦게 와도 앞사람의 제보가 다시 보이지 않는다", async () => {
    const scope = await seed();
    const { page, submitForm, forget, stored } = await workerPage(await issue());
    await submitForm();
    const articles = page.getByRole("article");
    await articles.getByText(/발판 깨짐/).waitFor();
    const history = /\/participate\/mine(?:\?|$)/u;
    const release = Promise.withResolvers<void>();
    await page.route(history, async route => {
      await release.promise;
      await route.fallback();
    }, { times: 1 });
    const reading = page.waitForRequest(history);
    await page.getByRole("button", { name: "결과 새로고침" }).click();
    const req = await reading;
    // A form may also serialize these actions by disabling the button during refresh.
    const enabled = await forget.isEnabled();
    try {
      if (enabled) {
        await forget.click();
        expect(await articles.count()).toBe(0);
      }
    } finally {
      release.resolve();
    }
    const response = await req.response();
    if (response) {
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ reports: [{ description }] });
    }
    await page.waitForLoadState("networkidle");
    if (!enabled) await forget.click();
    expect(await stored()).toEqual({});
    expect(await list(scope)).toMatchObject([{ description, status: "received" }]);
    expect(await articles.allTextContents()).toEqual([]);
  }, 60_000);

  it.each([
    ["이름 누락", { workerName: undefined }], ["빈 이름", { workerName: "" }],
    ["공백 이름", { workerName: "  \t　" }], ["이름 상한 초과", { workerName: "김".repeat(2048) }],
    ["빈 설명", { description: "   " }], ["설명 상한 초과", { description: "가".repeat(8192) }],
    ["익명과 실명 동시 전송", { anonymous: true }],
    ["미등록 제보 종류", { reportKind: "other" }],
  ] as const)("3. %s 거절 뒤 짧은 정상 제보만 저장한다", async (_, invalid) => {
    const scope = await seed();
    const link = await openLink();
    const res = await submit(link, payload(link, invalid));
    expect([400, 422]).toContain(res.status);
    expect(await list(scope)).toEqual([]);
    await send(link, { workerName: "이솔", description: "물기" });
    expect(await list(scope)).toMatchObject([{ description: "물기" }]);
  });

  it.each([
    ["실명 자기소개", worker, "저는 김합성입니다. 발판 깨짐", "하역장 발판 파손으로 넘어질 위험"],
    ["제보자 지칭", worker, "제보자: 김합성. 발판 깨짐", "하역장 발판 파손으로 넘어질 위험"],
    ["짧은 이름 자기소개", "하나", "저는 하나입니다. 발판 깨짐", "하역장 발판 파손으로 넘어질 위험"],
    ["익명 자기소개", null, "저는 김합성입니다. 발판 깨짐", "하역장 발판 파손으로 넘어질 위험"],
    ["수량과 겹치는 이름", "하나", "안전모 하나 부족", "안전모 한 개 부족"],
    ["작업대 설명과 겹치는 이름", worker, "김합성의 작업대 발판 깨짐", "작업대 발판 깨짐으로 추락 위험"],
  ] as const)("3·4·6. %s도 원문으로 접수하고 평가표와 엑셀에는 관리자가 고친 위험만 싣는다", async (_, name, sentence, hazard) => {
    const scope = await seed();
    const anonymous = name === null;
    const t = await send(await openLink(), { anonymous, workerName: name ?? undefined, description: sentence });
    const report = { id: t.reportId, anonymous, workerName: name, description: sentence };
    expect(await list(scope)).toMatchObject([{ ...report, status: "received" }]);
    ok(await accept(scope, t, hazard));
    expect(await list(scope)).toMatchObject([{ ...report, status: "accepted" }]);

    const hidden = name ?? worker;
    const rows = await assessments(scope);
    expect(rows).toHaveLength(2);
    expect(rows.find(row => (row.fields as Row).hazard === hazard)).toMatchObject({ fields: { task, controlMeasure: measure } });
    expect(JSON.stringify(rows)).not.toContain(sentence);
    expect(JSON.stringify(rows)).not.toContain(hidden);
    const sheets = await standard(scope);
    for (const title of ["2 사전조사", "3 위험성평가표"]) {
      expect(sheets.find(s => s.name === title)?.rows, title).toContainEqual(expect.objectContaining({ hazard }));
    }
    for (const sheet of sheets) {
      expect(JSON.stringify(sheet), sheet.name).not.toContain(sentence);
      if (sheet.name !== "5 참여 기록" || anonymous) expect(JSON.stringify(sheet), sheet.name).not.toContain(hidden);
    }
    const participation = sheets.find(s => s.name === "5 참여 기록")!.rows;
    expect(participation).toMatchObject([{ participants: expect.stringContaining(name ?? "익명 참여") }]);
  });

  it("4·6·8. 수락 뒤에도 본인 접수증으로만 단건·목록에서 원문을 읽고 이름 칸과 수정문은 받지 않는다", async () => {
    const scope = await seed();
    const sentence = "제보자: 김합성. 발판 깨짐";
    const t = await send(await openLink(), { workerName: worker, description: sentence });
    const other = await send(t, { workerName: "정가상", description: "바닥 물기" });
    const hazard = "하역장 발판 파손으로 넘어질 위험";
    ok(await accept(scope, t, hazard));
    for (const res of [await mine(t), await history(t)]) {
      const body = ok(res);
      expect(body).toMatchObject({ reports: [{ id: t.reportId, status: "accepted", description: sentence }] });
      const [report] = body.reports as Row[];
      expect(report, res.route).not.toHaveProperty("workerName");
      expect(report, res.route).not.toHaveProperty("worker_name");
      expect(JSON.stringify(body), res.route).not.toContain(hazard);
      expect(JSON.stringify(body).replace(sentence, ""), res.route).not.toContain(worker);
    }
    for (const receipt of ["", other.receipt]) {
      const denied = await mine(t, receipt);
      expect(denied.status).toBe(404);
      expect(JSON.stringify(denied.body)).not.toContain(sentence);
      expect(ok(await history(t, receipt))).toEqual({ reports: [] });
    }
  });

  it("4. 수정하지 않으면 이름과 겹치는 수량 표현도 평가표와 엑셀에 그대로 쓴다", async () => {
    const scope = await seed();
    const sentence = "안전모 하나 부족";
    const t = await send(await openLink(), { workerName: "하나", description: sentence });
    ok(await accept(scope, t));
    expect(await assessments(scope)).toContainEqual(expect.objectContaining({ fields: expect.objectContaining({ hazard: sentence }) }));
    const sheets = await standard(scope);
    for (const title of ["2 사전조사", "3 위험성평가표"]) {
      expect(sheets.find(s => s.name === title)?.rows, title).toContainEqual(expect.objectContaining({ hazard: sentence }));
    }
  });

  it.each([
    ["하나", "하역장 발판 파손"], [worker, "안전모 하나 부족"],
  ])("4·6. 수정이 없으면 원문을 쓰고 이름 칸의 %s는 작업자 응답과 평가표에 넣지 않는다", async (name, sentence) => {
    const scope = await seed();
    const t = await send(await openLink(), { workerName: name, description: sentence });
    expect(JSON.stringify(ok(await tasks(t.session))), "작업 목록").not.toContain(name);
    async function checkReplies(state: string) {
      for (const res of [await mine(t), await history(t)]) {
        expect(ok(res)).toMatchObject({ reports: [{ id: t.reportId, status: state }] });
        expect(JSON.stringify(res.body), res.route + " " + state).not.toContain(name);
      }
    }
    await checkReplies("received");
    ok(await accept(scope, t));
    await checkReplies("accepted");
    ok(await complete(scope, t));
    await checkReplies("action_done");
    expect(JSON.stringify(ok(await confirm(t))), "확인 응답").not.toContain(name);
    await checkReplies("worker_confirmed");
    const rows = await assessments(scope);
    expect(rows).toContainEqual(expect.objectContaining({ fields: expect.objectContaining({ hazard: sentence }) }));
    expect(JSON.stringify(rows)).not.toContain(name);
    const sheets = await standard(scope);
    expect(sheets.find(s => s.name === "3 위험성평가표")?.rows).toContainEqual(expect.objectContaining({ hazard: sentence }));
    for (const sheet of sheets) {
      if (sheet.name !== "5 참여 기록") expect(JSON.stringify(sheet), sheet.name).not.toContain(name);
    }
  });

  it.each([
    ["hazard", "근로자 제보"], ["near_miss", "아차사고"], ["suggestion", "개선 제안"],
  ])("3·4. 익명 %s도 평가표에 한 번 반영하며 확인 뒤에도 참여자 확인 경고가 남는다", async (reportKind, label) => {
    const scope = await seed();
    const t = await send(await openLink(), { anonymous: true, workerName: undefined, reportKind });
    expect(await list(scope)).toMatchObject([{ id: t.reportId, anonymous: true, reportKind }]);
    expect(tables.ra_worker_reports).toMatchObject([{ anonymous: true, worker_name: null }]);
    ok(await accept(scope, t));
    const rows = await assessments(scope);
    expect(rows).toHaveLength(2);
    const added = rows.find(row => (row.fields as Row).hazard === description);
    expect(added).toMatchObject({ fields: { task, controlMeasure: measure } });
    const method = (added!.fields as Row).identificationMethod;
    expect(method).toContain("근로자 제보");
    if (reportKind === "hazard") expect(method).toBe(label);
    else expect(method).toContain(label);
    if (reportKind === "near_miss") expect(method).toContain("제10조제3항");
    const rules = async () => (ok(await get("quality", scope)).findings as Row[]).map(f => f.ruleId);
    expect(await rules()).toContain("RQ-P01");
    ok(await complete(scope, t));
    ok(await confirm(t));
    await status(scope, t, "worker_confirmed");
    const entries = (await records(scope)).participation;
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "hazard_identification", anonymous: true }),
      expect.objectContaining({ stage: "post_control_check", anonymous: true }),
    ]));
    expect(await rules()).toContain("RQ-P01");
    const participation = (await standard(scope)).find(s => s.name === "5 참여 기록")!.rows!;
    expect(participation).toHaveLength(2);
    for (const row of participation) expect(JSON.stringify(row)).toContain("익명 참여");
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
    // A fresh session per attempt keeps the link and caller limits independent.
    for (let i = 0; i <= 20; i++) {
      const caller = axis === "IP" ? ip : "198.51.100." + (i + 1);
      const link = axis === "토큰" ? { ...base, session: await openSession(base, caller) }
        : i === 0 ? base : await freshLink();
      const res = await submit(link, payload(link), caller);
      if (i === 20) expect(res.status, axis + "별 429").toBe(429);
      else ok(res);
    }
    const control = await freshLink();
    ok(await submit(control, payload(control), nextIp()));
  }, 30_000);

  it("8. 접수 자격값이 없거나 다른 제보의 값이면 조회·확인이 안 된다", async () => {
    const scope = await seed();
    const link = await openLink();
    const t = await flow(scope, link, false);
    const second = await send(t, { workerName: "정가상", description: "바닥 물기" });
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

it("G2-1 031 정리 SQL · 받음은 접수 3년 뒤 삭제하고 평가표에 넣은 지 3년 미만이면 회차 기한이 지나도 남긴다", () => {
  const sql = (folder: string) => readFileSync(`supabase/${folder}/031_worker_report_retention.sql`, "utf8")
    .replace(/--[^\n]*/gu, "").replace(/\s+/gu, " ");
  const purge = sql("migrations").split("create function public.ra_purge_worker_reports()")[1]?.split("end;")[0];
  expect(purge).toContain("or (r.status = 'received' and r.created_at <= now() - interval '3 years')");
  expect(purge).toContain("delete from public.ra_worker_reports where id = any(due);");
  expect(purge).toContain("or (r.accepted_at <= now() - interval '3 years' and exists (" +
    " select 1 from public.ra_cycles c where c.id = r.cycle_id and c.status <> 'draft'" +
    " and c.retention_until <= (now() at time zone 'Asia/Seoul')::date))");
  const fixture = sql("tests/local");
  expect(fixture).toContain("('waiting-expired', null)");
  expect(fixture).toContain("('waiting-recent', null)");
  expect(fixture).toContain("now() - case when item.label = 'waiting-recent' then interval '2 years' else interval '4 years' end");
  expect(fixture).toContain("('assessed-recent', 0, 1)");
  expect(fixture).toContain("('assessed-expired', 0, 4)");
  const survivors = fixture.match(/string_agg\(description, ',' order by description\)[^;]+<> '([^']+)'/u)?.[1].split(",");
  expect(survivors).toContain("waiting-recent");
  expect(survivors).not.toContain("waiting-expired");
  expect(survivors).toContain("assessed-recent");
  expect(survivors).not.toContain("assessed-expired");
});

describe("G2-1 받은 위험과 원장", { timeout: 30_000 }, () => {
  const close = async (scope: Scope) => {
    const response = ok(await post("confirm", {
      ...scope, measuresCompletedOn: "2026-12-22", confirmedByName: "합성 확인자", overrideReason: "합성 시험",
    }));
    expect(response.cycle).toMatchObject({ id: scope.cycleId, status: "confirmed" });
  };

  it("4. 기존 원장에 평가 행만 있는 동안 받은 위험 목록은 비어 있다", async () => {
    const scope = await seed();
    expect(await assessments(scope)).toHaveLength(1);
    expect(await list(scope)).toEqual([]);
    expect(await get("cycles", a)).toMatchObject({ status: 200, body: { waitingReports: 0 } });
  });

  it("4. 회차 목록에 이 사업장의 받음과 아직 위험해요만 합산한다", async () => {
    const scope = await seed();
    const statuses = ["received", "received", "still_dangerous", "accepted", "dismissed", "action_done", "worker_confirmed"];
    for (const status of statuses) {
      tables.ra_worker_reports.push({ id: randomUUID(), organization_id: a.organizationId, site_id: a.siteId, status });
    }
    tables.ra_worker_reports.push({ id: randomUUID(), organization_id: a.organizationId, site_id: randomUUID(), status: "received" });
    expect(await get("cycles", a)).toMatchObject({
      status: 200, body: { ok: true, cycles: [{ id: scope.cycleId }], waitingReports: 3 },
    });
  });

  it("4. 제보가 한 페이지를 넘을 때도 회차의 대기 수와 펼친 목록의 받음 수가 같다", async () => {
    await seed();
    for (let i = 0; i < 1001; i++) {
      tables.ra_worker_reports.push({
        id: randomUUID(), organization_id: a.organizationId, site_id: a.siteId, status: "received", created_at: times[0],
      });
    }
    const summary = await get("cycles", a);
    expect(summary.status).toBe(200);
    const received = (await list(a)).filter(row => row.status === "received");
    expect(received).toHaveLength(1001);
    expect(summary.body.waitingReports).toBe(received.length);
  });

  it("4. 제보 수 조회만 실패하면 회차 목록은 그대로 200이고 대기 수는 생략한다", async () => {
    const scope = await seed();
    await send(await openLink());
    const before = await get("cycles", a);
    expect(before).toMatchObject({ status: 200, body: { cycles: [{ id: scope.cycleId }], waitingReports: 1 } });
    failReportReads = true;
    const after = await get("cycles", a);
    expect(after).toMatchObject({ status: 200, body: { ok: true } });
    expect(after.body.cycles).toEqual(before.body.cycles);
    expect(after.body).not.toHaveProperty("waitingReports");
  });

  it("1. 모든 초안과 마지막 확정 회차의 작업만 최신 회차부터 같은 이름은 한 번씩 보여 준다", async () => {
    await close(await seed(a, "이전 확정 회차 전용 작업"));
    at(1);
    await seed(a, otherTask);
    at(2);
    await close(await seed());
    const link = await issue();
    const labels = async (session: Session) => (ok(await tasks(session)).tasks as { label: string }[]).map(t => t.label);
    expect(await labels(await openSession(link))).toEqual([task, otherTask]);
    at(3);
    const draft = ok(await post("cycles", { ...a, cycleLabel: "새 초안", assessmentType: "ad_hoc" })).cycle as Row;
    const session = await openSession(link);
    expect(await labels(session)).toEqual([task, otherTask]);
    const latestTask = "통로 청소";
    ok(await post("assessments", { ...a, cycleId: draft.id, fields: { task: latestTask, hazard: "미끄러짐" } }));
    expect(await labels(session)).toEqual([latestTask, task, otherTask]);
    ok(await post("assessments", { ...a, cycleId: draft.id, fields: { task: otherTask, hazard: "불꽃 비산" } }));
    expect(await labels(session)).toEqual([latestTask, otherTask, task]);
  });

  it("1·4. 초안이 없으면 마지막 확정 회차의 작업으로 제보하되 확정된 평가표는 바꾸지 않는다", async () => {
    await close(await seed(a, otherTask));
    at(1);
    const latest = await seed();
    await close(latest);
    const original = await assessments(latest);
    const t = await send(await openLink());
    expect(await list(a)).toMatchObject([{ id: t.reportId, taskLabel: task, description, status: "received" }]);
    expect(ok(await mine(t))).toMatchObject({ reports: [{ id: t.reportId, taskLabel: task, description }] });
    expect(await accept(latest, t)).toMatchObject({ status: 409, body: { code: "REPORT_CONFLICT" } });
    await status(latest, t, "received");
    expect(await assessments(latest)).toEqual(original);
    expect((await records(latest)).participation).toEqual([]);
  });

  it("4. 수락한 평가 행은 회차에서 가장 많이 쓰는 척도 ID와 평가 방법을 함께 물려받는다", async () => {
    const scope = await seed();
    const tenant = { organization_id: scope.organizationId, site_id: scope.siteId, cycle_id: scope.cycleId };
    const first = { ...tenant, id: randomUUID(), scale_key: "list", name: "확인표", method: "체크리스트", formula: null };
    const common = { ...tenant, id: randomUUID(), scale_key: "3x3", name: "3×3", method: "빈도·강도", formula: "product" };
    tables.ra_scales.push(first, common);
    const [base] = tables.ra_assessments;
    Object.assign(base, { scale_id: first.id, method: first.method });
    for (const scale of [common, common, common, first]) {
      tables.ra_assessments.push({ ...base, id: randomUUID(), scale_id: scale.id, method: scale.method });
    }
    const original = structuredClone(tables.ra_assessments);
    const t = await send(await openLink());
    ok(await accept(scope, t));
    const added = tables.ra_worker_reports.find(row => row.id === t.reportId)!.assessment_id;
    expect(tables.ra_assessments).toEqual([...original, expect.objectContaining({
      id: added, cycle_id: scope.cycleId, scale_id: common.id, method: common.method, hazard_text: description, acceptable: "unknown",
    })]);
    expect(await assessments(scope)).toContainEqual(expect.objectContaining({ id: added, scaleId: common.id }));
  });

  it("4. 반영 안 함은 사유가 없거나 비어 있으면 받음 상태를 유지한다", async () => {
    const scope = await seed();
    const t = await send(await openLink());
    const original = await assessments(scope);
    for (const reason of [undefined, "", "  \t　"]) {
      expect(await dismiss(a, t, reason)).toMatchObject({ status: 400, body: { code: "BAD_INPUT" } });
      await status(scope, t, "received");
    }
    expect(await assessments(scope)).toEqual(original);
    expect((await records(scope)).participation).toEqual([]);
  });

  it("4·8. 반영 안 함 사유는 본인 접수증으로만 읽고 평가 행과 참여 기록은 만들지 않는다", async () => {
    const scope = await seed();
    const original = await assessments(scope);
    const link = await openLink();
    const t = await send(link);
    const other = await send(link, { workerName: "정가상", description: "바닥 물기" });
    const reason = "기존 정기평가에 같은 발판 파손이 등록돼 있어요";
    const decision = { id: t.reportId, status: "dismissed", declineReason: reason };
    expect(ok(await dismiss(a, t, reason))).toMatchObject({ report: decision });
    expect(await status(scope, t, "dismissed")).toMatchObject(decision);
    for (const res of [await mine(t), await history(t)]) {
      expect(ok(res)).toMatchObject({ reports: [decision] });
      expect(JSON.stringify(res.body), res.route).not.toContain(worker);
    }
    for (const receipt of ["", other.receipt]) {
      const denied = await mine(t, receipt);
      expect(denied.status).toBe(404);
      expect(JSON.stringify(denied.body)).not.toContain(reason);
      expect(ok(await history(t, receipt))).toEqual({ reports: [] });
    }
    expect(JSON.stringify(ok(await mine(other)))).not.toContain(reason);
    expect((await dismiss(a, t, "다른 사유")).status).toBe(409);
    expect((await accept(scope, t)).status).toBe(409);
    expect((await stillDangerous(t)).status).toBe(409);
    expect(ok(await mine(t))).toMatchObject({ reports: [decision] });
    expect(await assessments(scope)).toEqual(original);
    expect((await records(scope)).participation).toEqual([]);
    expect(tables.ra_participation ?? []).toEqual([]);
  });

  it("4·5. 평가표에 넣은 뒤에는 반영 안 함으로 바꿀 수 없고 조치 전에는 아직 위험해요를 받지 않는다", async () => {
    const scope = await seed();
    const t = await send(await openLink());
    expect((await stillDangerous(t)).status).toBe(409);
    await status(scope, t, "received");
    ok(await accept(scope, t));
    expect((await stillDangerous(t)).status).toBe(409);
    expect((await dismiss(a, t, "중복 제보")).status).toBe(409);
    await status(scope, t, "accepted");
    ok(await complete(scope, t));
    expect((await dismiss(a, t, "중복 제보")).status).toBe(409);
    await status(scope, t, "action_done");
    expect(await assessments(scope)).toHaveLength(2);
    expect((await records(scope)).participation).toMatchObject([{ stage: "hazard_identification" }]);
  });

  it("5·8. 조치 뒤 본인이 아직 위험해요로 답하면 확인으로 바뀌지 않고 이행 후 확인 기록도 없다", async () => {
    const scope = await seed();
    const t = await flow(scope, await openLink(), false);
    const other = await send(t, { workerName: "정가상", description: "바닥 물기" });
    const before = (await records(scope)).participation;
    expect(before).toMatchObject([{ stage: "hazard_identification" }]);
    for (const receipt of ["", other.receipt]) {
      expect((await stillDangerous(t, receipt)).status).toBe(404);
      await status(scope, t, "action_done");
    }
    await revisit(t, 3);
    expect(ok(await stillDangerous(t))).toEqual({ reportId: t.reportId, status: "still_dangerous" });
    await status(scope, t, "still_dangerous");
    expect(ok(await mine(t))).toMatchObject({ reports: [{ id: t.reportId, status: "still_dangerous", publicResult: result }] });
    expect((await records(scope)).participation).toEqual(before);
    expect((await confirm(t)).status).toBe(409);
    expect((await dismiss(a, t, "중복 제보")).status).toBe(409);
    const entry = await status(scope, t, "still_dangerous");
    expect(entry.workerConfirmedAt ?? null).toBeNull();
    expect((await records(scope)).participation).toEqual(before);
    expect(tables.ra_participation).toMatchObject([{ stage: "hazard_identification" }]);
    expect(tables.ra_worker_report_events.filter(e => e.report_id === t.reportId).map(e => e.event_kind))
      .toEqual(["received", "accepted", "action_done", "still_dangerous"]);
    expect((await standard(scope)).find(s => s.name === "5 참여 기록")?.rows)
      .toMatchObject([{ step: "유해ㆍ위험 요인 파악" }]);
  });

  it("5. 확인했어요 뒤에는 아직 위험해요와 반영 안 함을 거절하고 확인 기록을 보존한다", async () => {
    const scope = await seed();
    const t = await flow(scope, await openLink());
    const before = (await records(scope)).participation;
    expect(before.filter(p => p.stage === "post_control_check")).toHaveLength(1);
    expect((await stillDangerous(t)).status).toBe(409);
    expect((await dismiss(a, t, "중복 제보")).status).toBe(409);
    await status(scope, t, "worker_confirmed");
    expect((await records(scope)).participation).toEqual(before);
    expect(tables.ra_worker_report_events.some(e => e.event_kind === "still_dangerous")).toBe(false);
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
    await revisit(t, 1);
    ok(await accept(scope, t));
    await status(scope, t, "accepted");
    expect([400, 409, 422]).toContain((await confirm(t)).status);
    await revisit(t, 2);
    ok(await complete(scope, t));
    await status(scope, t, "action_done");
    expect(JSON.stringify(ok(await mine(t)))).toContain(result);
    expect((await records(scope)).participation).toHaveLength(1);
    await revisit(t, 3);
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
    expect((await exchange(t.token)).status).toBe(404);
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
    await revisit(t, 3);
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
    for (const body of [ok(await tasks(t.session)), ok(await mine(t))]) {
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
      const cells = JSON.stringify(cover);
      expect(cells).toContain("작성 기준일");
      expect(cells.split(day)).toHaveLength(2);
      Object.assign(cover!, JSON.parse(cells.replace(day, "")));
    }
    expect(after).toEqual(before);
    ok(await request("PATCH", ledger + "assessments/" + old.id, { ...existing, fields: { owner: "정비반" } }, manager));
    expect(await assessments(existing)).toMatchObject([{ id: old.id, fields: { owner: "정비반", hazard: "선반 낙하" } }]);
  });
});

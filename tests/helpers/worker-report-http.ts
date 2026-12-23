// In-process HTTP fixture for the worker report routes. Only login and PostgREST are synthetic.
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { vi } from "vitest";
import * as ledgerRoute from "@/app/api/risk-v0/ledger/[...action]/route";
import * as participateRoute from "@/app/api/risk-v0/participate/[[...action]]/route";
import { PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";
import * as files from "@/lib/risk-v0/file-store";
import * as office from "@/lib/risk-v0/office-worker-client";
import * as admin from "@/lib/supabase-admin";

export type Row = Record<string, unknown>;
type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const participate = "/api/risk-v0/participate";
const ledger = "/api/risk-v0/ledger/";
// Mirrors the unique constraints of migrations 029 and 030.
const unique: Record<string, string[][]> = {
  ra_report_links: [["id"], ["token_hash"]],
  ra_report_sessions: [["id"], ["session_hash"]],
  ra_worker_reports: [["id"], ["link_id", "request_id"], ["receipt_hash"]],
  ra_worker_report_events: [["id"], ["report_id", "event_kind"]]
};
// Mirrors the name and kind checks of migration 030.
function validReport(row: Row) {
  const name = row.worker_name ?? null;
  const named = typeof name === "string" && name.trim().length >= 1 && name.trim().length <= 50;
  return (row.anonymous === true ? name === null : row.anonymous === false && named)
    && ["hazard", "near_miss", "suggestion"].includes(String(row.report_kind));
}
let caller = 0;

function matches(row: Row, column: string, filter: string) {
  const value = row[column] ?? null;
  const arg = filter.slice(filter.indexOf(".") + 1);
  if (filter.startsWith("eq.")) return String(value) === arg;
  if (filter.startsWith("in.(")) return arg.slice(1, -1).replaceAll('"', "").split(",").includes(String(value));
  if (filter === "is.null") return value === null;
  if (filter === "not.is.null") return value !== null;
  if (filter.startsWith("gt.")) return String(value) > arg;
  if (filter.startsWith("lt.")) return String(value) < arg;
  throw new Error("Unhandled fixture filter " + column + "." + filter);
}

export function workerReportHttp() {
  const owner = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const tenant = { organization_id: scope.organizationId, site_id: scope.siteId };
  const cycleId = randomUUID();
  const tables: Record<string, Row[]> = {
    organizations: [{ id: scope.organizationId, name: "합성 조직", owner_id: owner }],
    sites: [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 현장" }],
    processing_agreements: [{ id: randomUUID(), organization_id: scope.organizationId, user_id: owner, version: PROCESSING_AGREEMENT_VERSION }],
    ra_cycles: [{ ...tenant, id: cycleId, status: "draft", revision_no: 1, cycle_label: "겨울" }],
    ra_assessments: [{ ...tenant, id: randomUUID(), cycle_id: cycleId, task: "하역", raw_values: {} }],
    ra_report_links: [], ra_report_sessions: [], ra_worker_reports: [], ra_worker_report_events: [],
    ra_actions: [], ra_action_events: [], ra_participation: [], ra_scales: [], ra_sharing: [], ra_decisions: [], ra_artifacts: []
  };

  function openLink(row: Row) {
    return tables.ra_report_links.some(link => link.id === row.link_id && link.organization_id === row.organization_id
      && link.site_id === row.site_id && link.revoked_at == null && Date.parse(String(link.expires_at)) > Date.now());
  }

  // Same checks and writes as the SQL function. One participation row shares the event ID.
  function confirm({ p_link_id, p_report_id, p_receipt_hash }: Row) {
    const report = tables.ra_worker_reports.find(row => row.id === p_report_id && row.link_id === p_link_id
      && row.receipt_hash === p_receipt_hash);
    if (!report || !openLink(report)) return Response.json({ code: "RA006" }, { status: 400 });
    if (report.status === "worker_confirmed") return Response.json(report.id);
    if (report.status !== "action_done" || !report.cycle_id) return Response.json({ code: "RA007" }, { status: 400 });
    const id = randomUUID(), time = new Date().toISOString();
    const shared = { ...tenant, cycle_id: report.cycle_id, id };
    tables.ra_worker_report_events.push({ ...shared, report_id: report.id, event_kind: "worker_confirmed", occurred_at: time, participation_id: id });
    tables.ra_participation.push({ ...shared, stage: "post_control_check", method: "other", method_detail: "제보자 조치 결과 확인",
      participant_count: 1, participant_roles: "작업자", held_at: time });
    Object.assign(report, { status: "worker_confirmed", worker_confirmed_at: time });
    return Response.json(report.id);
  }

  async function postgrest(input: RequestInfo | URL, init?: RequestInit) {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/rest/v1/rpc/ra_confirm_worker_report") return confirm(await req.json());
    if (url.pathname === "/rest/v1/safeclaw_hazard_library") return Response.json([]);
    const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/u)?.[1];
    if (!table || !(table in tables)) throw new Error("Unexpected fixture path " + url.pathname);
    const rows = tables[table];
    const q = url.searchParams;
    const filters = [...q].filter(([k]) => !["select", "order", "limit", "offset", "columns", "on_conflict"].includes(k));
    let data = rows.filter(row => filters.every(([key, value]) => matches(row, key, value)));
    const time = new Date().toISOString();
    if (req.method === "POST") {
      const body: Row | Row[] = await req.json();
      const prefer = req.headers.get("prefer") ?? "";
      data = [];
      for (const input of Array.isArray(body) ? body : [body]) {
        const row: Row = { id: randomUUID(), created_at: time, ...(table === "ra_worker_reports" && { anonymous: false }), ...input };
        const taken = (unique[table] ?? [["id"]]).some(keys => rows.some(old => keys.every(k => old[k] === row[k])));
        if (taken && prefer.includes("resolution=ignore-duplicates")) continue;
        if (taken) return Response.json({ code: "23505" }, { status: 409 });
        if (table === "ra_worker_reports" && !validReport(row)) return Response.json({ code: "23514" }, { status: 400 });
        if ((table === "ra_worker_reports" || table === "ra_report_sessions") && !openLink(row)) {
          return Response.json({ code: "RA006" }, { status: 400 });
        }
        rows.push(row);
        data.push(row);
      }
    } else if (req.method === "PATCH") {
      const patch: Row = await req.json();
      data.forEach(row => Object.assign(row, patch));
    } else if (req.method === "DELETE") {
      tables[table] = rows.filter(row => !data.includes(row));
    } else if (req.method !== "GET") throw new Error("Unexpected fixture method " + req.method);
    const offset = Number(q.get("offset"));
    data = data.slice(offset, offset + Number(q.get("limit") ?? 1000));
    const select = q.get("select");
    if (select && select !== "*") data = data.map(row => Object.fromEntries(select.split(",").map(k => [k, row[k] ?? null])));
    if (req.headers.get("accept")?.includes("vnd.pgrst.object")) {
      if (data.length !== 1) return Response.json({ code: "PGRST116" }, { status: 406 });
      return Response.json(data[0]);
    }
    return Response.json(data);
  }

  for (const key of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "VERCEL_ENV"]) {
    vi.stubEnv(key, undefined);
  }
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  const db = createClient<admin.WorkspaceDatabase>("https://offline.invalid", "fixture", {
    auth: { persistSession: false }, global: { fetch: postgrest }
  });
  vi.spyOn(admin, "createSupabaseAdminClient").mockReturnValue(db);
  vi.spyOn(admin, "getWorkspaceUser").mockImplementation(async (_, headers) =>
    headers.get("authorization") === "Bearer synthetic-token" ? { id: owner, email: "owner@example.test" } : null);
  vi.spyOn(files, "supabaseRiskFileStore").mockReturnValue(files.memoryRiskFileStore("http://127.0.0.1").store);
  vi.spyOn(office, "officeWorkerConfigFromEnv").mockReturnValue({ url: "https://offline.invalid", token: "fixture" });

  async function send(handlers: Record<string, unknown>, action: string[], url: string, method: string, headers: Headers, body?: Row) {
    const req = new NextRequest("http://localhost" + url, { method, headers, body: body && JSON.stringify(body) });
    const res = await (handlers[method] as Handler)(req, { params: Promise.resolve({ action } as never) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Row, headers: res.headers, url };
  }

  /** A manager request. The path is relative to the ledger API. */
  function manager(method: string, path: string, body: Row = {}) {
    const headers = new Headers({ "content-type": "application/json", authorization: "Bearer synthetic-token" });
    const query = method === "GET" || method === "DELETE" ? "?" + new URLSearchParams(scope) : "";
    return send(ledgerRoute, path.split("/"), ledger + path + query, method, headers,
      method === "GET" ? undefined : { ...scope, ...body });
  }

  /** One browser. It keeps the cookies the participation API sets, as a browser would. */
  function device(ip = "198.51.100." + (++caller % 250)) {
    const jar = new Map<string, string>();
    const setCookies: string[] = [];
    let linkId: string | null = null;
    async function call(method: string, path = "", body?: Row, receipt?: string, link: string | null = linkId,
      overrides: Record<string, string | null> = {}) {
      const headers = new Headers({ "content-type": "application/json", "x-forwarded-for": ip });
      if (receipt) headers.set("x-report-receipt", receipt);
      if (path === "/session") headers.set("origin", "http://localhost");
      else if (link) headers.set("x-report-link", link);
      for (const [key, value] of Object.entries(overrides)) {
        if (value === null) headers.delete(key);
        else headers.set(key, value);
      }
      if (jar.size) headers.set("cookie", [...jar].map(([name, value]) => name + "=" + value).join("; "));
      const [pathname] = path.split("?");
      const res = await send(participateRoute, pathname.split("/").filter(Boolean), participate + path, method, headers, body);
      if (path === "/session" && typeof res.body.linkId === "string") linkId = res.body.linkId;
      for (const cookie of res.headers.getSetCookie()) {
        setCookies.push(cookie);
        const [name, value] = cookie.split(";")[0].split("=");
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return res;
    }
    return {
      call, jar, setCookies,
      open: (token: string) => call("POST", "/session", { token })
    };
  }

  async function issue() {
    const { body } = await manager("POST", "report-links");
    return { id: String(body.id), token: String(body.token) };
  }

  return { owner, scope, tenant, cycleId, tables, manager, device, issue };
}

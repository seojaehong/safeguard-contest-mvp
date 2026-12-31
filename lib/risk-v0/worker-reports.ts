import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { requireProcessingAgreement } from "@/lib/processing-agreement-store";
import { LedgerServiceError } from "./ledger-error";
import { assertLedgerScope, supabaseLedgerScopeReader } from "./ledger-scope";
import { supabaseLedgerStore, type Scope } from "./ledger-store";
import { REPORT_KINDS, type ReportKind } from "./report-kinds";
import { inheritedScale } from "./scale-spec";

type Body = Record<string, unknown>;
type Tenant = { organization_id: string; site_id: string };
type Link = Tenant & { id: string; revoked_at: string | null; expires_at: string };
export type ReportLink = Link;
type Status = "received" | "accepted" | "dismissed" | "action_done" | "worker_confirmed" | "still_dangerous";
type Report = Tenant & {
  id: string; link_id: string; worker_name: string | null; anonymous: boolean; report_kind: ReportKind;
  task_label: string; task_key: string;
  description: string; status: Status; created_at: string; cycle_id: string | null;
  measure: string | null; due_on: string | null; public_result: string | null;
  accepted_at: string | null; action_done_at: string | null; worker_confirmed_at: string | null;
  action_id: string | null; assessment_id: string | null; decline_reason: string | null;
};
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const sessionMs = 3600_000;
// pl_ link token, pr_ receipt, ps_ session. Error reports redact exactly these shapes (lib/sentry-options.ts).
type Credential = "pl" | "pr" | "ps";
const secret = (kind: Credential) => kind + "_" + randomBytes(32).toString("hex");
const isCredential = (kind: Credential, value: string) => new RegExp("^" + kind + "_[a-f0-9]{64}$", "u").test(value);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const isKind = (value: unknown): value is ReportKind => typeof value === "string" && Object.hasOwn(REPORT_KINDS, value);
// Shown in the assessment row as how the hazard was found. A near miss must be assessed (notice 2026-73, article 10(3)).
const identifiedBy: Record<ReportKind, string> = {
  hazard: "근로자 제보", near_miss: "근로자 제보(아차사고, 고시 제10조제3항)", suggestion: "근로자 제보(개선 제안)"
};
const now = () => new Date().toISOString();
const tenantOf = (s: Scope) => ({ organization_id: s.organizationId, site_id: s.siteId });
const scopeOf = (r: Tenant) => ({ organizationId: r.organization_id, siteId: r.site_id });

function invalid(message = "입력 내용을 확인해 주세요."): never {
  throw new LedgerServiceError(400, "BAD_INPUT", message);
}
function conflict(): never {
  throw new LedgerServiceError(409, "REPORT_CONFLICT", "처리 상태가 바뀌었습니다. 다시 불러와 주세요.");
}
function missing(): never {
  throw new LedgerServiceError(404, "NOT_FOUND", "링크나 접수 내역을 확인할 수 없습니다.");
}
function sessionRequired(): never {
  throw new LedgerServiceError(401, "SESSION_REQUIRED", "참여 링크를 다시 열어 주세요.");
}
function check(error: { code: string } | null) {
  if (!error) return;
  if (error.code === "23505" || error.code === "RA001" || error.code === "RA005" || error.code === "RA007") conflict();
  if (error.code === "RA006") missing();
  throw new Error(`Report storage failed (${error.code})`);
}
function required(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f]/u.test(value)) invalid();
  return value.trim();
}
/** One line of free text. People type line breaks on phones, so keep the words. */
function sentence(value: unknown, max: number) {
  return required(typeof value === "string" ? value.replace(/[\r\n\t]+/gu, " ") : value, max);
}
function idOf(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) invalid();
  return value;
}

function publicView(row: Report) {
  return {
    id: row.id, taskKey: row.task_key, taskLabel: row.task_label, reportKind: row.report_kind,
    description: row.description, status: row.status, createdAt: row.created_at,
    measure: row.measure, declineReason: row.decline_reason, dueOn: row.due_on,
    publicResult: row.public_result,
    acceptedAt: row.accepted_at, actionDoneAt: row.action_done_at, workerConfirmedAt: row.worker_confirmed_at
  };
}
function managerView(row: Report) {
  return { ...publicView(row), workerName: row.worker_name, anonymous: row.anonymous, cycleId: row.cycle_id };
}

export function workerReports(client: SupabaseClient<WorkspaceDatabase>) {
  const db: SupabaseClient = client;
  const store = supabaseLedgerStore(client);

  async function usable(data: Link | null) {
    if (!data || data.revoked_at || !(Date.parse(data.expires_at) > Date.now())) missing();
    const denied = await requireProcessingAgreement(client, data.organization_id);
    if (denied?.status === 409) missing();
    if (denied) throw new LedgerServiceError(503, "STORAGE_ERROR", "참여 링크를 확인하지 못했어요. 다시 시도해 주세요.");
    return data;
  }

  const links = () => db.from("ra_report_links").select("id,organization_id,site_id,revoked_at,expires_at");

  async function tasks(link: Link, everyCycle = false) {
    const scope = scopeOf(link);
    const cycles = await store.listCycles(scope);
    const named = async (cycle: { id: string }) => (await store.listAssessments(scope, cycle.id))
      .flatMap(row => row.task?.trim() || row.process?.trim() || []);
    // Work in every open cycle and in the last confirmed one that names any. Neither hides the other.
    const found = new Map<string, string[]>();
    for (const cycle of cycles.filter(c => c.status === "draft")) found.set(cycle.id, await named(cycle));
    const confirmed = cycles.filter(c => c.status !== "draft")
      .sort((a, b) => (Date.parse(b.confirmed_at ?? "") || 0) - (Date.parse(a.confirmed_at ?? "") || 0));
    for (const cycle of confirmed) {
      const names = await named(cycle);
      if (!names.length) continue;
      found.set(cycle.id, names);
      if (!everyCycle) break;
    }
    const labels = new Set(cycles.flatMap(c => found.get(c.id) ?? []));
    return [...labels].map(label => ({ key: hash(link.id + ":" + label), label }));
  }

  async function mine(link: Link, reportId: unknown, receipt: string) {
    if (!isCredential("pr", receipt)) missing();
    const { data, error } = await db.from("ra_worker_reports").select("*")
      .match(tenantOf(scopeOf(link))).eq("link_id", link.id).eq("id", idOf(reportId))
      .eq("receipt_hash", hash(receipt)).maybeSingle<Report>();
    check(error);
    return data ?? missing();
  }

  async function history(link: Link, input: unknown) {
    if (!Array.isArray(input) || input.length > 100) invalid();
    const credentials = new Map<string, string>();
    for (const ticket of input) {
      if (typeof ticket?.reportId === "string" && uuid.test(ticket.reportId)
        && typeof ticket.receipt === "string" && isCredential("pr", ticket.receipt)) {
        credentials.set(ticket.reportId, hash(ticket.receipt));
      }
    }
    if (!credentials.size) return { reports: [] };
    const { data, error } = await db.from("ra_worker_reports").select("*")
      .match(tenantOf(scopeOf(link))).eq("link_id", link.id).in("id", [...credentials.keys()])
      .returns<(Report & { receipt_hash: string })[]>();
    check(error);
    const reports = (data ?? []).filter(r => credentials.get(r.id) === r.receipt_hash).map(publicView);
    return { reports };
  }

  async function recordReceipt(tenant: Tenant, id: string, created: string, retry = false) {
    const key = { ...tenant, report_id: id, event_kind: "received" };
    if (retry) {
      const existing = await db.from("ra_worker_report_events").select("id").match(key).maybeSingle();
      check(existing.error);
      if (existing.data) return;
    }
    // The receipt event shares the report's UUID, including concurrent repairs.
    check((await db.from("ra_worker_report_events").upsert({
      ...key, id, occurred_at: created
    }, { ignoreDuplicates: true })).error);
  }

  async function submit(link: Link, body: Body, credential: string) {
    const anonymous = body.anonymous ?? false;
    if (typeof anonymous !== "boolean" || (anonymous && body.workerName != null)) invalid();
    // A hidden name is neither read nor stored.
    const workerName = anonymous ? null : required(body.workerName, 50);
    const description = sentence(body.description, 500);
    const requestId = idOf(body.requestId);
    const kind = body.reportKind;
    if (!isKind(kind) || "siteId" in body || "organizationId" in body || "cycleId" in body) invalid();
    if (workerName !== null && !/[\p{L}\p{N}]/u.test(workerName)) invalid("이름을 확인해 주세요.");
    if (credential && !isCredential("pr", credential)) invalid();
    const receipt = credential || secret("pr");
    const tenant = tenantOf(scopeOf(link));
    const existing = await db.from("ra_worker_reports").select("id,receipt_hash,status,worker_name,anonymous,report_kind,task_key,description,created_at")
      .match(tenant).eq("link_id", link.id).eq("request_id", requestId).maybeSingle();
    check(existing.error);
    if (existing.data) {
      if (!credential || existing.data.receipt_hash !== hash(receipt)) conflict();
      await recordReceipt(tenant, existing.data.id, existing.data.created_at, true);
      if (existing.data.worker_name !== workerName || existing.data.anonymous !== anonymous
        || existing.data.report_kind !== kind || existing.data.task_key !== body.taskKey
        || existing.data.description !== description) {
        throw new LedgerServiceError(409, "REPORT_CONTENT_CHANGED", "이전에 보낸 내용이 이미 접수됐어요. 변경한 내용은 접수되지 않았어요. 새 제보로 보내려면 다시 보내기를 눌러 주세요.", {
          reportId: existing.data.id
        });
      }
      return { reportId: existing.data.id, receipt, status: existing.data.status };
    }
    // The list may have changed while the worker was typing. A task it once offered still counts.
    const task = (await tasks(link, true)).find(t => t.key === body.taskKey);
    if (!task) invalid("작업 목록을 다시 열어 주세요.");
    const id = randomUUID();
    const created = now();
    const { error } = await db.from("ra_worker_reports").insert({
      ...tenant, id, link_id: link.id, request_id: requestId, receipt_hash: hash(receipt),
      worker_name: workerName, anonymous, task_key: task.key, task_label: task.label, report_kind: kind,
      description, status: "received", created_at: created
    });
    check(error);
    await recordReceipt(tenant, id, created);
    return { reportId: id, receipt, status: "received" };
  }

  /** Runs one database function. Each decision is a single transaction there, so a lost reply is safe to retry. */
  async function decide(fn: string, reportId: string, args: Body) {
    const { data, error } = await db.rpc(fn, { ...args, p_report_id: reportId });
    check(error);
    if (data !== reportId) throw new Error("Unexpected report result");
  }

  async function review(scope: Scope, userId: string, id: string, body: Body) {
    const read = async () => {
      const { data, error } = await db.from("ra_worker_reports").select("*")
        .match(tenantOf(scope)).eq("id", idOf(id)).maybeSingle<Report>();
      check(error);
      return data ?? missing();
    };
    const row = await read();
    const who = { p_organization_id: scope.organizationId, p_site_id: scope.siteId, p_actor_user_id: userId };
    if (body.action === "dismiss") {
      await decide("ra_dismiss_worker_report", row.id, { ...who, p_reason: sentence(body.reason, 500) });
      return read();
    }
    const cycleId = idOf(body.cycleId);
    if (body.action === "accept") {
      const measure = required(body.measure, 1000);
      const due = required(body.dueOn, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(due) || !Number.isFinite(Date.parse(due))
        || new Date(due).toISOString().slice(0, 10) !== due) invalid("기한을 확인해 주세요.");
      // The new row follows the cycle's rating scale, like a row typed into the assessment.
      const scale = inheritedScale(await store.listAssessments(scope, cycleId), await store.listScales(scope, cycleId));
      await decide("ra_accept_worker_report", row.id, {
        ...who, p_cycle_id: cycleId, p_measure: measure, p_due_on: due, p_scale_id: scale.id, p_method: scale.method,
        // The manager may reword the hazard, for example to leave out a name. The report itself stays as sent.
        p_hazard: body.hazard === undefined ? null : sentence(body.hazard, 500),
        p_raw_values: {
          origin: { kind: "worker_report", reportKind: row.report_kind },
          extra: { identificationMethod: identifiedBy[row.report_kind], controlMeasure: measure, due }
        }
      });
      return read();
    }
    if (body.action !== "action_done") invalid();
    await decide("ra_complete_worker_report", row.id, { ...who, p_cycle_id: cycleId, p_result: required(body.publicResult, 500) });
    return read();
  }

  return {
    /** Reports waiting for the manager. The caller has already checked the scope. */
    async waiting(scope: Scope) {
      const { count, error } = await db.from("ra_worker_reports").select("id", { count: "exact", head: true }).match(tenantOf(scope))
        .in("status", ["received", "still_dangerous"]);
      check(error);
      return count ?? undefined;
    },

    async manager(userId: string, scope: Scope, route: string, id: string, body: Body) {
      await assertLedgerScope(supabaseLedgerScopeReader(client), { userId, ...scope });
      const tenant = tenantOf(scope);
      if (route === "POST report-links") {
        const denied = await requireProcessingAgreement(client, scope.organizationId, "issue-report-link");
        if (denied) throw new LedgerServiceError(denied.status, "processing_agreement_required", "회사 설정에서 개인정보 처리 위탁에 동의해 주세요.");
        const token = secret("pl");
        const linkId = randomUUID();
        const expiresAt = new Date(Date.now() + 90 * 86400000).toISOString();
        check((await db.from("ra_report_links").insert({
          ...tenant, id: linkId, token_hash: hash(token), expires_at: expiresAt, created_by: userId
        })).error);
        return { id: linkId, token, expiresAt };
      }
      if (route === "GET report-links") {
        const { data, error } = await db.from("ra_report_links").select("id,created_at,expires_at").match(tenant)
          .is("revoked_at", null).gt("expires_at", now()).order("created_at", { ascending: false });
        check(error);
        return { links: data };
      }
      if (route === "DELETE report-links/:id") {
        const { data, error } = await db.from("ra_report_links").update({ revoked_at: now() })
          .match(tenant).eq("id", idOf(id)).select("id").maybeSingle();
        check(error);
        if (!data) missing();
        return { id };
      }
      if (route === "GET worker-reports") {
        const reports: ReturnType<typeof managerView>[] = [];
        for (;;) {
          const { data, error } = await db.from("ra_worker_reports").select("*").match(tenant)
            .order("created_at", { ascending: false }).order("id").range(reports.length, reports.length + 999).returns<Report[]>();
          check(error);
          reports.push(...(data ?? []).map(managerView));
          if (!data || data.length < 1000) return { reports };
        }
      }
      return { report: managerView(await review(scope, userId, id, body)) };
    },

    /** The link a participation token opens. The token only ever arrives in a request body. */
    async linkOfToken(token: unknown) {
      if (typeof token !== "string" || !token) invalid();
      if (!isCredential("pl", token)) missing();
      const { data, error } = await links().eq("token_hash", hash(token)).maybeSingle<Link>();
      check(error);
      return usable(data);
    },

    /** The link behind a session cookie. Revoking or expiring the link ends all of its sessions. */
    async linkOfSession(session: string) {
      if (!isCredential("ps", session)) sessionRequired();
      const found = await db.from("ra_report_sessions").select("organization_id,site_id,link_id,expires_at")
        .eq("session_hash", hash(session)).maybeSingle<Tenant & { link_id: string; expires_at: string }>();
      check(found.error);
      if (!found.data || !(Date.parse(found.data.expires_at) > Date.now())) sessionRequired();
      const { organization_id, site_id, link_id } = found.data;
      const { data, error } = await links().match({ organization_id, site_id }).eq("id", link_id).maybeSingle<Link>();
      check(error);
      return usable(data);
    },

    async openSession(link: Link) {
      const session = secret("ps");
      const tenant = tenantOf(scopeOf(link));
      const expiresAt = new Date(Math.min(Date.now() + sessionMs, Date.parse(link.expires_at))).toISOString();
      check((await db.from("ra_report_sessions").delete().match(tenant).eq("link_id", link.id).lt("expires_at", now())).error);
      check((await db.from("ra_report_sessions").insert({
        ...tenant, id: randomUUID(), link_id: link.id, session_hash: hash(session), expires_at: expiresAt
      })).error);
      return { session, expiresAt };
    },

    async participate(link: Link, route: string, body: Body, receipt: string) {
      if (route === "GET") {
        const { data, error } = await client.from("sites").select("name").eq("id", link.site_id)
          .eq("organization_id", link.organization_id).maybeSingle();
        check(error);
        if (!data) missing();
        return { siteName: data.name, tasks: await tasks(link) };
      }
      if (route === "POST reports") return submit(link, body, receipt);
      if (route === "POST mine") return history(link, body.tickets);
      if (route === "GET mine") return { reports: [publicView(await mine(link, body.reportId, receipt))] };
      if (route !== "POST responses" || !isCredential("pr", receipt)) missing();
      const answer = body.response;
      if (answer !== "confirmed" && answer !== "still_dangerous") invalid();
      const reportId = idOf(body.reportId).toLowerCase();
      await decide(answer === "confirmed" ? "ra_confirm_worker_report" : "ra_reject_worker_report_result", reportId, {
        p_link_id: link.id, p_receipt_hash: hash(receipt)
      });
      return { reportId, status: answer === "confirmed" ? "worker_confirmed" : answer };
    }
  };
}

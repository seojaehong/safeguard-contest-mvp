import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { requireProcessingAgreement } from "@/lib/processing-agreement-store";
import { LedgerServiceError } from "./ledger-error";
import { assertLedgerScope, supabaseLedgerScopeReader } from "./ledger-scope";
import { supabaseLedgerStore, type Scope } from "./ledger-store";
import { REPORT_KINDS, type ReportKind } from "./report-kinds";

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
type ReportEvent = {
  id: string; occurred_at: string; cycle_id: string; measure?: string; due_on?: string;
  assessment_id?: string; action_id?: string; public_result?: string;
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

  async function tasks(link: Link) {
    const scope = scopeOf(link);
    const cycles = await store.listCycles(scope);
    for (const cycle of cycles) {
      if (cycle.status !== "draft") continue;
      const rows = await store.listAssessments(scope, cycle.id);
      const labels = new Set(rows.map(r => r.task?.trim() || r.process?.trim()).filter(Boolean));
      if (labels.size) return [...labels].map(label => ({ key: hash(link.id + ":" + label), label }));
    }
    return [];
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
    const task = (await tasks(link)).find(t => t.key === body.taskKey);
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

  // A retry after a lost response must use the first event's IDs, time and payload.
  async function reserve(row: Report, kind: "accepted" | "action_done", cycleId: string, values: Body, allowNew = true) {
    const key = { ...tenantOf(scopeOf(row)), report_id: row.id, event_kind: kind };
    const existing = await db.from("ra_worker_report_events").select("*").match(key).maybeSingle<ReportEvent>();
    check(existing.error);
    if (existing.data) {
      if (existing.data.cycle_id !== cycleId) conflict();
      return existing.data;
    }
    if (!allowNew) conflict();
    const event = { ...key, ...values, id: randomUUID(), cycle_id: cycleId, occurred_at: now() };
    check((await db.from("ra_worker_report_events").insert(event)).error);
    return event as ReportEvent;
  }

  async function recordIdentification(row: Report, event: ReportEvent) {
    const tenant = tenantOf(scopeOf(row));
    const saved = await db.from("ra_participation").upsert({
      ...tenant, id: event.id, cycle_id: event.cycle_id, stage: "hazard_identification", method: "other",
      method_detail: "근로자 제보", participant_count: 1, participant_roles: "작업자", held_at: row.created_at
    }, { ignoreDuplicates: true });
    check(saved.error);
    const linked = await db.from("ra_worker_report_events").update({ participation_id: event.id })
      .match(tenant).eq("report_id", row.id).eq("id", event.id).select("id").maybeSingle();
    check(linked.error);
    if (!linked.data) conflict();
  }

  async function move(row: Report, status: Status, patch: Body) {
    const { data, error } = await db.from("ra_worker_reports").update({ ...patch, status })
      .match(tenantOf(scopeOf(row))).eq("id", row.id).eq("status", row.status).select("*").maybeSingle<Report>();
    check(error);
    return data ?? conflict();
  }

  /** Records a decision that has no assessment row. Safe to repeat. */
  async function decided(row: Report, kind: "dismissed" | "still_dangerous", actor?: string) {
    check((await db.from("ra_worker_report_events").upsert({
      ...tenantOf(scopeOf(row)), report_id: row.id, event_kind: kind, occurred_at: now(),
      cycle_id: row.cycle_id, actor_user_id: actor ?? null
    }, { onConflict: "report_id,event_kind", ignoreDuplicates: true })).error);
    return row;
  }

  async function dismiss(row: Report, userId: string, reason: string) {
    if (row.status === "dismissed" && row.decline_reason === reason) return decided(row, "dismissed", userId);
    if (row.status !== "received") conflict();
    // An interrupted "accept" may already have written the assessment row. Finish that instead.
    const accepted = await db.from("ra_worker_report_events").select("id")
      .match({ ...tenantOf(scopeOf(row)), report_id: row.id, event_kind: "accepted" }).maybeSingle();
    check(accepted.error);
    if (accepted.data) conflict();
    return decided(await move(row, "dismissed", { decline_reason: reason }), "dismissed", userId);
  }

  async function review(scope: Scope, userId: string, id: string, body: Body) {
    const tenant = tenantOf(scope);
    const { data: row, error } = await db.from("ra_worker_reports").select("*")
      .match(tenant).eq("id", idOf(id)).maybeSingle<Report>();
    check(error);
    if (!row) missing();
    if (body.action === "dismiss") return dismiss(row, userId, sentence(body.reason, 500));
    const cycleId = idOf(body.cycleId);
    if (body.action === "accept") {
      // The manager may reword the hazard, for example to leave out a name. The report itself stays as sent.
      const hazard = body.hazard === undefined ? row.description : sentence(body.hazard, 500);
      const measure = required(body.measure, 1000);
      const due = required(body.dueOn, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(due) || !Number.isFinite(Date.parse(due))
        || new Date(due).toISOString().slice(0, 10) !== due) invalid("기한을 확인해 주세요.");
      if (row.status !== "received") {
        if (row.cycle_id !== cycleId || row.measure !== measure || row.due_on !== due || !row.assessment_id) conflict();
        if (body.hazard !== undefined && (await store.getAssessment(scope, row.assessment_id))?.hazard_text !== hazard) conflict();
        return row;
      }
      const cycle = await store.getCycle(scope, cycleId);
      if (!cycle) missing();
      const event = await reserve(row, "accepted", cycleId, {
        actor_user_id: userId, measure, due_on: due, assessment_id: randomUUID(), action_id: randomUUID()
      }, cycle.status === "draft");
      if (!event.assessment_id || !event.action_id || event.measure !== measure || event.due_on !== due) conflict();
      const shared = { ...tenant, cycle_id: cycleId };
      // A confirmed cycle rejects even an INSERT ... ON CONFLICT DO NOTHING.
      // Only finish the reserved action when its assessment already exists.
      const saved = await store.getAssessment(scope, event.assessment_id);
      if (saved ? saved.cycle_id !== cycleId : cycle.status !== "draft") conflict();
      // A retry after a partial failure may bring new wording. Use it while the cycle is open.
      if (saved && saved.hazard_text !== hazard) {
        if (cycle.status !== "draft") conflict();
        check((await db.from("ra_assessments").update({ hazard_text: hazard }).match(shared).eq("id", saved.id)).error);
      }
      if (!saved) check((await db.from("ra_assessments").upsert({
        ...shared, id: event.assessment_id, task: row.task_label,
        hazard_text: hazard,
        hazard_id: null, acceptable: "unknown", raw_values: {
          origin: { kind: "worker_report", reportKind: row.report_kind },
          extra: { identificationMethod: identifiedBy[row.report_kind], controlMeasure: measure, due }
        }
      }, { ignoreDuplicates: true })).error);
      check((await db.from("ra_actions").upsert({
        ...shared, id: event.action_id, assessment_id: event.assessment_id, measure: measure, due_on: due,
        status: "planned", created_by: userId
      }, { ignoreDuplicates: true })).error);
      await recordIdentification(row, event);
      return move(row, "accepted", {
        cycle_id: cycleId, assessment_id: event.assessment_id, action_id: event.action_id,
        measure, due_on: due, accepted_at: event.occurred_at
      });
    }
    if (body.action !== "action_done") invalid();
    if (row.cycle_id !== cycleId || !row.action_id) conflict();
    const result = required(body.publicResult, 500);
    if (row.status !== "accepted") {
      if (row.action_done_at && row.public_result === result) return row;
      conflict();
    }
    const action = await store.getAction(scope, row.action_id);
    if (!action || action.cycle_id !== cycleId) missing();
    if (action.status === "on_hold") conflict();
    const event = await reserve(row, "action_done", cycleId, { actor_user_id: userId, public_result: result });
    if (event.public_result !== result) conflict();
    const audit = { ...tenant, cycle_id: cycleId, action_id: action.id, created_by: userId, occurred_at: event.occurred_at };
    if (action.status === "planned" || action.status === "redo") {
      check((await db.from("ra_action_events").insert({
        ...audit, from_status: action.status, to_status: "in_progress"
      })).error);
    }
    if (action.status !== "evidence_submitted" && action.status !== "effect_verified") {
      check((await db.from("ra_action_events").insert({
        ...audit, from_status: "in_progress", to_status: "evidence_submitted", evidence_refs: [result]
      })).error);
    }
    return move(row, "action_done", { public_result: result, action_done_at: event.occurred_at });
  }

  return {
    async manager(userId: string, scope: Scope, route: string, id: string, body: Body) {
      await assertLedgerScope(supabaseLedgerScopeReader(client), { userId, ...scope });
      const tenant = tenantOf(scope);
      if (route === "POST report-links") {
        const denied = await requireProcessingAgreement(client, scope.organizationId, "issue-report-link");
        if (denied) throw new LedgerServiceError(denied.status, "processing_agreement_required", "회사 설정에서 개인정보 처리 위탁에 동의해 주세요.");
        const token = secret("pl");
        const linkId = randomUUID();
        const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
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
      if (body.response === "still_dangerous") {
        const row = await mine(link, body.reportId, receipt);
        if (row.status !== "action_done" && row.status !== "still_dangerous") conflict();
        await decided(row.status === "action_done" ? await move(row, "still_dangerous", {}) : row, "still_dangerous");
        return { reportId: row.id, status: "still_dangerous" };
      }
      if (body.response !== "confirmed") invalid();
      const reportId = idOf(body.reportId).toLowerCase();
      const { data, error } = await db.rpc("ra_confirm_worker_report", {
        p_link_id: link.id, p_report_id: reportId, p_receipt_hash: hash(receipt)
      });
      check(error);
      if (data !== reportId) throw new Error("Unexpected confirmation result");
      return { reportId, status: "worker_confirmed" };
    }
  };
}

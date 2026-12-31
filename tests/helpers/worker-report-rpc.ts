// In-memory stand-ins for the worker report functions of migrations 029 and 031.
// The real checks, locks and rollbacks are tested on PostgreSQL in supabase/tests/local.
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
const fail = (code: string) => Response.json({ code }, { status: 400 });

export function workerReportRpc(tables: Record<string, Row[]>, openLink: (row: Row) => boolean) {
  const time = () => new Date().toISOString();
  const tenantOf = (row: Row) => ({ organization_id: row.organization_id, site_id: row.site_id });
  const owned = (a: Row) => tables.ra_worker_reports.find(row => row.id === a.p_report_id
    && row.organization_id === a.p_organization_id && row.site_id === a.p_site_id);
  const mine = (a: Row) => tables.ra_worker_reports.find(row => row.id === a.p_report_id
    && row.link_id === a.p_link_id && row.receipt_hash === a.p_receipt_hash && openLink(row));
  function log(report: Row, kind: string, extra: Row = {}) {
    const row = { id: randomUUID(), ...tenantOf(report), report_id: report.id, cycle_id: report.cycle_id ?? null, event_kind: kind, occurred_at: time(), ...extra };
    tables.ra_worker_report_events.push(row);
    return row;
  }
  function participate(report: Row, event: Row, stage: string, detail: string, heldAt: unknown) {
    tables.ra_participation.push({ ...tenantOf(report), id: event.id, cycle_id: event.cycle_id, stage, method: "other", method_detail: detail,
      participant_count: 1, participant_roles: "작업자", held_at: heldAt });
  }

  const functions: Record<string, (a: Row) => Response> = {
    ra_accept_worker_report(a) {
      const report = owned(a);
      if (!report) return fail("RA006");
      if (report.status !== "received") {
        const row = tables.ra_assessments.find(item => item.id === report.assessment_id);
        const same = report.cycle_id === a.p_cycle_id && report.measure === a.p_measure && report.due_on === a.p_due_on
          && (a.p_hazard === null || row?.hazard_text === a.p_hazard);
        return same ? Response.json(report.id) : fail("RA007");
      }
      const cycle = tables.ra_cycles.find(row => row.id === a.p_cycle_id && row.organization_id === a.p_organization_id && row.site_id === a.p_site_id);
      if (!cycle) return fail("RA006");
      if (cycle.status !== "draft") return fail("RA001");
      const shared = { ...tenantOf(report), cycle_id: cycle.id };
      const row = { ...shared, id: randomUUID(), scale_id: a.p_scale_id, method: a.p_method, hazard_id: null, acceptable: "unknown",
        task: report.task_label, hazard_text: a.p_hazard ?? report.description, raw_values: a.p_raw_values };
      const action = { ...shared, id: randomUUID(), assessment_id: row.id, measure: a.p_measure, due_on: a.p_due_on, status: "planned", created_by: a.p_actor_user_id };
      tables.ra_assessments.push(row);
      tables.ra_actions.push(action);
      const id = randomUUID();
      const event = log(report, "accepted", { id, participation_id: id, cycle_id: cycle.id, actor_user_id: a.p_actor_user_id,
        assessment_id: row.id, action_id: action.id, measure: a.p_measure, due_on: a.p_due_on });
      participate(report, event, "hazard_identification", "근로자 제보", report.created_at);
      Object.assign(report, { status: "accepted", cycle_id: cycle.id, assessment_id: row.id, action_id: action.id,
        measure: a.p_measure, due_on: a.p_due_on, accepted_at: event.occurred_at });
      return Response.json(report.id);
    },
    ra_complete_worker_report(a) {
      const report = owned(a);
      if (!report) return fail("RA006");
      if (report.cycle_id === a.p_cycle_id && report.action_done_at && report.public_result === a.p_result) return Response.json(report.id);
      const action = tables.ra_actions.find(row => row.id === report.action_id);
      if (report.status !== "accepted" || report.cycle_id !== a.p_cycle_id || !action || action.status === "on_hold") return fail("RA007");
      const steps = [["planned", "in_progress"], ["redo", "in_progress"], ["in_progress", "evidence_submitted"]];
      for (const [from, to] of steps) {
        if (action.status !== from) continue;
        tables.ra_action_events.push({ ...tenantOf(report), id: randomUUID(), cycle_id: a.p_cycle_id, action_id: action.id, from_status: from, to_status: to,
          evidence_refs: to === "evidence_submitted" ? [a.p_result] : [], created_by: a.p_actor_user_id, occurred_at: time() });
        action.status = to;
        if (to === "evidence_submitted") action.evidence_refs = [...(action.evidence_refs as unknown[] ?? []), a.p_result];
      }
      const event = log(report, "action_done", { actor_user_id: a.p_actor_user_id, public_result: a.p_result });
      Object.assign(report, { status: "action_done", public_result: a.p_result, action_done_at: event.occurred_at });
      return Response.json(report.id);
    },
    ra_dismiss_worker_report(a) {
      const report = owned(a);
      if (!report) return fail("RA006");
      if (report.status === "dismissed" && report.decline_reason === a.p_reason) return Response.json(report.id);
      if (report.status !== "received") return fail("RA007");
      log(report, "dismissed", { actor_user_id: a.p_actor_user_id });
      Object.assign(report, { status: "dismissed", decline_reason: a.p_reason });
      return Response.json(report.id);
    },
    ra_reject_worker_report_result(a) {
      const report = mine(a);
      if (!report) return fail("RA006");
      if (report.status === "still_dangerous") return Response.json(report.id);
      if (report.status !== "action_done") return fail("RA007");
      log(report, "still_dangerous");
      report.status = "still_dangerous";
      return Response.json(report.id);
    },
    ra_confirm_worker_report(a) {
      const report = mine(a);
      if (!report) return fail("RA006");
      if (report.status === "worker_confirmed") return Response.json(report.id);
      if (report.status !== "action_done") return fail("RA007");
      const id = randomUUID();
      const event = log(report, "worker_confirmed", { id, participation_id: id });
      participate(report, event, "post_control_check", "제보자 조치 결과 확인", event.occurred_at);
      Object.assign(report, { status: "worker_confirmed", worker_confirmed_at: event.occurred_at });
      return Response.json(report.id);
    }
  };
  return (pathname: string, args: Row) => {
    const run = functions[pathname.replace("/rest/v1/rpc/", "")];
    if (!run) throw new Error("Unexpected fixture function " + pathname);
    return run(args);
  };
}

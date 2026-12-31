import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { supabaseLedgerStore, type AssessmentRow } from "@/lib/risk-v0/ledger-store";
import { supabaseLedgerScopeReader } from "@/lib/risk-v0/ledger-scope";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";
import { workerReportRpc } from "./helpers/worker-report-rpc";
import { PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";
import { workerReports } from "@/lib/risk-v0/worker-reports";

type Row = Record<string, unknown>;
const owner = randomUUID(), cycleId = randomUUID(), link = randomUUID();
const scope = { organizationId: randomUUID(), siteId: randomUUID() };
const tenant = { organization_id: scope.organizationId, site_id: scope.siteId };
const token = "pl_" + "a".repeat(64), receipt = "pr_" + "b".repeat(64), other = "pr_" + "c".repeat(64);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const payload = { requestId: randomUUID(), reportKind: "hazard", workerName: "김합성",
  taskKey: hash(link + ":운반"), description: "발판이 깨졌어요" };

// Exercise the real SDK with a capped, failure-injectable in-memory transport.
function fixture() {
  const rows: Record<string, Row[]> = {
    organizations: [{ id: scope.organizationId, owner_id: owner }],
    sites: [{ ...tenant, id: scope.siteId, name: "합성 현장" }],
    processing_agreements: [{ ...tenant, version: PROCESSING_AGREEMENT_VERSION }],
    ra_report_links: [{ ...tenant, id: link, token_hash: hash(token), expires_at: "2099-01-01" }],
    ra_cycles: [{ ...tenant, id: cycleId, status: "draft", revision_no: 1, cycle_label: "겨울" }],
    ra_assessments: [{ ...tenant, id: randomUUID(), cycle_id: cycleId, task: "운반", raw_values: {} }],
    ra_source_bindings: [], ra_scales: [], ra_sharing: [], ra_decisions: [], ra_artifacts: [],
    ra_actions: [], ra_participation: [], ra_worker_reports: [], ra_worker_report_events: [], ra_action_events: []
  };
  let failure = "";
  let attempt = 1;
  const calls: Row[] = [];
  const rpc = workerReportRpc(rows, () => failure !== "inactive");
  const db = createClient<WorkspaceDatabase>("https://offline.invalid", "fixture", {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const req = new Request(input, init);
      const { pathname, searchParams: q } = new URL(req.url);
      if (pathname.startsWith("/rest/v1/rpc/")) {
        const args: Row = await req.json();
        if (pathname.endsWith("/ra_confirm_worker_report")) calls.push(args);
        if (failure === "storage" || failure === pathname.split("/").at(-1)) return Response.json({ code: "offline" }, { status: 400 });
        const reply = rpc(pathname, args);
        // The database finished, but the reply never arrived.
        if (failure === "lost reply") {
          failure = "";
          return Response.json({ code: "offline" }, { status: 400 });
        }
        return reply;
      }
      const table = pathname.split("/").at(-1)!;
      if (failure === req.method + " " + table && --attempt === 0) {
        failure = "";
        return Response.json({ code: "offline" }, { status: 400 });
      }
      const data = rows[table];
      if (!data) throw new Error("Unexpected fixture table: " + table);
      const selected = data.filter(row => [...q].every(([k, v]) => {
        if (v.startsWith("eq.")) return row[k] === v.slice(3);
        if (v.startsWith("in.(")) return v.slice(4, -1).split(",").includes(String(row[k]));
        return true;
      }));
      if (req.method === "POST") {
        const row: Row = await req.json();
        const keys = (q.get("on_conflict") ?? "id").split(",");
        if (!data.some(r => keys.every(k => row[k] && row[k] === r[k]))) data.push({ id: randomUUID(), ...row });
        if (table === "ra_action_events") rows.ra_actions[0].status = row.to_status;
        return Response.json(req.headers.get("accept")?.includes("vnd.pgrst.object") ? row : [row]);
      }
      if (req.method === "DELETE") {
        rows[table] = data.filter(row => !selected.includes(row));
        return new Response(null, { status: 204 });
      }
      if (req.method === "PATCH") {
        const patch: Row = await req.json();
        for (const row of selected) Object.assign(row, patch);
      }
      const offset = Number(q.get("offset"));
      return Response.json(selected.slice(offset, offset + Number(q.get("limit") ?? 1000)));
    } }
  });
  const api = workerReports(db);
  const participate = async (route: string, body: Row, credential: string) =>
    api.participate(await api.linkOfToken(token), route, body, credential);
  function outputs() {
    const files = memoryRiskFileStore("http://127.0.0.1");
    const jobs: OfficeJobRequest[] = [];
    const service = createLedgerService({ store: supabaseLedgerStore(db), scopeReader: supabaseLedgerScopeReader(db),
      files: files.store, runJob: fakeWorker(files, jobs), newId: randomUUID });
    return { service, jobs };
  }
  async function workbookRows() {
    const { service, jobs } = outputs();
    await service.exportStandardWorkbook(owner, scope, { cycleId });
    const spec = jobs[0].args?.spec as XlsxSpec;
    return spec.sheets.find(sheet => sheet.name === "5 참여 기록")!.rows!;
  }
  const send = (extra: Row = {}) => participate("POST reports", { ...payload, ...extra }, receipt);
  const review = (action: string, extra: Row) => api.manager(owner, scope, "POST worker-reports/:id",
    String(rows.ra_worker_reports[0].id), { cycleId, action, ...extra });
  const accept = (measure = "발판 교체") => review("accept", { measure, dueOn: "2026-12-26" });
  const done = (publicResult = "교체했어요") => review("action_done", { publicResult });
  const confirm = () => participate("POST responses", { reportId: rows.ra_worker_reports[0].id, response: "confirmed" }, receipt);
  return { rows, api, participate, send, accept, done, confirm, calls, workbookRows, outputs, fail: (op: string, nth = 1) => { failure = op; attempt = nth; } };
}

it("repairs a missing receipt event without changing the report or receipt date", async () => {
  const f = fixture();
  f.fail("POST ra_worker_report_events");
  await expect(f.send()).rejects.toThrow();
  await f.send();
  await f.send();
  expect(f.rows.ra_worker_reports).toHaveLength(1);
  expect(f.rows.ra_worker_report_events).toMatchObject([{ event_kind: "received", occurred_at: f.rows.ra_worker_reports[0].created_at }]);
});

it("repeats a decision whose reply was lost, even after the cycle closes", async () => {
  const f = fixture();
  await f.send();
  f.fail("lost reply");
  await expect(f.accept()).rejects.toThrow();
  f.rows.ra_cycles[0].status = "confirmed";
  await f.accept();
  await expect(f.accept("다른 대책")).rejects.toMatchObject({ status: 409 });
  f.fail("lost reply");
  await expect(f.done()).rejects.toThrow();
  await f.done();
  expect(f.rows.ra_assessments).toHaveLength(2);
  expect(f.rows.ra_actions).toHaveLength(1);
  expect(f.rows.ra_action_events).toHaveLength(2);
  expect(f.rows.ra_participation).toHaveLength(1);
  expect(f.rows.ra_worker_reports[0]).toMatchObject({ status: "action_done", action_id: f.rows.ra_actions[0].id });
});

it("rates a reported hazard on the cycle's own scale and lets workers report after the cycle is confirmed", async () => {
  const f = fixture();
  const scale = { ...tenant, id: randomUUID(), cycle_id: cycleId, scale_key: "3x3", name: "3×3", method: "빈도·강도", formula: "product" };
  f.rows.ra_scales.push(scale);
  f.rows.ra_assessments[0].scale_id = scale.id;
  await f.send();
  await f.accept();
  expect(f.rows.ra_assessments[1]).toMatchObject({ scale_id: scale.id, method: "빈도·강도", acceptable: "unknown" });
  f.rows.ra_cycles[0].status = "confirmed";
  expect(await f.participate("GET", {}, "")).toMatchObject({ tasks: [{ label: "운반" }] });
  const late = f.participate("POST reports", { ...payload, requestId: randomUUID() }, other);
  await expect(late).resolves.toMatchObject({ status: "received" });
});

it.each(["draft", "confirmed"])("keeps the %s workbook and records unchanged on RPC failure, then confirms once", async status => {
  const f = fixture();
  await f.send();
  await f.accept();
  await f.done();
  f.rows.ra_cycles[0].status = status;
  const reportId = f.rows.ra_worker_reports[0].id;
  const records = () => [f.rows.ra_worker_reports, f.rows.ra_worker_report_events, f.rows.ra_participation];
  const before = structuredClone(records());
  const original = await f.workbookRows();
  expect(original).toEqual([expect.objectContaining({ step: "유해ㆍ위험 요인 파악", participants: expect.stringContaining(payload.workerName) })]);
  for (const failure of ["inactive", "storage"]) {
    f.fail(failure);
    if (failure === "inactive") await expect(f.confirm()).rejects.toMatchObject({ status: 404 });
    else await expect(f.confirm()).rejects.toThrow("Report storage failed");
    expect(records()).toEqual(before);
    expect(await f.workbookRows()).toEqual(original);
    expect(await f.participate("GET mine", { reportId }, receipt)).toMatchObject({ reports: [{ status: "action_done" }] });
  }
  f.fail("");
  const expected = { reportId, status: "worker_confirmed" };
  await expect(f.confirm()).resolves.toEqual(expected);
  const after = structuredClone(records());
  await expect(f.confirm()).resolves.toEqual(expected);
  expect(records()).toEqual(after);
  expect(f.calls).toEqual(Array(4).fill({ p_report_id: reportId, p_link_id: link, p_receipt_hash: hash(receipt) }));
  expect(f.rows.ra_participation).toHaveLength(2);
  const evidence = f.rows.ra_participation[1];
  expect(f.rows.ra_worker_reports[0]).toMatchObject({ status: "worker_confirmed", worker_confirmed_at: evidence.held_at });
  expect(f.rows.ra_worker_report_events.filter(e => e.event_kind === "worker_confirmed")).toEqual([
    expect.objectContaining({ occurred_at: evidence.held_at, participation_id: evidence.id })
  ]);
  expect(await f.workbookRows()).toEqual([...original, expect.objectContaining({
    step: expect.stringContaining("이행 후"), participants: expect.stringContaining(payload.workerName)
  })]);
});

it("does not reserve a rejected result on hold", async () => {
  const f = fixture();
  await f.send();
  await f.accept();
  f.rows.ra_actions[0].status = "on_hold";
  await expect(f.done("보류 결과")).rejects.toMatchObject({ status: 409 });
  expect(JSON.stringify(f.rows.ra_worker_report_events)).not.toContain("보류 결과");
  f.rows.ra_actions[0].status = "in_progress";
  await f.done("정정 결과");
  expect(f.rows.ra_worker_reports[0].public_result).toBe("정정 결과");
});

it.each([{ description: "다른 내용" }, { workerName: "다른이" }, { taskKey: "other" }])("rejects changed submissions for the same ticket %o", async change => {
  const f = fixture();
  await f.send();
  await expect(f.send(change)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("내용") });
  expect(f.rows.ra_worker_reports).toHaveLength(1);
});

it("keeps the pending report after a full page of reports", async () => {
  const f = fixture();
  await f.send();
  const data = f.rows.ra_worker_reports;
  data.unshift(...Array.from({ length: 1000 }, () => ({ ...data[0], id: randomUUID(), status: "accepted" })));
  const list = await f.api.manager(owner, scope, "GET worker-reports", "", {});
  expect(list).toMatchObject({ reports: expect.arrayContaining([expect.objectContaining({ status: "received" })]) });
});

it("returns authorized tickets when one ticket in a batch has expired", async () => {
  const f = fixture();
  await f.send();
  const reportId = f.rows.ra_worker_reports[0].id;
  const tickets = [{ reportId, receipt }, { reportId: randomUUID(), receipt }];
  const data = await f.participate("POST mine", { tickets }, "");
  expect(data).toMatchObject({ reports: [{ id: reportId, description: payload.description }] });
  expect(JSON.stringify(data)).not.toContain(payload.workerName);
  expect(JSON.stringify(data)).not.toContain(receipt);
});

it("lists an anonymous report in the workbook's participation records as an anonymous participant", async () => {
  const f = fixture();
  await f.send({ workerName: undefined, anonymous: true });
  await f.accept();
  await f.done();
  await f.confirm();
  expect(f.rows.ra_worker_reports[0]).toMatchObject({ anonymous: true, worker_name: null, status: "worker_confirmed" });
  expect(await f.workbookRows()).toEqual([
    expect.objectContaining({ step: "유해ㆍ위험 요인 파악", participants: "1명 · 작업자 · 익명 참여" }),
    expect.objectContaining({ step: expect.stringContaining("이행 후"), participants: "1명 · 작업자 · 익명 참여" })
  ]);
});

it("filters mismatched receipt pairs", async () => {
  const f = fixture();
  await f.send();
  const reportId = f.rows.ra_worker_reports[0].id;
  const tickets = [{ reportId, receipt: other }, { reportId: randomUUID(), receipt }];
  expect(await f.participate("POST mine", { tickets }, "")).toEqual({ reports: [] });
});

it("refuses a premature confirmation or a mismatched receipt without any confirmation writes", async () => {
  const f = fixture();
  await f.send();
  await f.accept();
  await expect(f.confirm()).rejects.toMatchObject({ status: 409 });
  await f.done();
  const body = { reportId: f.rows.ra_worker_reports[0].id, response: "confirmed" };
  await expect(f.participate("POST responses", body, other)).rejects.toMatchObject({ status: 404 });
  expect(f.rows.ra_worker_report_events.map(e => e.event_kind)).not.toContain("worker_confirmed");
  expect(f.rows.ra_participation).toHaveLength(1);
});

it("recovers the original receipt on a changed retry after the event insert failed", async () => {
  const f = fixture();
  f.fail("POST ra_worker_report_events");
  await expect(f.send()).rejects.toThrow();
  const reportId = f.rows.ra_worker_reports[0].id;
  await expect(f.send({ description: "수정 내용" })).rejects.toMatchObject({
    code: "REPORT_CONTENT_CHANGED", details: { reportId }
  });
  expect(f.rows.ra_worker_report_events).toMatchObject([{ report_id: reportId, event_kind: "received" }]);
});

it("requires the revised annex only to issue a new participation link", async () => {
  const f = fixture();
  f.rows.processing_agreements[0].version = "2026-12-16";
  await expect(f.api.manager(owner, scope, "POST report-links", "", {})).rejects.toMatchObject({ status: 409 });
  await expect(f.send()).rejects.toMatchObject({ status: 404 });
  expect(f.rows.ra_worker_reports).toHaveLength(0);
  f.rows.processing_agreements[0].version = "2026-12-24";
  f.rows.processing_agreements.push({ organization_id: randomUUID(), version: PROCESSING_AGREEMENT_VERSION });
  await expect(f.api.manager(owner, scope, "POST report-links", "", {})).rejects.toMatchObject({ status: 409 });
  await expect(f.send()).resolves.toHaveProperty("reportId");
  f.rows.processing_agreements.push({ ...tenant, version: PROCESSING_AGREEMENT_VERSION });
  await expect(f.api.manager(owner, scope, "POST report-links", "", {})).resolves.toHaveProperty("token");
  await expect(f.send()).resolves.toHaveProperty("reportId");
});

it("keeps the name field out of the assessment sheets and all meeting, broadcast, education and TBM inputs", async () => {
  const f = fixture();
  await f.send({ workerName: "허준", description: "발판 파손" });
  await f.accept();
  const { service, jobs } = f.outputs();
  const input = { cycleId, siteName: "합성 현장" };
  await service.exportStandardWorkbook(owner, scope, input);
  const spec = jobs[0].args?.spec as XlsxSpec;
  for (const index of [2, 3]) {
    const content = JSON.stringify(spec.sheets[index]);
    expect(content).toContain("발판 파손");
    expect(content).not.toContain("허준");
  }
  Object.assign(f.rows.ra_cycles[0], { status: "confirmed", measures_completed_on: "2026-12-23", confirmed_at: "2026-12-23T00:00:00Z", confirmed_by_name: "합성" });
  for (const kind of ["pre", "final", "broadcast"]) await service.exportMeeting(owner, scope, { ...input, kind });
  await service.exportEducation(owner, scope, { ...input, educationDate: "2026-12-23", course: "hire" });
  await service.exportTbm(owner, scope, { ...input, workDate: "2026-12-23" });
  expect(jobs.slice(1)).toHaveLength(5);
  for (const job of jobs.slice(1)) {
    const snapshot = JSON.stringify(job.args?.snapshot);
    expect(snapshot).toContain("발판 파손");
    expect(snapshot).not.toContain("허준");
  }
}, 60_000);

it("keeps RQ-P01 for anonymous participation through confirmation and clears it for a named report", async () => {
  const f = fixture();
  const { service } = f.outputs();
  const missing = async () => (await service.quality(owner, scope, cycleId)).findings.some(item => item.ruleId === "RQ-P01");
  await f.send({ workerName: undefined, anonymous: true });
  await f.accept();
  expect.soft(await missing()).toBe(true);
  await f.done();
  await f.confirm();
  expect.soft(await missing()).toBe(true);
  const records = await service.listRecords(owner, scope, cycleId);
  expect(records.participation).toMatchObject([
    { fromWorkerReport: true, anonymous: true, stage: "hazard_identification" },
    { fromWorkerReport: true, anonymous: true, stage: "post_control_check" }
  ]);
  const named = await f.send({ requestId: randomUUID(), workerName: "실명작업자" });
  if (!("reportId" in named)) throw new Error("Missing receipt for named report");
  await f.api.manager(owner, scope, "POST worker-reports/:id", String(named.reportId),
    { cycleId, action: "accept", measure: "발판 보강", dueOn: "2026-12-26" });
  expect(await missing()).toBe(false);
  const mixed = await service.listRecords(owner, scope, cycleId);
  expect(JSON.stringify(mixed)).not.toContain("실명작업자");
  expect(mixed.participation.filter(row => "anonymous" in row && row.anonymous)).toHaveLength(2);
});

it("offers the tasks of open cycles and of the cycle confirmed last, skipping one that names no task", async () => {
  const f = fixture();
  const cycle = (task: string | null, confirmed_at: string | null) => {
    const id = randomUUID();
    f.rows.ra_cycles.push({ ...tenant, id, status: confirmed_at ? "confirmed" : "draft", confirmed_at, cycle_label: id });
    f.rows.ra_assessments.push({ ...tenant, id: randomUUID(), cycle_id: id, task, raw_values: {} });
  };
  const labels = async () => {
    const page = await f.participate("GET", {}, "");
    return "tasks" in page ? page.tasks?.map(t => t.label) : [];
  };
  // Listed newest-created first, but the second one was confirmed later.
  cycle("세척", "2026-12-20T00:00:00Z");
  cycle("하역", "2026-12-21T00:00:00Z");
  expect(await labels()).toEqual(["운반", "하역"]);
  f.rows.ra_cycles[0].status = "confirmed";
  f.rows.ra_cycles[0].confirmed_at = "2026-12-19T00:00:00Z";
  cycle(null, "2026-12-22T00:00:00Z");
  expect(await labels()).toEqual(["하역"]);
  // Picked before the list changed.
  expect(await f.send()).toMatchObject({ status: "received" });
});

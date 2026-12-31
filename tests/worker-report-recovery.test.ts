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
  // Model the RPC boundary. The PostgreSQL failure triggers live in supabase/tests/local.
  function confirmation(args: Row) {
    calls.push(args);
    const report = rows.ra_worker_reports.find(r => r.id === args.p_report_id &&
      r.link_id === args.p_link_id && r.receipt_hash === args.p_receipt_hash);
    if (!report || failure === "inactive") return Response.json({ code: "RA006" }, { status: 400 });
    if (report.status === "worker_confirmed") return Response.json(report.id);
    if (report.status !== "action_done") return Response.json({ code: "RA007" }, { status: 400 });
    const id = randomUUID(), time = new Date().toISOString();
    const shared = { ...tenant, cycle_id: report.cycle_id, id };
    const event = { ...shared, event_kind: "worker_confirmed", occurred_at: time, report_id: report.id };
    const record = { ...shared, stage: "post_control_check", method: "other", method_detail: "제보자 조치 결과 확인",
      held_at: time, participant_roles: "작업자", participant_count: 1 };
    if (failure) return Response.json({ code: "offline" }, { status: 400 });
    rows.ra_worker_report_events.push({ ...event, participation_id: id });
    rows.ra_participation.push(record);
    Object.assign(report, { status: "worker_confirmed", worker_confirmed_at: time });
    return Response.json(report.id);
  }
  const db = createClient<WorkspaceDatabase>("https://offline.invalid", "fixture", {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const req = new Request(input, init);
      const { pathname, searchParams: q } = new URL(req.url);
      if (req.method === "POST" && pathname === "/rest/v1/rpc/ra_confirm_worker_report") {
        return confirmation(await req.json());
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

it.each(["POST ra_actions", "POST ra_participation", "PATCH ra_worker_reports"])("finishes acceptance after %s fails and the cycle closes", async op => {
  const f = fixture();
  await f.send();
  f.fail(op);
  await expect(f.accept()).rejects.toThrow();
  f.rows.ra_cycles[0].status = "confirmed";
  await f.accept();
  await f.accept();
  expect(f.rows.ra_assessments).toHaveLength(2);
  expect(f.rows.ra_actions).toHaveLength(1);
  expect(f.rows.ra_participation).toHaveLength(1);
  expect(f.rows.ra_worker_reports[0]).toMatchObject({ status: "accepted", action_id: f.rows.ra_actions[0].id });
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

it("accepts a short name that reads as an ordinary word and rejects it with a title", async () => {
  const f = fixture();
  for (const description of ["하나 씨가 직접 확인", "하나님이 발견", "하 나 씨 발견", "하나씨입니다"]) {
    await expect(f.send({ workerName: "하나", description })).rejects.toMatchObject({ status: 400 });
  }
  const description = "발판 하나 깨졌어요. 고정 나사 하나가 빠졌어요";
  await f.send({ workerName: "하나", description });
  const reportId = f.rows.ra_worker_reports[0].id;
  expect(await f.participate("GET mine", { reportId }, receipt)).toMatchObject({ reports: [{ description: description.replaceAll("하나", "작업자") }] });
  await f.accept("하나씩 고정");
  await f.done("하나씩 확인");
  expect(f.rows.ra_assessments[1]).toMatchObject({ hazard_text: description.replaceAll("하나", "작업자") });
  const g = fixture();
  await expect(g.send({ workerName: "김하나", description: "확인자 김하나" })).rejects.toMatchObject({ status: 400 });
  await g.send({ workerName: "김하나", description: "발판 하나 깨졌어요" });
});

it.each(["김 합성", "김·합성", "김\u200b합성", "김합성".normalize("NFD")])("keeps alternative spelling %s out of assessment and public output", async name => {
  const f = fixture();
  await f.send();
  const report = f.rows.ra_worker_reports[0];
  report.description = name + "님이 발견한 발판 파손";
  const mine = await f.participate("GET mine", { reportId: report.id }, receipt);
  await expect(f.accept(name + " 점검")).rejects.toMatchObject({ status: 400 });
  await f.accept();
  await expect(f.done(name + " 확인")).rejects.toMatchObject({ status: 400 });
  for (const item of [mine, f.rows.ra_assessments[1]]) {
    expect(JSON.stringify(item)).toContain("발판 파손");
    expect(JSON.stringify(item)).not.toContain(name);
  }
});

it("treats names containing punctuation literally and filters mismatched receipt pairs", async () => {
  const f = fixture();
  await expect(f.send({ workerName: "A+B", description: "제보자 A+B 점검" })).rejects.toMatchObject({ status: 400 });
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

it("keeps the hazard and removes name variants from meeting, broadcast, training and TBM inputs", async () => {
  const f = fixture();
  await f.send();
  f.rows.ra_worker_reports[0].description = "김·합 성입니다. 발판이 깨졌어요";
  await f.accept();
  const ledger = memoryLedger([{ id: scope.organizationId, name: "합성 조직", owner_id: owner }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 현장" }]);
  const files = memoryRiskFileStore("http://127.0.0.1");
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, scopeReader: ledger.reader, files: files.store,
    runJob: fakeWorker(files, jobs), newId: randomUUID });
  const { cycle } = await service.createCycle(owner, scope, { cycleLabel: "겨울", assessmentType: "ad_hoc" });
  const day = "2026-12-23";
  Object.assign(ledger.tables.cycles[0], { status: "confirmed", confirmed_at: day, measures_completed_on: day });
  ledger.tables.assessments.push({ ...f.rows.ra_assessments[1], cycle_id: cycle.id } as AssessmentRow);
  const input = { cycleId: cycle.id };
  for (const kind of ["pre", "final", "broadcast"]) await service.exportMeeting(owner, scope, { ...input, kind });
  await service.exportEducation(owner, scope, { ...input, educationDate: day, course: "hire" });
  await service.exportTbm(owner, scope, { ...input, workDate: day });
  expect(jobs).toHaveLength(5);
  for (const job of jobs) {
    const snapshot = JSON.stringify(job.args?.snapshot);
    expect(snapshot, job.op).toContain("발판이 깨졌어요");
    expect(snapshot.replace(/[·\s]/gu, ""), job.op).not.toContain(payload.workerName);
  }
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

it("sends a masked hazard to both workbook sheets and all meeting, broadcast, education and TBM inputs", async () => {
  const f = fixture();
  await f.send({ workerName: "허준", description: "허준이 직접 확인한 발판 파손" });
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

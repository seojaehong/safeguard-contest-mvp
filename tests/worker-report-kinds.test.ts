import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workerReportHttp, type Row } from "./helpers/worker-report-http";

let f: ReturnType<typeof workerReportHttp>;
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
  f = workerReportHttp();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const named = (taskKey: unknown, extra: Row = {}) => ({
  requestId: randomUUID(), workerName: "김합성", taskKey, reportKind: "hazard", description: "발판 깨짐", ...extra
});
async function opened() {
  const link = await f.issue();
  const phone = f.device();
  await phone.open(link.token);
  const site = await phone.call("GET");
  return { phone, taskKey: (site.body.tasks as { key: string }[])[0].key };
}
const review = (id: unknown, action: string, extra: Row) =>
  f.manager("POST", "worker-reports/" + id, { cycleId: f.cycleId, action, ...extra });
async function inbox(id: unknown) {
  const list = await f.manager("GET", "worker-reports");
  return (list.body.reports as Row[]).find(row => row.id === id);
}

it.each([
  ["hazard", "근로자 제보"],
  ["near_miss", "근로자 제보(아차사고, 고시 제10조제3항)"],
  ["suggestion", "근로자 제보(개선 제안)"]
])("takes a %s report into the assessment with its kind", async (reportKind, identificationMethod) => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", named(taskKey, { reportKind }));
  expect(sent.status).toBe(201);
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  expect(f.tables.ra_worker_reports).toMatchObject([{ report_kind: reportKind }]);
  expect((await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt)).body.reports).toMatchObject([{ reportKind }]);
  expect(await inbox(reportId)).toMatchObject({ reportKind });
  expect((await review(reportId, "accept", { measure: "발판 교체", dueOn: "2026-12-26" })).status).toBe(200);
  expect(f.tables.ra_assessments.at(-1)).toMatchObject({ hazard_text: "발판 깨짐", raw_values: {
    origin: { kind: "worker_report", reportKind }, extra: { identificationMethod, controlMeasure: "발판 교체" }
  } });
  // The record label is what the ledger looks for, so it stays the same for every kind.
  expect(f.tables.ra_participation).toMatchObject([{ stage: "hazard_identification", method: "other", method_detail: "근로자 제보" }]);
});

it("refuses an unknown report kind", async () => {
  const { phone, taskKey } = await opened();
  for (const reportKind of ["incident", "HAZARD", "", undefined, 1]) {
    expect((await phone.call("POST", "/reports", named(taskKey, { reportKind }))).status).toBe(400);
  }
  expect(f.tables.ra_worker_reports).toEqual([]);
});

it("treats a changed kind on a retry as changed content", async () => {
  const { phone, taskKey } = await opened();
  const body = named(taskKey), receipt = "pr_" + "b".repeat(64);
  expect((await phone.call("POST", "/reports", body, receipt)).status).toBe(201);
  const res = await phone.call("POST", "/reports", { ...body, reportKind: "near_miss" }, receipt);
  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ code: "REPORT_CONTENT_CHANGED" });
  expect(f.tables.ra_worker_reports).toMatchObject([{ report_kind: "hazard" }]);
});

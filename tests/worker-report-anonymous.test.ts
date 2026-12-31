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
const hidden = (taskKey: unknown, extra: Row = {}) => ({
  requestId: randomUUID(), anonymous: true, taskKey, reportKind: "hazard", description: "발판 깨짐", ...extra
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

it("stores no name for a report sent with the name hidden and shows it as anonymous to the manager", async () => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", hidden(taskKey));
  expect(sent.status).toBe(201);
  expect(f.tables.ra_worker_reports).toMatchObject([{ anonymous: true, worker_name: null }]);
  expect(await inbox(sent.body.reportId)).toMatchObject({ anonymous: true, workerName: null, description: "발판 깨짐" });
  // A name stays the default.
  const open = await phone.call("POST", "/reports", named(taskKey));
  expect(f.tables.ra_worker_reports[1]).toMatchObject({ anonymous: false, worker_name: "김합성" });
  expect(await inbox(open.body.reportId)).toMatchObject({ anonymous: false, workerName: "김합성" });
});

it("refuses a name sent with the hidden choice, and a missing name without it", async () => {
  const { phone, taskKey } = await opened();
  for (const body of [
    hidden(taskKey, { workerName: "김합성" }), hidden(taskKey, { anonymous: "true" }), hidden(taskKey, { anonymous: 1 }),
    named(taskKey, { workerName: undefined }), named(taskKey, { workerName: "", anonymous: false })
  ]) {
    expect((await phone.call("POST", "/reports", body)).status).toBe(400);
  }
  expect(f.tables.ra_worker_reports).toEqual([]);
});

it("carries an anonymous report through action and confirmation as an unnamed worker", async () => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", hidden(taskKey));
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  // Without a name there is nothing to compare the manager's text with.
  expect((await review(reportId, "accept", { measure: "발판 교체", dueOn: "2026-12-26" })).status).toBe(200);
  expect((await review(reportId, "action_done", { publicResult: "교체했어요" })).status).toBe(200);
  expect((await phone.call("POST", "/responses", { reportId, response: "confirmed" }, receipt)).body)
    .toEqual({ reportId, status: "worker_confirmed" });
  const mine = await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt);
  expect(mine.body.reports).toMatchObject([{ description: "발판 깨짐", publicResult: "교체했어요", status: "worker_confirmed" }]);
  expect(mine.body.reports).not.toHaveProperty("0.workerName");
  expect(f.tables.ra_participation).toMatchObject([
    { method_detail: "근로자 제보", participant_count: 1, participant_roles: "작업자" },
    { method_detail: "제보자 조치 결과 확인", participant_count: 1, participant_roles: "작업자" }
  ]);
  expect(f.tables.ra_worker_reports[0]).toMatchObject({ anonymous: true, worker_name: null });
});

it("treats a changed hidden choice on a retry as changed content", async () => {
  const { phone, taskKey } = await opened();
  const body = named(taskKey), receipt = "pr_" + "b".repeat(64);
  const first = await phone.call("POST", "/reports", body, receipt);
  expect(first.status).toBe(201);
  expect((await phone.call("POST", "/reports", body, receipt)).body).toMatchObject({ reportId: first.body.reportId });
  const res = await phone.call("POST", "/reports", { ...body, workerName: undefined, anonymous: true }, receipt);
  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ code: "REPORT_CONTENT_CHANGED" });
  expect(f.tables.ra_worker_reports).toMatchObject([{ anonymous: false, worker_name: "김합성" }]);
});


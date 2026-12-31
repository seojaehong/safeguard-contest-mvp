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

async function reported(extra: Row = {}) {
  const link = await f.issue();
  const phone = f.device();
  await phone.open(link.token);
  const [{ key }] = (await phone.call("GET")).body.tasks as { key: string }[];
  const sent = await phone.call("POST", "/reports", {
    requestId: randomUUID(), workerName: "김합성", taskKey: key, reportKind: "hazard", description: "발판 깨짐", ...extra
  });
  expect(sent.status).toBe(201);
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  const mine = async () => ((await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt)).body.reports as Row[])[0];
  const respond = (response: string, credential = receipt) => phone.call("POST", "/responses", { reportId, response }, credential);
  return { reportId, link, mine, respond };
}
const review = (id: unknown, body: Row) => f.manager("POST", "worker-reports/" + id, { cycleId: f.cycleId, ...body });
const accept = { action: "accept", measure: "발판 교체", dueOn: "2026-12-26" };
const events = (kind: string) => f.tables.ra_worker_report_events.filter(e => e.event_kind === kind);

it.each([
  ["유리", "유리창이 깨져 있어요"],
  ["하나", "안전모 하나 부족, 나사 하나씩 빠짐"],
  ["안전모", "안전모입니다. 끈이 끊어졌어요"],
])("takes the report of %s as written: %s", async (workerName, description) => {
  const { reportId, mine } = await reported({ workerName, description });
  expect(await mine()).toMatchObject({ description });
  expect((await review(reportId, { ...accept, measure: workerName + " 교체" })).status).toBe(200);
  expect(f.tables.ra_assessments.at(-1)).toMatchObject({ hazard_text: description });
  expect(f.tables.ra_actions.at(-1)).toMatchObject({ measure: workerName + " 교체" });
});

it("puts the manager's wording in the assessment and keeps the report as sent", async () => {
  const { reportId, mine } = await reported({ description: "김합성이 본 발판 깨짐" });
  const res = await review(reportId, { ...accept, hazard: "하역장\n발판 깨짐" });
  expect(res.status).toBe(200);
  expect(f.tables.ra_assessments.at(-1)).toMatchObject({ hazard_text: "하역장 발판 깨짐" });
  expect(f.tables.ra_worker_reports[0]).toMatchObject({ description: "김합성이 본 발판 깨짐" });
  expect(await mine()).toMatchObject({ description: "김합성이 본 발판 깨짐" });
  expect((await review(reportId, { ...accept, hazard: "하역장 발판 깨짐" })).status).toBe(200);
  expect((await review(reportId, { ...accept, hazard: "다른 말" })).status).toBe(409);
  expect((await review((await reported()).reportId, { ...accept, hazard: "  " })).status).toBe(400);
});

it("closes a report without an assessment row, keeps the reason for the worker and refuses to reopen it", async () => {
  const { reportId, mine, respond } = await reported();
  const assessments = structuredClone(f.tables.ra_assessments);
  for (const reason of [undefined, "", "   "]) expect((await review(reportId, { action: "dismiss", reason })).status).toBe(400);
  const reason = "이미 12월 정기 평가에 있는 위험이에요";
  for (let i = 0; i < 2; i++) {
    expect((await review(reportId, { action: "dismiss", reason })).body).toMatchObject({ report: { status: "dismissed", declineReason: reason } });
  }
  expect(events("dismissed")).toHaveLength(1);
  expect(await mine()).toMatchObject({ status: "dismissed", declineReason: reason });
  expect((await review(reportId, { action: "dismiss", reason: "다른 사유" })).status).toBe(409);
  expect((await review(reportId, accept)).status).toBe(409);
  expect((await respond("still_dangerous")).status).toBe(409);
  expect(f.tables.ra_assessments).toEqual(assessments);
  expect(f.tables.ra_participation).toEqual([]);
});

it("does not dismiss a report that is already in the assessment", async () => {
  const { reportId } = await reported();
  await review(reportId, accept);
  expect((await review(reportId, { action: "dismiss", reason: "중복" })).status).toBe(409);
  expect(events("dismissed")).toEqual([]);
});

it("returns a report to the manager when the worker still sees the danger", async () => {
  const { reportId, link, mine, respond } = await reported();
  expect((await respond("still_dangerous")).status).toBe(409);
  await review(reportId, accept);
  await review(reportId, { action: "action_done", publicResult: "교체했어요" });
  expect((await respond("still_dangerous", "pr_" + "a".repeat(64))).status).toBe(404);
  expect((await respond("maybe")).status).toBe(400);
  const before = structuredClone(f.tables.ra_participation);
  for (let i = 0; i < 2; i++) {
    expect((await respond("still_dangerous")).body).toEqual({ reportId, status: "still_dangerous" });
  }
  expect(events("still_dangerous")).toHaveLength(1);
  expect(await mine()).toMatchObject({ status: "still_dangerous", publicResult: "교체했어요" });
  // It is not a confirmation, so it adds no participation record and cannot become one.
  expect(f.tables.ra_participation).toEqual(before);
  expect((await respond("confirmed")).status).toBe(409);
  await f.manager("DELETE", "report-links/" + link.id);
  expect((await respond("still_dangerous")).status).toBe(404);
});

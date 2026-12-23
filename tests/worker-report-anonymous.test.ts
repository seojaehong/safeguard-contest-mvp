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

it.each([
  ["하나", "안전모 하나 부족", 201],
  ["허준", "허준이 직접 확인", 201],
  ["허준", "제보자 허준입니다. 발판 파손", 400],
  ["허준", "확인자 허준", 400],
  ["허준", "허준 씨가 확인", 400],
  ["허준", "허준님이 확인", 400],
  ["김가람", "김가람입니다. 발판 파손", 400],
  ["AB", "ＡＢ입니다. ⚠️", 400],
  ["허준", "저는 허 준", 400],
  ["이슬", "제 이름은 이슬", 400],
  ["안전모", "안전모 부족", 201]
] as const)("checks reporter context for %s in %s", async (workerName, description, status) => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", named(taskKey, { workerName, description }));
  expect(sent.status).toBe(status);
  if (status === 400) expect(f.tables.ra_worker_reports).toHaveLength(0);
});

it("masks every spelling in inbox and downstream assessment and action fields, even for old reports", async () => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", named(taskKey, { workerName: "AB" }));
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  Object.assign(f.tables.ra_worker_reports[0], {
    description: "제보자 ＡＢ입니다. ab이 확인 A\nB", task_label: "작업AB구역"
  });
  expect(await inbox(reportId)).toMatchObject({
    workerName: "AB", description: "제보자 작업자입니다. 작업자이 확인 작업자", taskLabel: "작업작업자구역"
  });
  expect((await review(reportId, "accept", { measure: "구역AB 교체", dueOn: "2026-12-26" })).status).toBe(200);
  expect(f.tables.ra_assessments.at(-1)).toMatchObject({
    task: "작업작업자구역", hazard_text: "제보자 작업자입니다. 작업자이 확인 작업자",
    raw_values: { extra: { controlMeasure: "구역작업자 교체" } }
  });
  expect(f.tables.ra_actions.at(-1)).toMatchObject({ measure: "구역작업자 교체" });
  expect((await review(reportId, "action_done", { publicResult: "구역ＡＢ 교체함" })).status).toBe(200);
  const mine = await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt);
  expect(mine.body.reports).toMatchObject([{ publicResult: "구역작업자 교체함" }]);
  expect(f.tables.ra_action_events.at(-1)).toMatchObject({ evidence_refs: ["구역작업자 교체함"] });
});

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

it.each(["제 이름은 이슬", "저는 김가람입니다. 발판 파손", "제보자 윤서진입니다.", "제 보 자：ＡＢ", "저는\n김 가람 입 니 다"])(
  "refuses an anonymous self-introduction: %s", async description => {
    const { phone, taskKey } = await opened();
    const sent = await phone.call("POST", "/reports", hidden(taskKey, { description }));
    expect(sent.status).toBe(400);
    expect(sent.body.message).toBe("이름을 숨기려면 설명에도 이름을 적지 마세요");
    expect(f.tables.ra_worker_reports).toHaveLength(0);
  }
);

it("allows ordinary anonymous text without an introduction", async () => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", hidden(taskKey, { description: "저는 안전모 하나가 부족해요" }));
  expect(sent.status).toBe(201);
});

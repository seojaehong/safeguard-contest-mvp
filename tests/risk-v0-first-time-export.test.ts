// 원본 서식이 없는 회차(처음 만들어요)의 표준 서식 내려받기 — 원장 → v0 서식 spec → 작업자 xlsx.make → 산출물. 합성 값만.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import { OfficeJobError, type OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG_A, siteId: SITE_A };

function setup(fail = false) {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const jobs: OfficeJobRequest[] = [];
  const worker = fakeWorker(mem, jobs);
  const runJob: RunOfficeJob = fail
    ? async (job) => {
        jobs.push(job);
        throw new OfficeJobError("ENGINE_FAILED", 422, "합성 엔진 오류");
      }
    : worker;
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob, scopeReader: ledger.reader, newId: randomUUID, today: () => "2027-04-10" });
  const api = (method: string, path: string, body: unknown = {}) => handleLedgerApi(service, USER_A, { method, segments: path.split("/"), query: new URLSearchParams(), body });
  return { mem, api, jobs, ledger };
}

async function cycleWithRows(ctx: ReturnType<typeof setup>) {
  const res = await ctx.api("POST", "cycles", { ...A, cycleLabel: "2026 최초 위험성평가", assessmentType: "initial" });
  const id = (res.body.cycle as { id: string }).id;
  for (const hazard of ["합성 화상", "합성 미끄러짐"]) {
    expect((await ctx.api("POST", "assessments", { ...A, cycleId: id, fields: { process: "조리", hazard, controlMeasure: `${hazard} 대책` } })).status).toBe(201);
  }
  return id;
}

describe("표준 서식 내려받기(POST standard-exports)", () => {
  it("원본 없는 회차 — 입력 파일 없이 작업자 xlsx.make, spec 에 행 문장·사업장 이름, 산출물 서명 URL", async () => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx);
    const res = await ctx.api("POST", "standard-exports", { ...A, cycleId, siteName: "합성 식당" });
    expect(res.status).toBe(201);
    expect(ctx.jobs.map((j) => [j.op, j.inputUrl])).toEqual([["xlsx.make", undefined]]);
    const body = res.body as { artifact: { sizeBytes: number; edition: string }; download: { url: string } };
    const uploaded = new TextDecoder().decode(ctx.mem.get(body.download.url));
    expect(uploaded).toContain("합성 화상");
    expect(uploaded).toContain("합성 미끄러짐");
    expect(uploaded).toContain("합성 식당");
    expect(body.artifact.sizeBytes).toBe(ctx.mem.get(body.download.url).length);
    expect(body.artifact.edition).toContain("초안");
  });

  it("작업자가 실패하면 오류 응답이고 산출물을 남기지 않는다", async () => {
    const ctx = setup(true);
    const cycleId = await cycleWithRows(ctx);
    const res = await ctx.api("POST", "standard-exports", { ...A, cycleId });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(ctx.mem.objects.size).toBe(0);
  });

  it("행이 없는 회차는 422 — 작업자를 부르지 않는다", async () => {
    const ctx = setup();
    const res = await ctx.api("POST", "cycles", { ...A, cycleLabel: "빈 회차", assessmentType: "initial" });
    const cycleId = (res.body.cycle as { id: string }).id;
    expect((await ctx.api("POST", "standard-exports", { ...A, cycleId })).status).toBe(422);
    expect(ctx.jobs).toEqual([]);
  });
});

it("안내서 61쪽 저장한 회차·참여·공유·이행 내용을 표준 서식에만 해당 회차로 출력한다", async () => {
  const ctx = setup();
  const cycleId = await cycleWithRows(ctx);
  const other = ((await ctx.api("POST", "cycles", { ...A, cycleLabel: "다른 회차", assessmentType: "regular" })).body.cycle as { id: string }).id;
  const { api, ledger } = ctx;
  await api("POST", "participation", { ...A, cycleId, stage: "control_planning", method: "survey", heldAt: "2027-03-04", participantCount: 0 });
  await api("POST", "sharing", { ...A, cycleId, timing: "after", method: "posting", sharedAt: "2027-03-09", audience: "미참석", audienceCount: 0 });
  const assessmentId = ledger.tables.assessments[0].id;
  expect((await api("PATCH", "cycles/" + cycleId, { ...A, conductedFrom: "2027-03-03", conductedTo: "2027-03-05", personInCharge: "합성 담당" })).status).toBe(200);
  for (const id of [cycleId, other]) {
    expect((await api("POST", "participation", { ...A, cycleId: id, stage: "control_planning", method: "survey", heldAt: "2027-03-04",
      participantCount: 3, participantRoles: id === other ? "다른 팀" : "조리팀", workerRepRequested: true, workerRepParticipated: true, consultation: "오전 조리 면담" })).status).toBe(201);
  }
  expect((await api("POST", "sharing", { ...A, cycleId, timing: "after", method: "posting", sharedAt: "2027-03-09",
    audience: "현장 전원", resultConfirmed: true, evidenceRefs: ["게시 사진"] })).status).toBe(201);
  expect((await api("PATCH", "assessments/" + assessmentId, { ...A, fields: { completedDate: "2027-03-07", verificationDate: "2027-03-08" } })).status).toBe(200);
  expect((await api("POST", "actions", { ...A, assessmentId, measure: "추가 환기", owner: "시설팀", dueOn: "2027-04-10" })).status).toBe(201);
  expect((await api("POST", "standard-exports", { ...A, cycleId })).status).toBe(201);
  const { sheets } = ctx.jobs.at(-1)?.args?.spec as import("@/lib/risk-v0/office-contract").XlsxSpec;
  const check = (index: number, values: string[]) => {
    for (const value of values) expect(JSON.stringify(sheets[index])).toContain(value);
  };
  expect(JSON.stringify(sheets.slice(5,7))).not.toMatch(/0명|미참석/);
  check(0, ["2027-03-03", "2027-03-05", "합성 담당"]);
  check(3, ["추가 환기"]);
  check(4, ["시설팀", "2027-04-10"]);
  check(4, ["2027-03-07", "2027-03-08", "추가 환기", "예정"]);
  check(5, ["2027-03-04", "조리팀", "3명", "오전 조리 면담", "설문조사"]);
  check(6, ["2027-03-09", "현장 전원", "게시 사진", "사업장 게시"]);
  expect(JSON.stringify(sheets)).not.toContain("다른 팀");
});

it("안내서 37·55·61쪽 OPS, 별도 조치의 담당과 확인자, 예정과 실행을 시트에서 구분한다", async () => {
  const ctx = setup();
  const cycleId = await cycleWithRows(ctx);
  const scope = { ...A, cycleId };
  const [row] = ctx.ledger.tables.assessments;
  expect((await ctx.api("POST", "cycle-scale", { ...scope, choice: { kind: "builtin", id: "direct_v1" } })).status).toBe(200);
  expect((await ctx.api("PATCH", "assessments/"+row.id, { ...scope, fields: { controlMeasure: "" }, ops: { needsImprovement: "yes" } })).status).toBe(200);
  expect((await ctx.api("POST", "actions", { ...scope, assessmentId: row.id, measure: "환기", controlStage: "engineering", owner: "시설팀", dueOn: "2027-03-12" })).status).toBe(201);
  const sheets = async () => {
    expect((await ctx.api("POST", "standard-exports", scope)).status).toBe(201);
    return (ctx.jobs.at(-1)?.args?.spec as import("@/lib/risk-v0/office-contract").XlsxSpec).sheets;
  };
  const planned = await sheets();
  expect(planned[3].rows?.[0]).toMatchObject({ "raw:riskLevel": "추가 개선 필요", controlMeasure: "환기", controlStage: expect.stringContaining("공학") });
  expect(planned[4].rows?.[0]).toMatchObject({ owner: "시설팀", due: "2027-03-12", results: "" });
  Object.assign(ctx.ledger.tables.actions[0], { status: "effect_verified", effect_checked_by: "팀장", effect_checked_on: "2027-03-13" });
  expect((await sheets())[4].rows?.[0]).toMatchObject({ verificationChecker: "팀장", verificationDate: "2027-03-13", results: expect.stringContaining("효과 확인") });
});

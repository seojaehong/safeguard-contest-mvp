// 원본 서식이 없는 회차(처음 만들어요)의 표준 서식 내려받기 — 원장 → v0 서식 spec → 작업자 xlsx.make → 산출물. 합성 값만.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import { buildV0WorkbookSpec } from "@/lib/risk-v0/workbook-spec";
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
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob, scopeReader: ledger.reader, newId: randomUUID });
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

async function downloadRecords(ctx: ReturnType<typeof setup>, cycleId: string) {
  const res = await ctx.api("POST", "standard-exports", { ...A, cycleId });
  expect(res.status).toBe(201);
  const { download } = res.body as { download: { url: string } };
  const exported = new TextDecoder().decode(ctx.mem.get(download.url));
  expect(exported).not.toContain("[object Object]");
  expect(exported).not.toContain("resultConfirmed");
  const { spec } = JSON.parse(exported) as { spec: XlsxSpec };
  for (const sheet of spec.sheets.slice(5, 7)) {
    if (sheet.rows?.some(r => r.date)) expect(sheet.notes).toBeUndefined();
    else expect(sheet.notes).toEqual(["기록이 없으면 손으로 적어 보관하세요."]);
  }
  return {
    participation: spec.sheets.find(s => s.name === "5 참여 기록")?.rows,
    sharing: spec.sheets.find(s => s.name === "6 공유 기록")?.rows
  };
}

describe("표준 서식 내려받기(POST standard-exports)", () => {
  const axes = [{ values: [1, 2] }, { values: [1, 3] }];
  const pair = { likelihood: "2", severity: "3" };
  it.each([
    { name: "수준", definition: { shape: "level", axes: [{ values: ["유지", "우선 개선"] }] }, raw: { riskLevel: "우선 개선" } },
    { name: "곱", definition: { shape: "frequency_severity", axes, formula: "product",
      bands: [{ min: 1, max: 3, grade: "유지" }, { min: 4, max: 6, grade: "우선 개선" }] }, raw: { ...pair, riskLevel: 6 } },
    { name: "합", definition: { shape: "frequency_severity", axes, formula: "sum",
      bands: [{ min: 2, max: 4, grade: "유지" }, { min: 5, max: 5, grade: "우선 개선" }] }, raw: pair },
    { name: "행렬", definition: { shape: "frequency_severity", axes, formula: "matrix",
      matrix: { 1: { 1: "유지", 3: "유지" }, 2: { 1: "유지", 3: "우선 개선" } } }, raw: pair }
  ])("S5 등록한 자체 $name 기준을 표지·평가표·판단기준에 함께 쓴다", async ({ name, definition, raw }) => {
    const ctx = setup();
    const scope = { ...A, cycleId: await cycleWithRows(ctx) };
    const scale = { name: "현장 기준 " + name, ...definition };
    const registered = await ctx.api("POST", "cycle-scale", { ...scope, choice: { kind: "custom", scale } });
    expect(registered.status).toBe(200);
    ctx.ledger.tables.assessments[0].raw_values = { scale: raw };
    const res = await ctx.api("POST", "standard-exports", scope);
    expect(res.status).toBe(201);
    const { spec } = ctx.jobs[0].args as { spec: XlsxSpec };
    const [cover, criteria, , main] = spec.sheets;
    expect.soft(main.rows?.map(r => r.grade)).toEqual(["우선 개선", null]);
    expect.soft(cover.info?.at(-1)?.value).toContain("우선 개선 1 · 미정 1");
    expect.soft(criteria.rows).toMatchObject([{ method: expect.stringContaining(scale.name), rule: expect.stringContaining("우선 개선") }]);
    expect.soft(main.info).toEqual([{ label: "위험 수", value: expect.any(String) }, { label: "방법", value: scale.name }]);
    expect(JSON.stringify(spec)).not.toContain("custom-");
  });

  it("근로자·근로자대표 참여 2건과 실시 전 일정·실시 후 결과 공유 2건을 각각 한 행씩 싣는다", async () => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx);
    const scope = { ...A, cycleId };
    expect((await ctx.api("POST", "participation", {
      ...scope, stage: "hazard_identification", method: "site_walkthrough", heldAt: "2026-12-02T15:30:00Z",
      participantCount: 3, participantRoles: "조리 근로자", principalWorkerCount: 3, contractorWorkerCount: 0,
      workerRepParticipated: false, note: "조리대 점검"
    })).status).toBe(201);
    expect((await ctx.api("POST", "participation", {
      ...scope, stage: "control_planning", method: "interview", heldAt: "2026-12-04",
      participantCount: 1, participantRoles: "근로자대표", workerRepRequested: true, workerRepParticipated: true,
      methodDetail: "대면 면담", walkthroughExceptionReason: "설비 교체 중", note: "배치 변경 의견"
    })).status).toBe(201);
    expect((await ctx.api("POST", "sharing", {
      ...scope, timing: "before", method: "posting", sharedAt: "2026-12-01T15:00:00Z",
      audience: "조리팀", methodDetail: "게시판", note: "일정 안내"
    })).status).toBe(201);
    expect((await ctx.api("POST", "sharing", {
      ...scope, timing: "after", resultConfirmed: true, method: "document", sharedAt: "2026-12-05",
      audience: "신규 근로자", audienceCount: 2, forNewOrChangedWorkers: true, note: "결과 안내", evidenceRefs: ["배포 확인서", "사용 전파본 · 주방 안내 자료"]
    })).status).toBe(201);

    expect(await downloadRecords(ctx, cycleId)).toEqual({
      participation: [
        { step: "유해ㆍ위험 요인 파악", date: "2026-12-03", participants: "3명 · 조리 근로자 · 도급인 3명 · 수급인 0명",
          how: "사업장 순회 점검", workerRep: "요구 미기재 · 참여 아니오", note: "조리대 점검" },
        { step: "개선대책 수립", date: "2026-12-04", participants: "1명 · 근로자대표",
          how: "면담", workerRep: "요구 예 · 참여 예", note: "대면 면담\n설비 교체 중\n배치 변경 의견" }
      ],
      sharing: [
        { item: "위험성평가 실시 전: 위험성평가 실시 일정", date: "2026-12-02", how: "사업장 게시",
          audience: "조리팀", newWorkers: "아니오", note: "게시판\n일정 안내" },
        { item: "위험성평가 실시 후: 파악한 유해ㆍ위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용 및 이행 결과",
          date: "2026-12-05", how: "문서 전달", audience: "신규 근로자 · 2명", newWorkers: "예", note: "결과 안내\n배포 확인서\n사용 전파본 · 주방 안내 자료" }
      ]
    });
  });

  it("교육과 TBM 일지도 네 항목을 확인하면 결과로 적고, 미확인 기록은 방법과 함께 남긴다", async () => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx);
    const scope = { ...A, cycleId };
    const fields = { process: "운반", hazard: "충돌" };
    const row = await ctx.api("POST", "assessments", { ...scope, fields });
    for (const resultConfirmed of [false, true]) {
      expect((await ctx.api("POST", "sharing", {
        ...scope, timing: "after", method: "safety_education", course: "hire", sharedAt: "2026-12-05",
        audience: "신규 근로자", audienceCount: 2, instructorRole: "관리감독자", resultConfirmed
      })).status).toBe(201);
      expect((await ctx.api("POST", "tbm-logs", {
        ...scope, assessmentId: row.body.assessmentId, workDate: "2026-12-05", taskLabel: fields.process,
        hazard: fields.hazard, principalCount: 2, contractorCount: 0, facilitator: "반장", confirmed: true, resultConfirmed
      })).status).toBe(201);
    }
    expect((await ctx.api("POST", "sharing", {
      ...scope, timing: "after", method: "posting", sharedAt: "2026-12-06", audience: "조리팀"
    })).status).toBe(201);
    const { sharing } = await downloadRecords(ctx, cycleId);
    const result = "위험성평가 실시 후: 파악한 유해ㆍ위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용 및 이행 결과";
    expect(sharing).toMatchObject([
      { item: "결과 공유 확인 필요", how: expect.stringContaining("안전보건교육") },
      { item: "결과 공유 확인 필요", note: expect.stringContaining("작업 전 안전회의 일지") },
      { item: result, how: expect.stringContaining("안전보건교육"), note: "채용 시 교육\n교육자 역할 · 관리감독자" },
      { item: result, how: expect.stringContaining("작업 전 안전점검회의"), note: expect.stringContaining("작업 전 안전회의 일지") },
      { item: "결과 공유 확인 필요", how: "사업장 게시" }
    ]);
  });

  it("S6 외부 증빙은 전파본 모양의 문구를 적어도 발행 자료로 바꾸지 않는다", async () => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx);
    const evidenceRefs = [randomUUID(), `사용 전파본 · ${randomUUID()}`, "RQ-R13 · 외부 증빙"];
    const result = await ctx.api("POST", "sharing", {
      ...A, cycleId, timing: "after", method: "posting", sharedAt: "2026-12-05", audience: "조리팀", evidenceRefs
    });
    expect(result.status).toBe(201);
    const { sharing } = await downloadRecords(ctx, cycleId);
    expect(sharing?.[0].note).toBe(evidenceRefs.join("\n"));
  });

  it("확인 표시만 있으면 증빙 칸을 비우고 검증한 전파본은 결과 행에 증빙 글자만 적는다", async () => {
    const ctx = setup();
    const scope = { ...A, cycleId: await cycleWithRows(ctx) };
    const confirmed = await ctx.api("POST", "confirm", {
      ...scope, measuresCompletedOn: "2026-12-03", confirmedByName: "합성 담당", overrideReason: "합성 시험"
    });
    expect(confirmed.status).toBe(200);
    const issued = await ctx.api("POST", "meeting-exports", { ...scope, kind: "broadcast" });
    expect(issued.status).toBe(201);
    const artifactId = (issued.body.artifact as { id: string }).id;
    for (const extra of [{ resultConfirmed: true }, { artifactId }]) {
      expect((await ctx.api("POST", "sharing", {
        ...scope, timing: "after", method: "posting", sharedAt: "2026-12-05", audience: "조리팀", ...extra
      })).status).toBe(201);
    }
    const { sharing } = await downloadRecords(ctx, scope.cycleId);
    const item = expect.stringContaining("위험성평가 실시 후");
    expect(JSON.stringify(sharing)).not.toContain(artifactId);
    expect(sharing).toMatchObject([{ item, note: "" }, { item, note: "사용 전파본 · 확인됨" }]);
  });

  it("해당 회차의 참여·공유 기록이 없으면 손으로 채우는 기본 서식 행을 그대로 둔다", async () => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx);
    const other = await ctx.api("POST", "cycles", { ...A, cycleLabel: "다른 회차", assessmentType: "regular" });
    const scope = { ...A, cycleId: (other.body.cycle as { id: string }).id };
    expect((await ctx.api("POST", "participation", {
      ...scope, stage: "risk_determination", method: "survey", heldAt: "2026-12-03", participantCount: 1
    })).status).toBe(201);
    expect((await ctx.api("POST", "sharing", {
      ...scope, timing: "before", method: "posting", sharedAt: "2026-12-01", audience: "다른 팀"
    })).status).toBe(201);
    const template = buildV0WorkbookSpec({ siteName: "합성", cycle: "합성", basisAt: "2026-12-01", status: { label: "초안" } }, []);
    expect(await downloadRecords(ctx, cycleId)).toEqual({
      participation: template.sheets.find(s => s.name === "5 참여 기록")?.rows,
      sharing: template.sheets.find(s => s.name === "6 공유 기록")?.rows
    });
  });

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
    expect(uploaded).toContain("합성 사업장 A");
    expect(uploaded).not.toContain("합성 식당");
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

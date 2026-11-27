// TBM 카드 PPT 내려받기 — 원장 → TBM 스냅숏 → 작업자 pptx.tbm → 산출물·서명 URL. 합성 값만 쓴다.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { buildTbmSnapshot } from "@/lib/risk-v0/tbm-snapshot";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG_A, siteId: SITE_A };

function row(over: Partial<RiskV0Row>): RiskV0Row {
  return {
    location: "", process: "", task: "", equipment: "", hazardCategory: "", cause: "", accidentType: "", hazard: "", identificationMethod: "",
    workerReported: null, currentControls: "", method: "frequency_severity" as RiskV0Row["method"], scaleId: "none" as RiskV0Row["scaleId"], acceptable: "unknown",
    raw: {}, controlMeasure: "", controlStage: null, legalRequirement: "", interimMeasure: "", owner: "", due: "", completedDate: "", verificationChecker: "",
    verificationDate: "", workerRepConfirmed: null,
    ...over
  } as RiskV0Row;
}

const HEAD = { site: "합성 현장", workDate: "2026-12-02", basisDate: "2026-12-01", cycle: "2026-11 정기", revision: "r1" };

describe("buildTbmSnapshot — 원장 행 → 작업별 TBM 스냅숏", () => {
  it("장소·공정·작업으로 묶고, 위험 원문·원인·사고유형·대책을 그대로 싣는다", () => {
    const s = buildTbmSnapshot({
      ...HEAD,
      rows: [
        row({ hazardId: "h1", location: "1동", process: "하역", task: "지게차 운반", hazard: "후진 중 보행자 부딪힘", cause: "후방 시야 가림", accidentType: "부딪힘", controlMeasure: "유도자 배치", acceptable: "unacceptable", raw: { likelihood: "3", severity: 4 } }),
        row({ hazardId: "h2", location: "1동", process: "하역", task: "지게차 운반", hazard: "적재물 무너짐", currentControls: "랩핑", acceptable: "conditional" }),
        row({ hazardId: "h3", location: "2동", process: "정리", hazard: "사다리 떨어짐", controlMeasure: "사다리 고정", acceptable: "acceptable" })
      ],
      prevRows: []
    });
    expect(s.tasks.map((t) => [t.process, t.place])).toEqual([["하역 · 지게차 운반", "1동"], ["정리", "2동"]]);
    const h1 = s.tasks[0].hazards[0];
    expect(h1).toMatchObject({ id: "h1", situation: "후진 중 보행자 부딪힘", cause: "후방 시야 가림", consequence: "부딪힘", measures: ["유도자 배치"], acceptability: "unacceptable", frequency: 3, severity: 4 });
    // 개선대책이 비면 현재 안전조치를 싣는다(지어 쓰지 않는다)
    expect(s.tasks[0].hazards[1].measures).toEqual(["랩핑"]);
    expect(s.tasks[0].hazards[1].acceptability).toBe("conditional");
    // 전 회차가 없으면 신규·변경 표시를 하지 않는다(전부 「신규」로 칠하지 않음)
    expect(s.tasks[0].hazards.every((h) => h.kind === undefined)).toBe(true);
    // 확인 질문은 원장에 없다 — 싣지 않는다
    expect(s.tasks.every((t) => t.questions === undefined)).toBe(true);
  });

  it("전 회차가 있으면 신규·변경을 표시하고, 허용 여부 unknown 은 비운다, 위험 원문이 빈 행은 뺀다", () => {
    const s = buildTbmSnapshot({
      ...HEAD,
      rows: [
        row({ hazardId: "h1", process: "하역", hazard: "기존 위험", controlMeasure: "대책" }),
        row({ hazardId: "h9", process: "하역", hazard: "새 위험", controlMeasure: "대책" }),
        row({ hazardId: "h8", process: "하역", hazard: "  " })
      ],
      prevRows: [row({ hazardId: "h1", process: "하역", hazard: "기존 위험", controlMeasure: "대책" })]
    });
    const kinds = Object.fromEntries(s.tasks[0].hazards.map((h) => [h.id, h.kind]));
    expect(kinds).toEqual({ h1: "unchanged", h9: "new" });
    expect(s.tasks[0].hazards[0].acceptability).toBeUndefined();
  });

  it("공정·작업·장소가 모두 비면 「작업 미기재」 한 묶음", () => {
    const s = buildTbmSnapshot({ ...HEAD, rows: [row({ hazardId: "h1", hazard: "위험" })], prevRows: [] });
    expect(s.tasks).toHaveLength(1);
    expect(s.tasks[0].process).toBe("작업 미기재");
    expect(s.tasks[0].place).toBeUndefined();
  });
});

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (userId: string, method: string, path: string, body: unknown = {}) =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: new URLSearchParams(), body });
  return { mem, api, jobs };
}

describe("TBM 카드 PPT 내려받기(POST tbm-exports)", () => {
  it("이번 회차 행 → 작업자 pptx.tbm(입력 파일 없음), 산출물 kind other·template tbm, 서명 URL", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026-11 정기", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    for (const hazard of ["합성 추락", "합성 끼임"]) {
      const added = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard, process: "합성 공정", controlMeasure: `${hazard} 대책` } });
      expect(added.status).toBe(201);
    }
    const res = await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "2026-12-02", siteName: "합성 현장" });
    expect(res.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.tbm")!;
    expect(job.inputUrl).toBeUndefined();
    const snap = job.args?.snapshot as { site: string; workDate: string; tasks: { process: string; hazards: { situation: string }[] }[] };
    expect(snap.site).toBe("합성 현장");
    expect(snap.workDate).toBe("2026-12-02");
    expect(snap.tasks[0].hazards.map((h) => h.situation)).toEqual(["합성 추락", "합성 끼임"]);
    const body = res.body as unknown as { download: { url: string }; artifact: { edition: string }; picks: unknown[] };
    expect(body.download.url).toBeTruthy();
    expect(body.artifact.edition).toContain("TBM");
    expect(body.picks).toBeTruthy();
  });

  it("작업일 형식이 틀리면 400, 평가 행이 없으면 422", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "빈 회차", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "12/02" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "2026-12-02" })).status).toBe(422);
  });
});

describe("위험성평가 교육 교안 PPT 내려받기(POST education-exports)", () => {
  it("이번 회차 위험요인을 한 줄로 펴서 작업자 pptx.education, 교육 종류·교육일을 넘기고 산출물 template education", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026-11 정기", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    for (const [hazard, process] of [["합성 추락", "공정 갑"], ["합성 끼임", "공정 을"]]) {
      await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard, process, controlMeasure: `${hazard} 대책` } });
    }
    const res = await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "hire", siteName: "합성 현장" });
    expect(res.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.education")!;
    expect(job.inputUrl).toBeUndefined();
    const snap = job.args?.snapshot as { site: string; educationDate: string; course: string; hazards: { situation: string }[]; cases?: unknown; quiz?: unknown };
    expect(snap).toMatchObject({ site: "합성 현장", educationDate: "2026-12-05", course: "hire" });
    expect(snap.hazards.map((h) => h.situation)).toEqual(["합성 추락", "합성 끼임"]);
    // 사례·확인 문제는 원장에 없다 — 싣지 않는다(지어 쓰지 않음)
    expect(snap.cases).toBeUndefined();
    expect(snap.quiz).toBeUndefined();
    expect((res.body as unknown as { artifact: { edition: string } }).artifact.edition).toContain("채용 시 교육");
  });

  it("교육 종류·교육일이 틀리면 400, 평가 행이 없으면 422", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "빈 회차", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "x" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "12/05", course: "regular" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "regular" })).status).toBe(422);
  });
});

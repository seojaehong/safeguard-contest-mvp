// 6단계 — 품질 점검·회차 이월·결정·확정 잠금·조치 상태·참여·공유(서비스 + 라우터, 메모리 원장).
// DB 트리거·check 는 가짜가 흉내 내지 않는다 — 그 몫은 scripts/risk-v0/ledger/local-test.sh(015 쓰기 시험)와 로컬 E2E 가 증명한다.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { QualityPolicy } from "@/lib/risk-v0/quality";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

// 합성 사용자·조직 — 실제가 아니다.
const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const A = { organizationId: ORG_A, siteId: SITE_A };
const QA = `organizationId=${ORG_A}&siteId=${SITE_A}`;

function setup(qualityPolicy: QualityPolicy = "reason") {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [
      { id: ORG_A, name: "합성 조직 A", owner_id: USER_A },
      { id: ORG_B, name: "합성 조직 B", owner_id: USER_B }
    ],
    [
      { id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" },
      { id: SITE_B, organization_id: ORG_B, name: "합성 사업장 B" }
    ]
  );
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem), scopeReader: ledger.reader, newId: randomUUID, today: () => "2026-11-23", qualityPolicy });
  const api = (userId: string, method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { ledger, api };
}

type Ctx = ReturnType<typeof setup>;

async function newCycle(ctx: Ctx, label: string, extra: Record<string, unknown> = {}) {
  const res = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: label, assessmentType: "regular", ...extra });
  expect(res.status).toBe(201);
  return (res.body.cycle as { id: string }).id;
}

async function addRow(ctx: Ctx, cycleId: string, fields: Record<string, unknown>, scale: Record<string, unknown> = {}) {
  const res = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields, scale });
  expect(res.status).toBe(201);
  return res.body.assessmentId as string;
}

const ruleIds = (body: Record<string, unknown>) => new Set((body.findings as { ruleId: string }[]).map((f) => f.ruleId));

describe("품질 점검 API(FR-12)", () => {
  it("새 회차는 필수 누락을 내고, 기록 칸·허용 여부를 채우면 사라진다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    const rowId = await addRow(ctx, cycleId, { hazard: "합성 위험요인" });

    const before = await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`);
    expect(before.status).toBe(200);
    expect(before.body.policy).toBe("reason");
    const ids = ruleIds(before.body);
    for (const id of ["RQ-C01", "RQ-C02", "RQ-C03", "RQ-P01", "RQ-S01", "RQ-S02", "RQ-R01", "RQ-R02", "RQ-R09"]) expect(ids.has(id)).toBe(true);
    expect((before.body.summary as { required: number }).required).toBeGreaterThan(0);

    const patched = await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, conductedFrom: "2026-11-01", conductedTo: "2026-11-20", personInCharge: "합성 담당" });
    expect(patched.status).toBe(200);
    const accepted = await ctx.api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, acceptable: "acceptable", scale: { riskLevel: "Ⅰ" } });
    expect(accepted.status).toBe(200);
    expect((accepted.body.assessment as { acceptable: string }).acceptable).toBe("acceptable");

    const after = ruleIds((await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).body);
    for (const id of ["RQ-C01", "RQ-C02", "RQ-R01", "RQ-R02", "RQ-R09"]) expect(after.has(id)).toBe(false);
  });

  it("기록 칸 입력 검사 — 날짜 모양·순서·허용 여부 값", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    const rowId = await addRow(ctx, cycleId, { hazard: "합성" });
    expect((await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, conductedFrom: "11월" })).status).toBe(400);
    expect((await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, conductedFrom: "2026-11-20", conductedTo: "2026-11-01" })).status).toBe(400);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, acceptable: "maybe" })).status).toBe(400);
  });

  it("다른 조직 사용자는 점검·기록 칸 수정 모두 403", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    expect((await ctx.api(USER_B, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).status).toBe(403);
    expect((await ctx.api(USER_B, "PATCH", `cycles/${cycleId}`, { ...A, personInCharge: "x" })).status).toBe(403);
  });
});

// ── 회차 이월 ────────────────────────────────────────────────

async function confirmedCycleWithRows(ctx: Ctx, label = "2026 정기") {
  const cycleId = await newCycle(ctx, label);
  await addRow(ctx, cycleId, { hazard: "합성 위험요인 1", task: "합성 작업" }, { riskLevel: 6 });
  await addRow(ctx, cycleId, { hazard: "합성 위험요인 2" }, { riskLevel: 2 });
  const confirmed = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 시험용 사유" });
  expect(confirmed.status).toBe(200);
  return cycleId;
}

describe("회차 이월(FR-04·FR-10)", () => {
  it("안내서 53~55쪽 이월: 전 회차 완료일·확인일은 넘기지 않고 잠정조치는 넘긴다", async () => {
    const ctx = setup();
    const c1 = await newCycle(ctx, "2026 정기");
    await addRow(ctx, c1, { hazard: "합성 위험요인 1", controlMeasure: "합성 덮개", interimMeasure: "합성 출입 통제", completedDate: "2026-11-20", verificationDate: "2026-11-21" }, { riskLevel: 6 });
    expect((await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId: c1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 시험용 사유" })).status).toBe(200);
    const c2 = await newCycle(ctx, "2026 수시", { assessmentType: "ad_hoc", previousCycleId: c1 });
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2 })).status).toBe(201);
    const extra = (r: { raw_values: unknown }) => (r.raw_values as { extra?: Record<string, string> }).extra ?? {};
    const src = extra(ctx.ledger.tables.assessments.find((a) => a.cycle_id === c1)!);
    const dst = extra(ctx.ledger.tables.assessments.find((a) => a.cycle_id === c2)!);
    expect(src).toMatchObject({ completedDate: "2026-11-20", verificationDate: "2026-11-21" });
    expect(dst.completedDate).toBeUndefined();
    expect(dst.verificationDate).toBeUndefined();
    expect(dst).toMatchObject({ controlMeasure: "합성 덮개", interimMeasure: "합성 출입 통제" });
  });

  it("전 확정 회차 → 새 수시 회차: 위험요인 id 유지·출처 기록·전 회차 그대로·재시도는 건너뜀", async () => {
    const ctx = setup();
    const c1 = await confirmedCycleWithRows(ctx);
    const before = JSON.stringify(ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c1));
    const c2 = await newCycle(ctx, "2026 수시", { assessmentType: "ad_hoc", previousCycleId: c1 });

    const carried = await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2 });
    expect(carried.status).toBe(201);
    expect(carried.body).toMatchObject({ fromCycleId: c1, carried: 2, skipped: 0 });

    const src = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c1);
    const dst = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c2);
    expect(dst.map((r) => r.hazard_id).sort()).toEqual(src.map((r) => r.hazard_id).sort());
    for (const row of dst) {
      const from = src.find((s) => s.id === row.carried_from_assessment_id)!;
      expect(from.hazard_id).toBe(row.hazard_id);
      expect(row.hazard_text).toBe(from.hazard_text);
      expect(row.anchor_row).toBeNull();
      expect(row.source_file_id).toBeNull();
    }
    expect(JSON.stringify(ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c1))).toBe(before);

    const again = await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2, fromCycleId: c1 });
    expect(again.body).toMatchObject({ carried: 0, skipped: 2 });

    const list = await ctx.api(USER_A, "GET", "assessments", {}, `${QA}&cycleId=${c2}`);
    expect((list.body.assessments as { carriedFrom: string | null }[]).every((r) => r.carriedFrom)).toBe(true);
  });

  it("고른 위험요인만 이월 · 전 회차에 없는 id 는 404", async () => {
    const ctx = setup();
    const c1 = await confirmedCycleWithRows(ctx);
    const c2 = await newCycle(ctx, "2026 수시", { assessmentType: "ad_hoc", previousCycleId: c1 });
    const one = ctx.ledger.tables.assessments.find((a) => a.cycle_id === c1)!.hazard_id!;
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2, hazardIds: [one] })).body).toMatchObject({ carried: 1 });
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2, hazardIds: [randomUUID()] })).status).toBe(404);
  });

  it("초안 회차에서 이월 409 · 확정 회차로 이월 409 · 전 회차 없음 400", async () => {
    const ctx = setup();
    const draft = await newCycle(ctx, "초안");
    await addRow(ctx, draft, { hazard: "합성" });
    const c2 = await newCycle(ctx, "다음", { previousCycleId: draft });
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2 })).status).toBe(409);
    const c1 = await confirmedCycleWithRows(ctx, "확정");
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c1, fromCycleId: c1 })).status).toBe(409);
    const lone = await newCycle(ctx, "홀로");
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: lone })).status).toBe(400);
  });

  it("격리 — 다른 조직 사용자 403 · 자기 범위에 다른 조직 회차 id 는 404", async () => {
    const ctx = setup();
    const c1 = await confirmedCycleWithRows(ctx);
    const c2 = await newCycle(ctx, "다음", { previousCycleId: c1 });
    expect((await ctx.api(USER_B, "POST", "carryover", { ...A, cycleId: c2 })).status).toBe(403);
    const bCycle = await ctx.api(USER_B, "POST", "cycles", { organizationId: ORG_B, siteId: SITE_B, cycleLabel: "B", assessmentType: "regular" });
    const bId = (bCycle.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2, fromCycleId: bId })).status).toBe(404);
  });
});

describe("최초 회차에는 전 회차가 없다(서버 검사)", () => {
  it("최초 + 전 회차 → 400 · 최초 단독 → 201 · 정기 + 전 회차 → 201", async () => {
    const ctx = setup();
    const c1 = await confirmedCycleWithRows(ctx);
    const bad = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 최초", assessmentType: "initial", previousCycleId: c1 });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ ok: false, code: "BAD_INPUT" });
    expect(String(bad.body.message)).toContain("최초 평가");
    expect(ctx.ledger.tables.cycles.some((c) => c.cycle_label === "2027 최초")).toBe(false);

    const alone = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 최초", assessmentType: "initial" });
    expect(alone.status).toBe(201);
    expect((alone.body.cycle as { previous_cycle_id: string | null }).previous_cycle_id).toBeNull();

    const regular = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 정기", assessmentType: "regular", previousCycleId: c1 });
    expect(regular.status).toBe(201);
    expect((regular.body.cycle as { previous_cycle_id: string | null }).previous_cycle_id).toBe(c1);
  });

  it("최초 회차로는 이월하지 않는다 — fromCycleId 를 줘도 400, 아무것도 안 옮긴다", async () => {
    const ctx = setup();
    const c1 = await confirmedCycleWithRows(ctx);
    const first = await newCycle(ctx, "2027 최초", { assessmentType: "initial" });
    const res = await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: first, fromCycleId: c1 });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ ok: false, code: "BAD_INPUT" });
    expect(String(res.body.message)).toContain("최초 평가");
    expect(ctx.ledger.tables.assessments.some((a) => a.cycle_id === first)).toBe(false);
  });
});

// ── 결정 입력·확정 잠금 ─────────────────────────────────────

describe("확정 — 품질 점검을 서버가 다시 계산해 확정 기록에 남긴다", () => {
  it("reason(기본): 필수 누락이 있으면 사유 없이는 422 + 점검 결과, 사유를 적으면 확정되고 점검 결과·사유가 회차에 남는다", async () => {
    const ctx = setup("reason");
    const cycleId = await newCycle(ctx, "2026 정기");
    await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    const refused = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("QUALITY_REASON_REQUIRED");
    expect((refused.body.findings as unknown[]).length).toBeGreaterThan(0);
    expect(ctx.ledger.tables.cycles.find((c) => c.id === cycleId)!.status).toBe("draft");
    expect(ctx.ledger.tables.hazards).toHaveLength(0); // 막힌 확정은 위험요인 id 도 발급하지 않는다

    const ok = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 실시 시기 자료 확인 중" });
    expect(ok.status).toBe(200);
    expect(ok.body.quality).toMatchObject({ policy: "reason", reasonRecorded: true });
    const cycle = ctx.ledger.tables.cycles.find((c) => c.id === cycleId)! as unknown as { confirm_quality: { summary: { required: number }; findings: { ruleId: string }[] }; confirm_reason: string };
    expect(cycle.confirm_reason).toBe("합성: 실시 시기 자료 확인 중");
    expect(cycle.confirm_quality.summary.required).toBeGreaterThan(0);
    expect(cycle.confirm_quality.findings.some((f) => f.ruleId === "RQ-C01")).toBe(true);
  });

  it("block: 필수 누락이 있으면 사유가 있어도 422 QUALITY_BLOCKED", async () => {
    const ctx = setup("block");
    const cycleId = await newCycle(ctx, "2026 정기");
    await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    const res = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성 사유" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("QUALITY_BLOCKED");
  });

  it("block: 필수 항목을 다 채우면 사유 없이 확정(경고는 남는다)", async () => {
    const ctx = setup("block");
    const cycleId = await newCycle(ctx, "2026 정기");
    await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, conductedFrom: "2026-11-01", personInCharge: "합성 담당" });
    const rowId = await addRow(ctx, cycleId, { hazard: "합성 위험요인", controlMeasure: "합성 대책", owner: "합성 담당", due: "2026-12-31" }, { riskLevel: 6 });
    await ctx.api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, acceptable: "unacceptable" });
    const p = await ctx.api(USER_A, "POST", "participation", { ...A, cycleId, stage: "hazard_identification", method: "site_walkthrough", heldAt: "2026-11-02", participantCount: 3, participantRoles: "생산직" });
    expect(p.status).toBe(201);
    const res = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.quality).toMatchObject({ policy: "block", reasonRecorded: false, summary: { required: 0 } });
  });
});

describe("확정 화면 입력칸(실시 시기·담당자·허용 여부·회의 결정·참여)만으로 사유 없이 확정 — 두 정책", () => {
  for (const policy of ["reason", "block"] as const) {
    it(`${policy}: 화면이 부르는 경로로 칸을 채우면 필수 0, 사유 없이 확정되고 confirm_reason 은 비어 있다`, async () => {
      const ctx = setup(policy);
      const cycleId = await newCycle(ctx, "2026 정기");
      // 서식에서 온 행(위험성 수준이 있음): 대책이 있는 행 하나 + 대책 없는 행 하나(허용 여부가 미정이면 RQ-R02 필수)
      const withMeasure = await addRow(ctx, cycleId, { hazard: "합성 위험요인 1", controlMeasure: "합성 대책", owner: "합성 담당", due: "2026-12-31" }, { riskLevel: 6 });
      const noMeasure = await addRow(ctx, cycleId, { hazard: "합성 위험요인 2" }, { riskLevel: 2 });
      const q = async () => (await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).body as { summary: { required: number }; findings: { ruleId: string; level: string }[] };
      const before = await q();
      expect(new Set(before.findings.filter((f) => f.level === "required").map((f) => f.ruleId))).toEqual(new Set(["RQ-C01", "RQ-C02", "RQ-P01", "RQ-R02"]));
      const blocked = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
      expect(blocked.status).toBe(422);

      // 화면 「확정 전 기록」 · 표의 행별 허용 여부 · 「회의 결정」 · 6번 참여 기록과 같은 요청
      expect((await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, conductedFrom: "2026-11-01", conductedTo: "2026-11-20", personInCharge: "안전관리자" })).status).toBe(200);
      expect((await ctx.api(USER_A, "PATCH", `assessments/${withMeasure}`, { ...A, acceptable: "unacceptable" })).status).toBe(200);
      expect((await ctx.api(USER_A, "PATCH", `assessments/${noMeasure}`, { ...A, acceptable: "acceptable" })).status).toBe(200);
      expect((await ctx.api(USER_A, "POST", "decisions", { ...A, cycleId, assessmentId: noMeasure, meetingKind: "final", meetingOn: "2026-11-20", status: "adopted", decision: "현 상태 유지", confirmedByName: "합성 확인자", basis: "합성 회의록 1쪽" })).status).toBe(201);
      expect((await ctx.api(USER_A, "POST", "participation", { ...A, cycleId, stage: "risk_determination", method: "site_walkthrough", heldAt: "2026-11-05", participantCount: 4, participantRoles: "지게차 운전원" })).status).toBe(201);
      expect((await q()).summary.required).toBe(0);

      const ok = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.quality).toMatchObject({ policy, reasonRecorded: false, summary: { required: 0 } });
      const cycle = ctx.ledger.tables.cycles.find((c) => c.id === cycleId)! as unknown as { confirm_reason: string | null; confirm_quality: { reasonRequired: boolean }; conducted_from: string; person_in_charge: string };
      expect(cycle.confirm_reason).toBeNull();
      expect(cycle.confirm_quality.reasonRequired).toBe(false);
      expect(cycle).toMatchObject({ conducted_from: "2026-11-01", person_in_charge: "안전관리자" });
    });
  }
});

describe("회의 결정(FR-06) — 누가·언제·사유", () => {
  it("초안 회차에 결정을 남기고(만든 사람·시각은 서버), 확정 뒤에는 409", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    const rowId = await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    const res = await ctx.api(USER_A, "POST", "decisions", { ...A, cycleId, assessmentId: rowId, meetingKind: "final", meetingOn: "2026-11-20", status: "adopted", decision: "합성 대책 채택", confirmedByName: "합성 확인자", basis: "합성 회의록 3쪽" });
    expect(res.status).toBe(201);
    const decision = res.body.decision as { created_by: string; decided_at: string; basis: string };
    expect(decision.created_by).toBe(USER_A);
    expect(decision.decided_at).toBeTruthy();
    expect((await ctx.api(USER_A, "GET", "decisions", {}, `${QA}&cycleId=${cycleId}`)).body.decisions).toHaveLength(1);

    for (const bad of [{ status: "maybe" }, { basis: " " }, { confirmedByName: "" }, { meetingOn: "어제" }, { assessmentId: randomUUID() }]) {
      const r = await ctx.api(USER_A, "POST", "decisions", { ...A, cycleId, status: "deferred", confirmedByName: "합성", basis: "합성", ...bad });
      expect([400, 404], JSON.stringify(bad)).toContain(r.status);
    }

    await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성 사유" });
    const after = await ctx.api(USER_A, "POST", "decisions", { ...A, cycleId, status: "adopted", confirmedByName: "합성", basis: "합성" });
    expect(after.status).toBe(409);
    expect((await ctx.api(USER_B, "GET", "decisions", {}, `${QA}&cycleId=${cycleId}`)).status).toBe(403);
  });

  it("확정 뒤 기록 칸·평가 행 수정은 409", async () => {
    const ctx = setup();
    const cycleId = await confirmedCycleWithRows(ctx);
    const rowId = ctx.ledger.tables.assessments.find((a) => a.cycle_id === cycleId)!.id;
    expect((await ctx.api(USER_A, "PATCH", `cycles/${cycleId}`, { ...A, personInCharge: "x" })).status).toBe(409);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, acceptable: "acceptable" })).status).toBe(409);
    expect((await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "x", overrideReason: "x" })).status).toBe(409);
  });
});

// ── 조치 상태 ───────────────────────────────────────────────

describe("조치 상태(FR-07) — ra_action_events 이력으로만, 허용 전이만", () => {
  async function actionOn(ctx: Ctx) {
    const cycleId = await newCycle(ctx, "2026 정기");
    const rowId = await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    const res = await ctx.api(USER_A, "POST", "actions", { ...A, assessmentId: rowId, measure: "합성 방호덮개 설치", controlStage: "engineering", owner: "합성 담당", dueOn: "2026-12-31" });
    expect(res.status).toBe(201);
    return { cycleId, rowId, actionId: (res.body.action as { id: string }).id };
  }
  const move = (ctx: Ctx, actionId: string, body: Record<string, unknown>) => ctx.api(USER_A, "POST", "action-events", { ...A, actionId, ...body });

  it("예정→진행→증빙 제출→효과 확인, 단계마다 이력 한 줄", async () => {
    const ctx = setup();
    const { cycleId, actionId } = await actionOn(ctx);
    expect((await move(ctx, actionId, { toStatus: "in_progress" })).status).toBe(201);
    expect((await move(ctx, actionId, { toStatus: "evidence_submitted", evidenceRefs: ["합성 사진 1"] })).status).toBe(201);
    const done = await move(ctx, actionId, { toStatus: "effect_verified", checkedBy: "합성 확인자", checkedOn: "2026-11-23" });
    expect(done.status).toBe(201);
    expect(done.body.action).toMatchObject({ status: "effect_verified", effect_checked_by: "합성 확인자" });
    const list = await ctx.api(USER_A, "GET", "actions", {}, `${QA}&cycleId=${cycleId}`);
    const action = (list.body.actions as { events: { from_status: string; to_status: string; created_by: string }[]; allowedNext: string[] }[])[0];
    expect(action.events.map((e) => `${e.from_status}>${e.to_status}`)).toEqual(["planned>in_progress", "in_progress>evidence_submitted", "evidence_submitted>effect_verified"]);
    expect(action.events.every((e) => e.created_by === USER_A)).toBe(true);
    expect(action.allowedNext).toEqual(["redo"]);
  });

  it("결과 확인 객체는 새로 보낸 증빙과 저장된 증빙 어느 쪽에도 세지 않는다", async () => {
    const ctx = setup();
    const { actionId } = await actionOn(ctx);
    await move(ctx, actionId, { toStatus: "in_progress" });
    const marker = { resultConfirmed: true };
    const toStatus = "evidence_submitted";
    expect((await move(ctx, actionId, { toStatus, evidenceRefs: [marker] })).status).toBe(422);
    ctx.ledger.tables.actions[0].evidence_refs = [marker];
    expect((await move(ctx, actionId, { toStatus })).status).toBe(422);
    const saved = await move(ctx, actionId, { toStatus, evidenceRefs: [marker, "합성 사진"] });
    expect(saved.status).toBe(201);
    expect(saved.body.event).toMatchObject({ evidence_refs: ["합성 사진"] });
  });

  it("허용 밖 전이·증빙 없는 제출·확인자 없는 효과 확인은 422, 이력이 남지 않는다", async () => {
    const ctx = setup();
    const { actionId } = await actionOn(ctx);
    expect((await move(ctx, actionId, { toStatus: "effect_verified", checkedBy: "x", checkedOn: "2026-11-23" })).status).toBe(422);
    expect((await move(ctx, actionId, { toStatus: "paused" })).status).toBe(422);
    await move(ctx, actionId, { toStatus: "in_progress" });
    expect((await move(ctx, actionId, { toStatus: "evidence_submitted" })).status).toBe(422);
    await move(ctx, actionId, { toStatus: "evidence_submitted", evidenceRefs: ["합성 점검표"] });
    expect((await move(ctx, actionId, { toStatus: "effect_verified" })).status).toBe(422);
    expect(ctx.ledger.tables.actionEvents).toHaveLength(2);
  });

  it("보류: 예정→보류→진행→보류→예정, 보류에서 증빙 제출은 422 · 증빙 제출 뒤 보류는 422 · 보류 중 다음 상태 = 예정·진행", async () => {
    const ctx = setup();
    const { cycleId, actionId } = await actionOn(ctx);
    const held = await move(ctx, actionId, { toStatus: "on_hold" });
    expect(held.status).toBe(201);
    expect(held.body.action).toMatchObject({ status: "on_hold" });
    const list = await ctx.api(USER_A, "GET", "actions", {}, `${QA}&cycleId=${cycleId}`);
    expect((list.body.actions as { allowedNext: string[] }[])[0].allowedNext).toEqual(["planned", "in_progress"]);
    expect((await move(ctx, actionId, { toStatus: "evidence_submitted", evidenceRefs: ["합성 사진"] })).status).toBe(422);
    expect((await move(ctx, actionId, { toStatus: "in_progress" })).status).toBe(201);
    expect((await move(ctx, actionId, { toStatus: "on_hold" })).status).toBe(201);
    expect((await move(ctx, actionId, { toStatus: "planned" })).status).toBe(201);
    await move(ctx, actionId, { toStatus: "in_progress" });
    await move(ctx, actionId, { toStatus: "evidence_submitted", evidenceRefs: ["합성 사진"] });
    expect((await move(ctx, actionId, { toStatus: "on_hold" })).status).toBe(422);
    const events = ctx.ledger.tables.actionEvents.map((e) => `${e.from_status}>${e.to_status}`);
    expect(events).toEqual(["planned>on_hold", "on_hold>in_progress", "in_progress>on_hold", "on_hold>planned", "planned>in_progress", "in_progress>evidence_submitted"]);
  });

  it("화면이 본 상태와 지금 상태가 다르면 409(동시 수정)", async () => {
    const ctx = setup();
    const { actionId } = await actionOn(ctx);
    await move(ctx, actionId, { toStatus: "in_progress" });
    expect((await move(ctx, actionId, { toStatus: "evidence_submitted", evidenceRefs: ["x"], expectedFrom: "planned" })).status).toBe(409);
  });

  it("확정 회차의 조치도 이력으로 상태를 바꾼다 · 단계 입력 검사 · 다른 조직 403", async () => {
    const ctx = setup();
    const { cycleId, rowId, actionId } = await actionOn(ctx);
    await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성 사유" });
    expect((await move(ctx, actionId, { toStatus: "in_progress" })).status).toBe(201);
    expect((await ctx.api(USER_A, "POST", "actions", { ...A, assessmentId: rowId, measure: "합성", controlStage: "magic" })).status).toBe(400);
    expect((await ctx.api(USER_B, "POST", "action-events", { ...A, actionId, toStatus: "evidence_submitted", evidenceRefs: ["x"] })).status).toBe(403);
    expect((await ctx.api(USER_A, "POST", "action-events", { ...A, actionId: randomUUID(), toStatus: "in_progress" })).status).toBe(404);
  });

  it("조치 단계가 보호구뿐인 허용 불가 행은 품질 점검 RQ-R06", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    const rowId = await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    await ctx.api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, acceptable: "unacceptable" });
    await ctx.api(USER_A, "POST", "actions", { ...A, assessmentId: rowId, measure: "합성 보안경 지급", controlStage: "ppe", owner: "합성", dueOn: "2026-12-01" });
    const ids = ruleIds((await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).body);
    expect(ids.has("RQ-R06")).toBe(true);
    expect(ids.has("RQ-R02")).toBe(false); // 조치 행이 있으면 대책 있음
  });
});

// ── 참여·공유 기록 ──────────────────────────────────────────

describe("법정 기록(FR-13) — 참여·공유, 역할·인원수만", () => {
  it.each([
    ["participation", "RQ-P01", { stage: "risk_determination", method: "site_walkthrough", heldAt: "2026-11-02", participantCount: 3 }],
    ["sharing", "RQ-S01", { timing: "before", method: "posting", sharedAt: "2026-11-02", audience: "생산팀" }]
  ] as const)("deletes only the owner's draft %s record and restores %s", async (kind, warning, input) => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "초안");
    const other = await newCycle(ctx, "다른 회차");
    const query = `${QA}&cycleId=${cycleId}`;
    const saved = await ctx.api(USER_A, "POST", kind, { ...A, cycleId, ...input });
    expect(saved.status).toBe(201);
    const id = (saved.body[kind] as { id: string }).id;
    const remove = (user: string, key: string, q = query) => ctx.api(user, "DELETE", `${kind}/${key}`, {}, q);
    const missing = await remove(USER_A, randomUUID());
    expect(missing).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    expect(await remove(USER_B, id)).toEqual(missing);
    expect(await remove(USER_A, id, `${QA}&cycleId=${other}`)).toEqual(missing);
    const quality = async () => ruleIds((await ctx.api(USER_A, "GET", "quality", {}, query)).body);
    expect((await quality()).has(warning)).toBe(false);
    expect((await remove(USER_A, id)).status).toBe(200);
    expect((await quality()).has(warning)).toBe(true);
    expect(await remove(USER_A, id)).toEqual(missing);
  });

  it("rejects participation and sharing deletion in a confirmed cycle", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "확정");
    await addRow(ctx, cycleId, { hazard: "합성 위험" });
    expect((await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-20",
      confirmedByName: "담당", overrideReason: "합성 시험" })).status).toBe(200);
    for (const [kind, input] of [
      ["participation", { stage: "risk_determination", method: "site_walkthrough", heldAt: "2026-11-02", participantCount: 3 }],
      ["sharing", { timing: "before", method: "posting", sharedAt: "2026-11-02", audience: "생산팀" }]
    ] as const) {
      const saved = await ctx.api(USER_A, "POST", kind, { ...A, cycleId, ...input });
      expect(saved.status).toBe(201);
      const id = (saved.body[kind] as { id: string }).id;
      expect(await ctx.api(USER_A, "DELETE", `${kind}/${randomUUID()}`, {}, `${QA}&cycleId=${cycleId}`))
        .toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
      expect(await ctx.api(USER_A, "DELETE", `${kind}/${id}`, {}, `${QA}&cycleId=${cycleId}`))
        .toMatchObject({ status: 409, body: { code: "CONFIRMED" } });
      expect(ctx.ledger.tables[kind]).toHaveLength(1);
    }
  });

  it("4단계 참여·실시 전/후 공유를 넣으면 참여·공유 규칙이 사라지고, 조회로 돌아온다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await addRow(ctx, cycleId, { hazard: "합성 위험요인" });
    const stages = ["hazard_identification", "risk_determination", "control_planning", "post_control_check"];
    for (const [i, stage] of stages.entries()) {
      const res = await ctx.api(USER_A, "POST", "participation", {
        ...A,
        cycleId,
        stage,
        method: i === 0 ? "site_walkthrough" : "interview",
        heldAt: `2026-11-0${i + 2}`,
        participantCount: 4,
        participantRoles: "생산직 3·정비 1",
        workerRepRequested: i === 0 ? false : ""
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    for (const body of [
      { timing: "before", method: "posting", sharedAt: "2026-10-30", audience: "생산팀 전원", audienceCount: 20 },
      { timing: "after", method: "periodic_meeting", resultConfirmed: true, sharedAt: "2026-11-21T08:30:00+09:00", audience: "생산팀·정비팀", forNewOrChangedWorkers: true, evidenceRefs: ["합성 회의록"] }
    ]) {
      const res = await ctx.api(USER_A, "POST", "sharing", { ...A, cycleId, ...body });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const ids = ruleIds((await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).body);
    for (const id of ["RQ-P01", "RQ-P02", "RQ-P03", "RQ-P04", "RQ-S01", "RQ-S02", "RQ-S03"]) expect(ids.has(id), id).toBe(false);
    const records = await ctx.api(USER_A, "GET", "records", {}, `${QA}&cycleId=${cycleId}`);
    expect(records.body.participation).toHaveLength(4);
    expect(records.body.sharing).toHaveLength(2);
    const row = (records.body.participation as Record<string, unknown>[])[0];
    expect(row).not.toHaveProperty("roster_ref");
    expect(Object.keys(row).some((k) => /name/iu.test(k))).toBe(false);
  });

  it("실명·명부 키는 400 NAMES_NOT_ACCEPTED, 잘못된 값은 400 + 칸별 오류", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    const base = { ...A, cycleId, stage: "hazard_identification", method: "site_walkthrough", heldAt: "2026-11-02", participantCount: 1 };
    for (const key of ["participantNames", "rosterRef", "names"]) {
      const res = await ctx.api(USER_A, "POST", "participation", { ...base, [key]: ["합성 홍길동"] });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("NAMES_NOT_ACCEPTED");
    }
    const bad = await ctx.api(USER_A, "POST", "participation", { ...base, stage: "x", heldAt: "어제", participantCount: -1 });
    expect(bad.status).toBe(400);
    expect((bad.body.errors as { field: string }[]).map((e) => e.field).sort()).toEqual(["heldAt", "participantCount", "stage"]);
    expect((await ctx.api(USER_A, "POST", "sharing", { ...A, cycleId, timing: "after", method: "other_explicit", sharedAt: "2026-11-02", audience: "x" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "sharing", { ...A, cycleId, timing: "after", method: "posting", sharedAt: "2026-11-02", audience: " " })).status).toBe(400);
    expect(ctx.ledger.tables.participation).toHaveLength(0);
    expect(ctx.ledger.tables.sharing).toHaveLength(0);
  });

  it("확정 뒤에도 추가(013 append) · 다른 조직 403 · 남의 회차 404", async () => {
    const ctx = setup();
    const cycleId = await confirmedCycleWithRows(ctx);
    const body = { ...A, cycleId, timing: "after", method: "electronic", sharedAt: "2026-11-24", audience: "전 직원" };
    expect((await ctx.api(USER_A, "POST", "sharing", body)).status).toBe(201);
    expect((await ctx.api(USER_B, "POST", "sharing", body)).status).toBe(403);
    expect((await ctx.api(USER_B, "GET", "records", {}, `${QA}&cycleId=${cycleId}`)).status).toBe(403);
    expect((await ctx.api(USER_A, "POST", "sharing", { ...body, cycleId: randomUUID() })).status).toBe(404);
  });
});

describe("B7 교육 실시 기록", () => {
  it("직접 입력한 공유는 추가 입력 필드와 무관하게 매번 저장한다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "합성 회차");
    const body = { ...A, cycleId, timing: "after", method: "posting", sharedAt: "2026-11-25", audience: "하역반" };
    const send = (extra: Record<string, unknown>) => ctx.api(USER_A, "POST", "sharing", { ...body, ...extra });
    const requestId = randomUUID();
    expect((await send({ requestId: "wrong" })).status).toBe(201);
    const posts = await Promise.all([send({ requestId }), send({ requestId }), send({}), send({})]);
    expect(posts.map(result => result.status)).toEqual([201, 201, 201, 201]);
    expect(posts[0].body.sharing).not.toEqual(posts[1].body.sharing);
    expect(ctx.ledger.tables.sharing).toHaveLength(5);
  });

  it("같은 회차의 전파본 연결을 검증해야 네 항목을 따로 확인하지 않아도 결과 공유로 인정한다", async () => {
    const ctx = setup();
    const cycleId = await confirmedCycleWithRows(ctx);
    const scope = { ...A, cycleId };
    const issued = await ctx.api(USER_A, "POST", "meeting-exports", { ...scope, kind: "broadcast" });
    expect(issued.status).toBe(201);
    const artifactId = (issued.body.artifact as { id: string }).id;
    const ref = `사용 전파본 · ${artifactId}`;
    const send = (extra: Record<string, unknown>) => ctx.api(USER_A, "POST", "sharing", {
      ...scope, timing: "after", method: "posting", sharedAt: "2026-11-25", audience: "운반반", ...extra
    });
    const pending = async () => ruleIds((await ctx.api(USER_A, "GET", "quality", {}, `${QA}&cycleId=${cycleId}`)).body).has("RQ-S02");
    expect((await send({ artifactId, cycleId: await newCycle(ctx, "다른 회차") })).status).toBe(400);
    expect((await send({ artifactId, timing: "before" })).status).toBe(400);
    expect((await send({ artifactId: randomUUID() })).status).toBe(400);
    expect((await send({ evidenceRefs: [ref] })).status).toBe(201);
    expect(await pending()).toBe(true);
    for (const extra of [{}, { resultConfirmed: false }, { resultConfirmed: true }]) {
      const saved = await send({ artifactId, ...extra });
      expect(saved.status).toBe(201);
      expect(saved.body.sharing).toMatchObject({ evidence_refs: [ref, { resultConfirmed: true }] });
    }
    expect(await pending()).toBe(false);
  });

  it("같은 전파본의 동시 실시 확인과 이후 실시 확인을 모두 따로 저장한다", async () => {
    const ctx = setup();
    const cycleId = await confirmedCycleWithRows(ctx);
    const scope = { ...A, cycleId };
    const issued = await ctx.api(USER_A, "POST", "meeting-exports", { ...scope, kind: "broadcast" });
    expect(issued.status).toBe(201);
    const artifactId = (issued.body.artifact as { id: string }).id;
    const body = { ...scope, timing: "after", method: "posting", sharedAt: "2026-11-25", audience: "운반반", audienceCount: 3, artifactId, requestId: randomUUID() };
    const send = (record: Record<string, unknown>) => ctx.api(USER_A, "POST", "sharing", record);
    const responses = await Promise.all([send(body), send(body), send({ ...body, requestId: randomUUID(), sharedAt: "2026-11-26" }), send({ ...body, requestId: randomUUID(), audience: "조립반" })]);
    expect(responses.map(r => r.status)).toEqual([201, 201, 201, 201]);
    expect(responses[0].body.sharing).not.toEqual(responses[1].body.sharing);
    const amended = await send({ ...body, sharedAt: "2026-11-24T16:03:00Z", audienceCount: 5, evidenceRefs: ["두 번째 입력"] });
    expect(amended.body.sharing).toMatchObject({ audience_count: 5 });
    expect(ctx.ledger.tables.sharing).toHaveLength(5);
    for (const row of ctx.ledger.tables.sharing) expect(row.evidence_refs).toContain(`사용 전파본 · ${artifactId}`);
  });

  it("교육일·종류·대상·인원·교육자·교안을 회차에서 다시 읽고 신규 근로자 공유를 점검한다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "합성 회차");
    const query = `${QA}&cycleId=${cycleId}`;
    await addRow(ctx, cycleId, { hazard: "합성 위험" });
    const issued = await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, course: "hire", educationDate: "2026-11-25" });
    expect(issued.status).toBe(201);
    const materialId = (issued.body.artifact as { id: string }).id;
    const body = { ...A, cycleId, timing: "before", method: "safety_education", sharedAt: "2026-11-25",
      course: "hire", instructorRole: "교육 담당", materialId, audience: "설비 작업자",
      audienceCount: 3, forNewOrChangedWorkers: true, evidenceRefs: ["합성 실시 일지"] };
    expect((await ctx.api(USER_A, "POST", "sharing", { ...body, instructorRole: " " })).status).toBe(400);
    const otherMaterial = await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "2026-11-25" });
    expect(otherMaterial.status).toBe(201);
    for (const patch of [{ materialId: (otherMaterial.body.artifact as { id: string }).id }, { materialId: randomUUID() },
      { sharedAt: "2026-02-30" }, { audienceCount: true }, { audience: {} }, { method: ["safety_education"] }]) {
      expect((await ctx.api(USER_A, "POST", "sharing", { ...body, ...patch })).status).toBe(400);
    }
    expect(ctx.ledger.tables.sharing).toHaveLength(0);
    expect((await ctx.api(USER_A, "POST", "sharing", body)).status).toBe(201);
    expect((await ctx.api(USER_A, "GET", "records", {}, query)).body.sharing).toMatchObject([{
      cycle_id: cycleId, method_detail: "채용 시 교육", shared_at: expect.stringContaining("2026-11-25"),
      audience: "설비 작업자", audience_count: 3, note: "교육자 역할 · 교육 담당", for_new_or_changed_workers: true,
      evidence_refs: ["합성 실시 일지", `사용 교안 · ${materialId}`]
    }]);
    expect(ruleIds((await ctx.api(USER_A, "GET", "quality", {}, query)).body).has("RQ-S03")).toBe(false);
    expect((await ctx.api(USER_A, "POST", "sharing", { ...body, timing: "after", sharedAt: "2026-11-26" })).status).toBe(201);
    const afterEducation = ruleIds((await ctx.api(USER_A, "GET", "quality", {}, query)).body);
    expect(afterEducation.has("RQ-S01")).toBe(false);
    expect(afterEducation.has("RQ-S02")).toBe(true);
    expect(afterEducation.has("RQ-S03")).toBe(false);
    const earlier = structuredClone(ctx.ledger.tables.sharing);
    const result = { ...body, timing: "after", resultConfirmed: true };
    expect((await ctx.api(USER_A, "POST", "sharing", { ...result, resultConfirmed: "true" })).status).toBe(400);
    const forged = { ...body, timing: "after", evidenceRefs: [{ resultConfirmed: true }] };
    expect((await ctx.api(USER_A, "POST", "sharing", forged)).status).toBe(400);
    expect(ruleIds((await ctx.api(USER_A, "GET", "quality", {}, query)).body).has("RQ-S02")).toBe(true);
    expect((await ctx.api(USER_A, "POST", "sharing", result)).status).toBe(201);
    expect(ruleIds((await ctx.api(USER_A, "GET", "quality", {}, query)).body).has("RQ-S02")).toBe(false);
    expect(ctx.ledger.tables.sharing.slice(0, 2)).toEqual(earlier);
  });
});

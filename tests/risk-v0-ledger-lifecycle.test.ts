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
    ctx.ledger.tables.participation.push({ id: randomUUID(), organization_id: ORG_A, site_id: SITE_A, cycle_id: cycleId, stage: "hazard_identification", method: "site_walkthrough", method_detail: "", walkthrough_exception_reason: null, held_at: "2026-11-02T00:00:00Z", participant_count: 3, participant_roles: "생산직", worker_rep_requested: null, worker_rep_participated: null, note: "", created_at: "2026-11-02T00:00:00Z" });
    const res = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.quality).toMatchObject({ policy: "block", reasonRecorded: false, summary: { required: 0 } });
  });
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

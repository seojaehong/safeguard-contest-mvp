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

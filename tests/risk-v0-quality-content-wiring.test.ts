// 내용 점검 연결 — 라이브러리 집계(content-reference)·원장 서비스(직전 회차 행·참고 데이터 주입)·점검 API(업종·공정 인자).
// 값은 전부 합성이다(실제 사업장·KRAS 문장 없음). 공정·업종 코드도 지은 값이다.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildContentReference } from "@/lib/risk-v0/content-reference";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { HazardSuggestionReader, LibraryHarmRow } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type ContentCodes } from "@/lib/risk-v0/ledger-service";
import type { ContentReference } from "@/lib/risk-v0/quality-content";
import { fakeHazardReader, link } from "./helpers/hazard-taxonomy-fakes";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const HARMS: LibraryHarmRow[] = [
  { concept_id: "c-fall-1", harm_code: "FALL_HEIGHT", harm_label: "떨어짐(추락)", severity: 4 },
  { concept_id: "c-fall-2", harm_code: "FALL_HEIGHT", harm_label: "떨어짐(추락)", severity: 3 },
  { concept_id: "c-caught", harm_code: "CAUGHT_IN", harm_label: "끼임·말림", severity: 2 },
  { concept_id: "c-elec", harm_code: "ELECTRIC", harm_label: "감전", severity: 3 },
  { concept_id: "c-slip", harm_code: "SLIP_TRIP", harm_label: "넘어짐(미끄러짐·걸림)", severity: 2 }
];

function reader(withHarms = true): HazardSuggestionReader {
  const base = fakeHazardReader({
    links: [link("c-fall-1", "kras_process", "PX-1"), link("c-caught", "kras_process", "PX-1"), link("c-fall-2", "kras_process", "PX-2"), link("c-elec", "kras_process", "PX-3")]
  });
  return withHarms ? { ...base, libraryHarms: async () => HARMS, industryProcesses: async (code) => (code === "IND-9" ? ["PX-1", "PX-2", "PX-3"] : []) } : base;
}

describe("내용 점검 참고 데이터(content-reference)", () => {
  it("업종을 주면 그 업종 공정 비율이 prevalence, 하한은 그 개념들의 최솟값", async () => {
    const ref = (await buildContentReference(reader(), { sclsfCd: "IND-9" }))!;
    const by = Object.fromEntries(ref.harms.map((h) => [h.harmCode, h]));
    expect(by.FALL_HEIGHT).toMatchObject({ label: "떨어짐(추락)", severityFloor: 3 });
    expect(by.FALL_HEIGHT.prevalence).toBeCloseTo(2 / 3);
    expect(by.CAUGHT_IN.prevalence).toBeCloseTo(1 / 3);
    expect(by.SLIP_TRIP).toMatchObject({ prevalence: 0, severityFloor: 2 });
    // 응답에는 우리 어휘만 — 공정·업종 코드가 실리지 않는다
    expect(JSON.stringify(ref)).not.toMatch(/PX-|IND-/u);
  });

  it("공정을 주면 그 공정 하나, 아무것도 안 주면 prevalence 없이 하한만", async () => {
    const one = (await buildContentReference(reader(), { procCd: "PX-1" }))!;
    expect(one.harms.find((h) => h.harmCode === "CAUGHT_IN")!.prevalence).toBe(1);
    const none = (await buildContentReference(reader(), {}))!;
    expect(none.harms.every((h) => h.prevalence === null)).toBe(true);
    expect(none.harms.find((h) => h.harmCode === "FALL_HEIGHT")!.severityFloor).toBe(3);
  });

  it("라이브러리 전체를 못 읽는 조회기면 null", async () => {
    expect(await buildContentReference(reader(false), { sclsfCd: "IND-9" })).toBeNull();
  });
});

// ── 원장 서비스·API ──
const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG = "00000000-0000-4000-8000-00000000a001";
const SITE = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG, siteId: SITE };
const QA = `organizationId=${ORG}&siteId=${SITE}`;

function setup(contentReference?: (codes: ContentCodes) => Promise<ContentReference | null>) {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG, name: "합성 조직", owner_id: USER }], [{ id: SITE, organization_id: ORG, name: "합성 사업장" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem), scopeReader: ledger.reader, newId: randomUUID, today: () => "2026-11-28", contentReference });
  const api = (method: string, path: string, body: unknown = {}, query = "") => handleLedgerApi(service, USER, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { ledger, api };
}
type Ctx = ReturnType<typeof setup>;
const newCycle = async (ctx: Ctx, label: string, extra: Record<string, unknown> = {}) => ((await ctx.api("POST", "cycles", { ...A, cycleLabel: label, assessmentType: "regular", ...extra })).body.cycle as { id: string }).id;
const addRow = async (ctx: Ctx, cycleId: string, fields: Record<string, unknown>) => (await ctx.api("POST", "assessments", { ...A, cycleId, fields, scale: {} })).body.assessmentId as string;
type Finding = { ruleId: string; level: string };
const quality = async (ctx: Ctx, cycleId: string, extra = "") => (await ctx.api("GET", "quality", {}, `${QA}&cycleId=${cycleId}${extra}`)).body as { findings: Finding[]; summary: { required: number } };

describe("원장 품질 점검에 내용 점검 연결", () => {
  it("업종 인자를 참고 데이터 조회로 넘기고, 흔한 재해형태가 없으면 RQ-Q01 1건 · 참고 데이터가 없으면 건너뛴다", async () => {
    const seen: ContentCodes[] = [];
    const ctx = setup(async (codes) => {
      seen.push(codes);
      return buildContentReference(reader(), codes);
    });
    const cycleId = await newCycle(ctx, "2026 정기");
    await addRow(ctx, cycleId, { hazard: "분전반 충전부 노출로 감전", accidentType: "감전" });
    const res = await quality(ctx, cycleId, "&sclsfCd=IND-9");
    expect(seen).toEqual([{ sclsfCd: "IND-9", procCd: undefined }]);
    const q01 = res.findings.filter((f) => f.ruleId === "RQ-Q01");
    expect(q01).toHaveLength(1);
    expect(q01[0].level).toBe("warning");
    // 업종 없이 부르면 prevalence 가 없어 Q01 없음
    expect((await quality(ctx, cycleId)).findings.some((f) => f.ruleId === "RQ-Q01")).toBe(false);
  });

  it("참고 데이터 조회가 실패해도 품질 점검은 그대로 돈다(Q01·Q02 만 빠짐) · 일반어뿐인 행은 RQ-Q06", async () => {
    const ctx = setup(async () => {
      throw new Error("합성 실패");
    });
    const cycleId = await newCycle(ctx, "2026 정기");
    await addRow(ctx, cycleId, { hazard: "작업자 부주의" });
    const res = await quality(ctx, cycleId, "&sclsfCd=IND-9");
    const ids = new Set(res.findings.map((f) => f.ruleId));
    expect(ids.has("RQ-Q06")).toBe(true);
    expect(ids.has("RQ-C01")).toBe(true);
  });

  it("너무 긴 업종 코드는 400", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    expect((await ctx.api("GET", "quality", {}, `${QA}&cycleId=${cycleId}&sclsfCd=${"9".repeat(41)}`)).status).toBe(400);
  });

  it("직전 회차와 날짜만 다른 업로드 행이 90% 이상이면 RQ-Q03 — 서비스가 직전 회차 행을 위험요인 id 로 짝짓는다", async () => {
    const ctx = setup();
    const prev = await newCycle(ctx, "2025 정기");
    const next = await newCycle(ctx, "2026 정기", { previousCycleId: prev });
    const texts = ["개구부 단부 떨어짐", "회전부 손 끼임", "충전부 감전", "젖은 바닥 넘어짐", "절단기 날 베임"];
    for (const [cycleId, due] of [
      [prev, "2025-12-31"],
      [next, "2026-12-31"]
    ] as const) {
      for (const hazard of texts) await addRow(ctx, cycleId, { hazard, controlMeasure: `${hazard} 방호 조치`, due });
    }
    // 파일에서 올린 행처럼 원본 위치·위험요인 id 를 붙인다(업로드 경로를 대신한다)
    ctx.ledger.tables.assessments.forEach((r, i) => Object.assign(r, { hazard_id: `H-${i % 5}`, anchor_row: r.cycle_id === next ? 10 + (i % 5) : null }));
    const found = (await quality(ctx, next)).findings.filter((f) => f.ruleId === "RQ-Q03");
    expect(found).toHaveLength(1);
    // 이월만 한 초안(원본 위치 없음)은 건너뛴다
    ctx.ledger.tables.assessments.forEach((r) => Object.assign(r, { anchor_row: null }));
    expect((await quality(ctx, next)).findings.some((f) => f.ruleId === "RQ-Q03")).toBe(false);
  });
});

describe("결과 화면 — 내용 점검(후보) 묶음", () => {
  it("RQ-Q* 는 따로 묶고 순서는 지킨다 · 묶음 이름·설명에 판정 문구가 없다", async () => {
    const { splitContentFindings, CONTENT_FINDING_TITLE, CONTENT_FINDING_NOTE } = await import("@/lib/risk-v0/result-view");
    const split = splitContentFindings([{ ruleId: "RQ-C01" }, { ruleId: "RQ-Q06" }, { ruleId: "RQ-R01" }, { ruleId: "RQ-Q01" }]);
    expect(split.main.map((f) => f.ruleId)).toEqual(["RQ-C01", "RQ-R01"]);
    expect(split.content.map((f) => f.ruleId)).toEqual(["RQ-Q06", "RQ-Q01"]);
    expect(CONTENT_FINDING_TITLE).toBe("내용 점검(후보)");
    expect(`${CONTENT_FINDING_TITLE}${CONTENT_FINDING_NOTE}`).not.toMatch(/적법|보장|적정성 확인/u);
  });

  it("사용 기록 quality_run 의 경고 수는 칸 점검 경고만 센다(내용 점검 후보 제외) — 023 일별 합계·화면 「확인할 곳」과 같은 뜻", async () => {
    const { usageWarningCount } = await import("@/lib/risk-v0/result-view");
    const findings = [
      { ruleId: "RQ-R01", level: "warning" },
      { ruleId: "RQ-Q01", level: "warning" },
      { ruleId: "RQ-Q06", level: "warning" },
      { ruleId: "RQ-C01", level: "required" }
    ];
    expect(usageWarningCount({ summary: { warning: 3 }, findings })).toBe(1);
    expect(usageWarningCount({ summary: { warning: 0 }, findings: [] })).toBe(0);
  });
});

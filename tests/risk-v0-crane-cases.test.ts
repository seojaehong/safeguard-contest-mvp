// 천장크레인 모델 사업장 견본 3종(tests/fixtures/risk-v0/crane-cases.ts)을 실제 위험성평가 모듈에 흘린다.
//   척도 해석(scale-spec) · 행 입력(applyRiskInput) · 품질 점검(quality) · 회차 비교(compare) · 법정 기록 입력(legal-records).
// 기대값은 견본 요약 쪽의 숫자다. 2026-11-24 todo 5건(조건부 허용 등록·조건부 허용 값·도급 공동평가·확인주기·체크리스트 적합/부적합)을 통과 시험으로 바꿨다.
import { describe, expect, it } from "vitest";

import { compareRevisions } from "@/lib/risk-v0/compare";
import { isResultSharingMethod, parseContractAssessmentMode, parseParticipation, parseSharing } from "@/lib/risk-v0/legal-records";
import { splitCycleOwner as splitCycleOwnerCell, splitPhaseTriple } from "@/lib/risk-v0/multi-value";
import { evaluateQuality, parseLooseDate, type QualityFinding, type QualityInput, type QualityRowInput, type QualityScaleInput } from "@/lib/risk-v0/quality";
import { RISK_V0_ACCEPTABLE, type RiskV0Acceptable, type RiskV0Row } from "@/lib/risk-v0/row";
import { gradeOf } from "@/lib/risk-v0/scale-registry";
import { applyRiskInput, BUILTIN_SPECS, computeLevel, gradeFor, suggestScale, validateCustomScale, withinBoundary, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import { LEDGER_FIELDS, suggestTarget } from "@/lib/risk-v0/sheet-binding";
import {
  CASE_A_CONDITIONAL_GRADES,
  CASE_A_ROWS,
  CASE_A_SCALE,
  CASE_A_SUMMARY,
  CASE_A_UNACCEPTABLE_GRADES,
  CASE_B_ACCEPTABLE_LEVELS,
  CASE_B_JOINT,
  CASE_B_ROWS,
  CASE_B_SUMMARY,
  CASE_C_ITEMS,
  CASE_C_OPS,
  CASE_C_SUMMARY,
  type CaseARow
} from "./fixtures/risk-v0/crane-cases";

// ── 공통 ─────────────────────────────────────────────

const TODAY = "2026-11-24";
/** 합성값 — 견본 평가일은 「2026. 11. .」로 날이 비어 있다 */
const SYNTHETIC_DATE = "2026-11-02";

function registered(input: Parameters<typeof validateCustomScale>[0], key: string): ScaleSpec {
  const { spec, errors } = validateCustomScale(input);
  expect(errors).toEqual([]);
  return { ...spec!, key };
}

function scaleInput(spec: ScaleSpec, id: string): QualityScaleInput {
  return { id, formula: spec.formula, axes: spec.axes, scaleKey: spec.key };
}

function countBy<T>(items: readonly T[], key: (item: T) => string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item) ?? "(없음)";
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

/** 행 대상 점검 결과를 규칙별로 센다 */
function rowRuleCounts(findings: QualityFinding[]): Record<string, number> {
  return countBy(findings.filter((f) => f.target.kind === "row"), (f) => f.ruleId);
}

function rowsOf(findings: QualityFinding[], ruleId: string): string[] {
  return findings.filter((f) => f.ruleId === ruleId && f.target.kind === "row").map((f) => (f.target.kind === "row" ? f.target.assessmentId : ""));
}

const blankDash = (text: string) => (text.trim() === "—" ? "" : text);

// ── 사례 A: 빈도·강도법 5×4 ─────────────────────────────

/** 「1·4·4」 → 가능성·중대성·위험성(lib 다중값 분리) */
function parseAfter(text: string): { likelihood: number; severity: number; risk: number } {
  const triple = splitPhaseTriple(text);
  if (!triple) throw new Error(`개선 후 칸 「${text}」을 나눌 수 없다`);
  return { likelihood: triple.likelihood, severity: triple.severity, risk: triple.riskLevel };
}

const specA = () => registered(CASE_A_SCALE, "custom-5x4-conditional");
/** 조건부 등급을 명세에 직접 넣은 판(chem_4x4 와 같은 방식). 등록 검사로 넣는 판은 아래 「조건부 허용 등급을 받아」 시험 */
const specAWithConditional = (): ScaleSpec => {
  const spec = specA();
  return { ...spec, acceptableBoundary: { ...spec.acceptableBoundary, conditionalGrades: [...CASE_A_CONDITIONAL_GRADES] } };
};

/** 사람이 정한 허용 여부 — 허용 불가 등급이면 unacceptable, 조건부(8)는 conditional(조건부 허용) */
function acceptableA(spec: ScaleSpec, row: CaseARow): RiskV0Acceptable {
  const grade = gradeFor(spec, { likelihood: row.likelihood, severity: row.severity });
  if (grade !== null && (CASE_A_UNACCEPTABLE_GRADES as readonly string[]).includes(grade)) return "unacceptable";
  if (grade !== null && (CASE_A_CONDITIONAL_GRADES as readonly string[]).includes(grade)) return "conditional";
  return "acceptable";
}

function qualityRowA(spec: ScaleSpec, row: CaseARow): QualityRowInput {
  const after = parseAfter(row.after);
  return {
    id: `A-${row.no}`,
    hazardId: null,
    anchorRow: row.no + 4,
    scaleId: "s-a",
    acceptable: acceptableA(spec, row),
    fields: {
      process: row.task,
      hazard: row.hazard,
      accidentType: row.accidentType,
      legalRequirement: row.legal,
      currentControls: row.current,
      controlMeasure: row.measure,
      owner: row.owner,
      due: row.due
    },
    scale: { likelihood: row.likelihood, severity: row.severity, riskLevel: row.risk, residualLikelihood: after.likelihood, residualSeverity: after.severity, residualRiskLevel: after.risk }
  };
}

function v0Row(hazardId: string, hazard: string, raw: Record<string, unknown>): RiskV0Row {
  return {
    hazardId,
    location: "",
    process: "",
    task: "",
    equipment: "천장크레인",
    hazardCategory: "",
    cause: "",
    accidentType: "",
    hazard,
    identificationMethod: "",
    workerReported: null,
    currentControls: "",
    method: "빈도·강도법",
    // RiskV0Row.scaleId 는 내장 척도 id 만 받는다 — 자체 5×4 척도 키를 실을 수 없어 kras_5x4 로 둔다
    scaleId: "kras_5x4",
    acceptable: "unknown",
    raw,
    controlMeasure: "",
    controlStage: null,
    legalRequirement: "",
    interimMeasure: "",
    owner: "",
    due: "",
    completedDate: "",
    verificationChecker: "",
    verificationDate: "",
    workerRepConfirmed: null
  };
}

/** 견본 서술(평가팀 구성·순회 점검·면담·공유·기록 목록)을 참여·공유 입력으로. 일자는 합성값 */
function recordsA() {
  const participation = [
    { stage: "hazard_identification", method: "site_walkthrough", participantCount: 4, participantRoles: "운전원·줄걸이·신호수", workerRepRequested: true, workerRepParticipated: true },
    { stage: "hazard_identification", method: "interview", participantCount: 4, participantRoles: "운전원·줄걸이 작업자", workerRepRequested: true, workerRepParticipated: true },
    { stage: "risk_determination", method: "interview", participantCount: 4, participantRoles: "운전원·줄걸이·신호수", workerRepRequested: true, workerRepParticipated: true },
    { stage: "control_planning", method: "interview", participantCount: 4, participantRoles: "운전원·줄걸이·신호수", workerRepRequested: true, workerRepParticipated: true }
    // 「이행 후 허용 수준 확인」은 견본 일정상 2027년 2월 예정 — 아직 기록이 없다
  ].map((body) => parseParticipation({ ...body, heldAt: SYNTHETIC_DATE }));
  const sharing = [
    { timing: "before", method: "posting", audience: "크레인 작업 근로자", forNewOrChangedWorkers: false },
    { timing: "after", method: "posting", audience: "크레인 동별 근로자", forNewOrChangedWorkers: false },
    { timing: "after", method: "periodic_meeting", audience: "크레인 작업 근로자(매일 TBM)", forNewOrChangedWorkers: false },
    { timing: "after", method: "briefing_session", audience: "신규·작업 변경자(작업 전 개별 설명)", forNewOrChangedWorkers: true }
  ].map((body) => parseSharing({ ...body, sharedAt: SYNTHETIC_DATE }));
  return { participation, sharing };
}

describe("사례 A — 빈도·강도법 5×4(곱) 12행", () => {
  it("판단 기준이 자체 척도로 등록된다(구간이 나올 수 있는 점수를 모두 덮는다)", () => {
    const spec = specA();
    expect(spec.formula).toBe("product");
    expect(spec.gradeLabels).toEqual(["매우낮음", "낮음", "보통", "높음", "매우높음"]);
  });

  it("서식의 위험성(개선 전·후)이 가능성×중대성 계산값과 행마다 같다", () => {
    const spec = specA();
    for (const row of CASE_A_ROWS) {
      expect(computeLevel(spec, row.likelihood, row.severity), `No.${row.no} 개선 전`).toBe(row.risk);
      const after = parseAfter(row.after);
      expect(computeLevel(spec, after.likelihood, after.severity), `No.${row.no} 개선 후`).toBe(after.risk);
    }
  });

  it("행 입력: 가능성·중대성을 넣으면 서버가 위험성(개선 전·후)을 계산해 채운다", () => {
    const spec = specA();
    for (const row of CASE_A_ROWS) {
      const after = parseAfter(row.after);
      const { values, errors } = applyRiskInput(spec, { likelihood: row.likelihood, severity: row.severity, riskLevel: 999, residualLikelihood: after.likelihood, residualSeverity: after.severity }, {});
      expect(errors).toEqual([]);
      expect(values.riskLevel).toBe(row.risk);
      expect(values.residualRiskLevel).toBe(after.risk);
    }
  });

  it("요약 수치: 허용 불가 9건 → 0건, 평균 10.7 → 4.0(63% 감소)", () => {
    const spec = specA();
    const before = CASE_A_ROWS.map((r) => ({ score: r.risk, grade: gradeFor(spec, { likelihood: r.likelihood, severity: r.severity }) }));
    const after = CASE_A_ROWS.map((r) => {
      const a = parseAfter(r.after);
      return { score: a.risk, grade: gradeFor(spec, { likelihood: a.likelihood, severity: a.severity }) };
    });
    const unacceptable = (list: { grade: string | null }[]) => list.filter((x) => (CASE_A_UNACCEPTABLE_GRADES as readonly string[]).includes(x.grade ?? "")).length;
    const mean = (list: { score: number }[]) => list.reduce((s, x) => s + x.score, 0) / list.length;

    expect(unacceptable(before)).toBe(CASE_A_SUMMARY.unacceptableBefore);
    expect(unacceptable(after)).toBe(CASE_A_SUMMARY.unacceptableAfter);
    expect(Math.round(mean(before) * 10) / 10).toBe(CASE_A_SUMMARY.averageBefore);
    expect(Math.round(mean(after) * 10) / 10).toBe(CASE_A_SUMMARY.averageAfter);
    expect(Math.round((1 - mean(after) / mean(before)) * 100)).toBe(CASE_A_SUMMARY.reductionPercent);
    // 분포 — 개선 전 16점 2 · 12점 3 · 9점 4 · 8점 3 / 개선 후 8점 1 · 4점 7 · 3점 4
    expect(countBy(before, (x) => String(x.score))).toEqual({ "16": 2, "12": 3, "9": 4, "8": 3 });
    expect(countBy(after, (x) => String(x.score))).toEqual({ "8": 1, "4": 7, "3": 4 });
  });

  it("허용 경계 — 조건부 등급을 넣은 명세면 개선 후 허용 11 · 조건부 잔류 1(No.3, 8점) · 허용 불가 0", () => {
    const spec = specAWithConditional();
    const after = CASE_A_ROWS.map((r) => ({ no: r.no, within: withinBoundary(spec, parseAfter(r.after)) }));
    expect(after.filter((x) => x.within === true)).toHaveLength(11);
    expect(after.filter((x) => x.within === null).map((x) => x.no)).toEqual([CASE_A_SUMMARY.conditionalResidualNo]);
    expect(after.filter((x) => x.within === false)).toHaveLength(0);
    const before = CASE_A_ROWS.map((r) => withinBoundary(spec, r));
    expect(countBy(before, (x) => String(x))).toEqual({ false: 9, null: 3 });
  });

  it("조건부 등급 없이 등록한 척도는 8점을 「경계 밖」으로 본다(조건부는 등록 때 conditionalGrades 로 넣어야 한다)", () => {
    const spec = specA();
    expect(spec.acceptableBoundary).toEqual({ acceptableGrades: ["매우낮음", "낮음"] });
    expect(withinBoundary(spec, { likelihood: 2, severity: 4 })).toBe(false);
    const afterOutside = CASE_A_ROWS.filter((r) => withinBoundary(spec, parseAfter(r.after)) === false).map((r) => r.no);
    expect(afterOutside).toEqual([3]);
  });

  it("자체 척도 등록(validateCustomScale)이 조건부 허용 등급(8 보통)을 받아, 8점을 경계 밖이 아니라 「판단 보류(null)」로 둔다", () => {
    const spec = registered({ ...CASE_A_SCALE, conditionalGrades: [...CASE_A_CONDITIONAL_GRADES] }, "custom-5x4-conditional");
    expect(spec.acceptableBoundary).toEqual({ acceptableGrades: ["매우낮음", "낮음"], conditionalGrades: ["보통"] });
    expect(withinBoundary(spec, { likelihood: 2, severity: 4 })).toBeNull();
    const after = CASE_A_ROWS.map((r) => withinBoundary(spec, parseAfter(r.after)));
    expect(countBy(after, (x) => String(x))).toEqual({ true: 11, null: 1 });
    // 조건부 등급은 등급 글자 중에서, 허용 등급과 겹치지 않게
    expect(validateCustomScale({ ...CASE_A_SCALE, conditionalGrades: ["없는 등급"] }).errors).toContain("조건부 허용 등급은 등급 글자 중에서 고른다");
    expect(validateCustomScale({ ...CASE_A_SCALE, conditionalGrades: ["낮음"] }).errors).toContain("조건부 허용 등급은 허용 등급과 겹치지 않게 고른다");
    // 수준 고르기 척도도 같은 칸을 받는다
    const level = registered({ name: "3단계(중 조건부)", shape: "level", axes: [{ label: "수준", values: ["상", "중", "하"] }], acceptableGrades: ["하"], conditionalGrades: ["중"] }, "custom-level-conditional");
    expect(level.acceptableBoundary).toEqual({ acceptableGrades: ["하"], conditionalGrades: ["중"] });
    expect(withinBoundary(level, { level: "중" })).toBeNull();
  });

  it("행 허용 여부(acceptable)에 「조건부 허용」(conditional) 값이 있다 — 8점 행(No.6·7·11)은 conditional, 허용 여부 미정(RQ-R09)이 아니다", () => {
    expect(RISK_V0_ACCEPTABLE).toEqual(["acceptable", "unacceptable", "conditional", "unknown"]);
    const spec = specA();
    expect(CASE_A_ROWS.filter((r) => acceptableA(spec, r) === "conditional").map((r) => r.no)).toEqual([6, 7, 11]);
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "안전관리자" },
      scales: [scaleInput(spec, "s-a")],
      rows: CASE_A_ROWS.map((r) => qualityRowA(spec, r)),
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(findings.some((f) => f.ruleId === "RQ-R09")).toBe(false);
  });

  it("병합 셀 「1·4·4」(개선 후 가능성·중대성·위험성)을 다중값으로 나눈다 — 칸 수가 다르거나 숫자가 아니면 나누지 않는다", () => {
    expect(splitPhaseTriple("1·4·4")).toEqual({ likelihood: 1, severity: 4, riskLevel: 4 });
    expect(splitPhaseTriple(" 2 · 4 · 8 ")).toEqual({ likelihood: 2, severity: 4, riskLevel: 8 });
    expect(splitPhaseTriple("1·4")).toBeNull();
    expect(splitPhaseTriple("상·중·하")).toBeNull();
    expect(CASE_A_ROWS.every((r) => splitPhaseTriple(r.after) !== null)).toBe(true);
  });

  it("척도 제안은 내장 kras_5x4 를 고르고, 내장 5×4 는 곱으로 위험성을 계산해 등급(KOSHA GUIDE X-14-2014 표4 후보 구간)을 낸다", () => {
    const columns = [
      { header: "가능성", target: "scale:likelihood", samples: CASE_A_ROWS.map((r) => r.likelihood) },
      { header: "중대성", target: "scale:severity", samples: CASE_A_ROWS.map((r) => r.severity) },
      { header: "위험성", target: "scale:riskLevel", samples: CASE_A_ROWS.map((r) => r.risk) }
    ];
    expect(suggestScale(columns)?.id).toBe("kras_5x4");
    const kras = BUILTIN_SPECS.kras_5x4;
    expect(computeLevel(kras, 4, 4)).toBe(16);
    for (const row of CASE_A_ROWS) expect(computeLevel(kras, row.likelihood, row.severity), `No.${row.no}`).toBe(row.risk);
    // 개선 전 16점 2 · 12점 3 · 9점 4 · 8점 3 → 매우높음 2 · 약간높음 7 · 보통 3
    expect(countBy(CASE_A_ROWS, (r) => gradeFor(kras, r))).toEqual({ 매우높음: 2, 약간높음: 7, 보통: 3 });
    // 등록부(gradeOf)와 명세 구간이 같은 등급을 낸다
    expect(gradeOf("kras_5x4", { likelihood: 5, severity: 3 }).grade).toBe("높음");
    expect(gradeOf("kras_5x4", { likelihood: 2, severity: 4 }).grade).toBe(gradeFor(kras, { likelihood: 2, severity: 4 }));
    // 8점(보통)은 조건부 — 경계 표시를 비운다
    expect(withinBoundary(kras, { likelihood: 2, severity: 4 })).toBeNull();
    expect(withinBoundary(kras, { likelihood: 1, severity: 4 })).toBe(true);
    expect(withinBoundary(kras, { likelihood: 3, severity: 3 })).toBe(false);
  });

  it("안내서 28·53쪽 잠정조치 9행과 연도 없는 기한 12행, 이행 후 참여와 대표 협의 미기록", () => {
    const spec = specA();
    const records = recordsA();
    for (const r of [...records.participation, ...records.sharing]) expect("errors" in r ? r.errors : []).toEqual([]);
    const participation = records.participation.flatMap((r) => ("value" in r ? [r.value] : []));
    const sharing = records.sharing.flatMap((r) => ("value" in r ? [r.value] : []));
    const input: QualityInput = {
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "안전관리자" },
      scales: [scaleInput(spec, "s-a")],
      rows: CASE_A_ROWS.map((r) => qualityRowA(spec, r)),
      actions: [],
      participation: participation.map((p) => ({ stage: p.stage, method: p.method, walkthroughExceptionReason: p.walkthrough_exception_reason, workerRepRequested: p.worker_rep_requested, workerRepParticipated: p.worker_rep_participated })),
      sharing: sharing.map((s) => ({ timing: s.timing, resultSharingMethod: isResultSharingMethod(s), forNewOrChangedWorkers: s.for_new_or_changed_workers })),
      today: TODAY
    };
    const findings = evaluateQuality(input);
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R10": 12, "RQ-R17": 9 });
    const cycleFindings = findings.filter((f) => f.target.kind === "cycle");
    expect(cycleFindings.map((f) => f.ruleId)).toEqual(["RQ-P02", "RQ-P04", "RQ-S02", "RQ-S03"]);
    expect(cycleFindings[1].message).toContain("협의");
    expect(cycleFindings[0].message).toContain("이행 후 허용 수준 확인");
  });

  it("연도 없는 기한(「12. 15.」「'27. 1. 31.」「즉시」)은 날짜로 짐작하지 않고(RQ-R08 제외), 「기한 형식 확인 필요」(RQ-R10)로 따로 알린다", () => {
    expect(CASE_A_ROWS.map((r) => parseLooseDate(r.due))).toEqual(CASE_A_ROWS.map(() => null));
    const spec = specA();
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "안전관리자" },
      scales: [scaleInput(spec, "s-a")],
      rows: CASE_A_ROWS.map((r) => qualityRowA(spec, r)),
      actions: [],
      participation: [],
      sharing: [],
      today: "2028-01-01"
    });
    expect(findings.some((f) => f.ruleId === "RQ-R08")).toBe(false);
    const r10 = findings.filter((f) => f.ruleId === "RQ-R10");
    expect(r10.map((f) => (f.target.kind === "row" ? f.target.assessmentId : ""))).toEqual(CASE_A_ROWS.map((r) => `A-${r.no}`));
    for (const f of r10) {
      expect(f.level).toBe("warning");
      expect(f.message).toContain("기한 형식 확인 필요");
      expect(f.message).not.toMatch(/적법|위법|불법|합법/u);
    }
    expect(r10.find((f) => f.target.kind === "row" && f.target.assessmentId === "A-6")?.message).toContain("「즉시」");
    // 완료일이 있으면 알리지 않는다
    const done = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "안전관리자" },
      scales: [scaleInput(spec, "s-a")],
      rows: CASE_A_ROWS.map((r) => {
        const row = qualityRowA(spec, r);
        return { ...row, fields: { ...row.fields, completedDate: "2026-12-01" } };
      }),
      actions: [],
      participation: [],
      sharing: [],
      today: "2028-01-01"
    });
    expect(done.some((f) => f.ruleId === "RQ-R10")).toBe(false);
  });

  it("개선 전·후를 두 회차로 넣으면 compareRevisions 가 12행 모두 위험성 감소로 낸다(합계 128 → 48, -80)", () => {
    // compareRevisions 는 회차 대 회차 비교다. 한 회차 안의 개선 전·후 비교 함수는 없어 개선 후를 다음 회차로 넣었다
    const prev = CASE_A_ROWS.map((r) => v0Row(`hz-a-${r.no}`, r.hazard, { likelihood: r.likelihood, severity: r.severity, riskLevel: r.risk }));
    const next = CASE_A_ROWS.map((r) => {
      const a = parseAfter(r.after);
      return v0Row(`hz-a-${r.no}`, r.hazard, { likelihood: a.likelihood, severity: a.severity, riskLevel: a.risk });
    });
    const items = compareRevisions(prev, next);
    expect(items).toHaveLength(12);
    expect(items.every((i) => i.kind === "changed")).toBe(true);
    const riskDeltas = items.map((i) => i.numeric?.find((n) => n.field === "riskLevel")?.delta ?? 0);
    expect(riskDeltas.every((d) => d < 0)).toBe(true);
    expect(riskDeltas.reduce((s, d) => s + d, 0)).toBe(48 - 128);
  });
});

// ── 사례 B: 3단계 판단법(도급 공동평가) ───────────────────

/** 「매일/ 수급인반장」 → 확인주기·담당(lib 다중값 분리) */
function splitCycleOwner(text: string): { checkCycle: string; owner: string } {
  const split = splitCycleOwnerCell(text);
  if (!split) throw new Error(`확인주기/담당 칸 「${text}」을 나눌 수 없다`);
  return split;
}

const specB3 = () => registered({ name: "3단계(상·중 허용불가)", shape: "level", axes: [{ label: "위험성 수준", values: ["상", "중", "하"] }], acceptableGrades: [...CASE_B_ACCEPTABLE_LEVELS] }, "custom-three-level");

describe("사례 B — 위험성 수준 3단계 판단법, 도급인·수급인 공동평가 8행", () => {
  it("내장 3단계 척도가 개선 전·후 수준을 그대로 받는다", () => {
    for (const row of CASE_B_ROWS) {
      const { values, errors } = applyRiskInput(BUILTIN_SPECS.three_level_v1, { riskLevel: row.before, residualRiskLevel: row.after }, {});
      expect(errors).toEqual([]);
      expect(values).toEqual({ riskLevel: row.before, residualRiskLevel: row.after });
    }
  });

  it("요약 수치: 개선 전 상5·중3 → 개선 후 중1·하7", () => {
    const grade = (level: string) => gradeFor(BUILTIN_SPECS.three_level_v1, { level });
    expect(countBy(CASE_B_ROWS, (r) => grade(r.before))).toEqual(CASE_B_SUMMARY.before);
    expect(countBy(CASE_B_ROWS, (r) => grade(r.after))).toEqual(CASE_B_SUMMARY.after);
    // 등록부(gradeOf)는 raw.level 키로 읽는다(원장 칸 이름은 riskLevel)
    expect(gradeOf("three_level_v1", { level: "상" }).grade).toBe("상");
  });

  it("허용 경계: 내장 3단계는 경계가 없어 판단하지 않고, 「하만 허용」 자체 척도로는 개선 후 7행 허용 · No.1 만 남는다", () => {
    expect(CASE_B_ROWS.map((r) => withinBoundary(BUILTIN_SPECS.three_level_v1, { level: r.after }))).toEqual(CASE_B_ROWS.map(() => null));
    const spec = specB3();
    expect(CASE_B_ROWS.filter((r) => withinBoundary(spec, { level: r.before }) === true)).toHaveLength(0);
    expect(CASE_B_ROWS.filter((r) => withinBoundary(spec, { level: r.after }) === false).map((r) => r.no)).toEqual([1]);
  });

  it("척도 제안은 3단계를 고른다", () => {
    expect(suggestScale([{ header: "개선전", target: "scale:riskLevel", samples: CASE_B_ROWS.map((r) => r.before) }])?.id).toBe("three_level_v1");
  });

  it("품질 점검(행): 확인주기는 원장 칸이 없고 기한도 없어 8행 모두 감소대책 기한 미기재(RQ-R04)", () => {
    const rows: QualityRowInput[] = CASE_B_ROWS.map((r) => ({
      id: `B-${r.no}`,
      hazardId: null,
      anchorRow: r.no + 3,
      scaleId: "s-b",
      acceptable: (CASE_B_ACCEPTABLE_LEVELS as readonly string[]).includes(r.before) ? "acceptable" : "unacceptable",
      fields: { task: r.task, hazard: r.hazard, legalRequirement: r.legal, controlMeasure: r.measure, owner: splitCycleOwner(r.cycleOwner).owner },
      scale: { riskLevel: r.before, residualRiskLevel: r.after }
    }));
    expect(rows.every((r) => r.fields.owner)).toBe(true);
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "설비보전" },
      scales: [scaleInput(BUILTIN_SPECS.three_level_v1, "s-b")],
      rows,
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R04": 8, "RQ-R17": 8 });
  });

  it("공동평가 참여 기록: 소속(도급인·수급인) 칸이 없어 역할 글자로만 남는다", () => {
    const parsed = parseParticipation({
      stage: "hazard_identification",
      method: "site_walkthrough",
      heldAt: SYNTHETIC_DATE,
      participantCount: CASE_B_JOINT.contractorWorkers + CASE_B_JOINT.principalWorkers,
      participantRoles: `수급인 정비원 ${CASE_B_JOINT.contractorWorkers} · 도급인 설비보전 ${CASE_B_JOINT.principalWorkers}`,
      workerRepRequested: null,
      workerRepParticipated: null
    });
    expect("value" in parsed).toBe(true);
    if ("value" in parsed) {
      expect(parsed.value.participant_count).toBe(5);
      expect(Object.keys(parsed.value).some((k) => /contractor|principal|joint|도급|수급/u.test(k))).toBe(false);
    }
  });

  it("도급인·수급인 공동평가 여부(회차)와 소속별 참여 인원(참여 기록)을 남긴다(고시 제5조②~④) — 이름은 받지 않는다", () => {
    expect(parseContractAssessmentMode("joint")).toEqual({ value: "joint" });
    expect(parseContractAssessmentMode("separate")).toEqual({ value: "separate" });
    expect(parseContractAssessmentMode("")).toEqual({ value: null });
    expect("error" in parseContractAssessmentMode("공동")).toBe(true);

    const parsed = parseParticipation({
      stage: "hazard_identification",
      method: "site_walkthrough",
      heldAt: SYNTHETIC_DATE,
      participantCount: CASE_B_JOINT.contractorWorkers + CASE_B_JOINT.principalWorkers,
      participantRoles: "수급인 정비원 · 도급인 설비보전",
      principalWorkerCount: CASE_B_JOINT.principalWorkers,
      contractorWorkerCount: CASE_B_JOINT.contractorWorkers,
      workerRepRequested: null,
      workerRepParticipated: null
    });
    expect("value" in parsed).toBe(true);
    if ("value" in parsed) {
      expect(parsed.value.principal_worker_count).toBe(2);
      expect(parsed.value.contractor_worker_count).toBe(3);
    }
    // 소속별 인원 합이 참여 인원보다 많으면 거절
    const over = parseParticipation({ stage: "hazard_identification", method: "site_walkthrough", heldAt: SYNTHETIC_DATE, participantCount: 4, principalWorkerCount: 2, contractorWorkerCount: 3 });
    expect("errors" in over && over.errors.map((e) => e.field)).toEqual(["contractorWorkerCount"]);
  });

  it("확인주기(매일·작업 전 등)를 감소대책 칸(checkCycle)으로 받는다 — 「매일/ 수급인반장」 합친 칸은 나눠 넣고, 확인주기는 기한(RQ-R04)을 채우지 않는다", () => {
    expect(LEDGER_FIELDS).toContain("checkCycle");
    expect(suggestTarget("확인주기")).toBe("field:checkCycle");
    expect(suggestTarget("점검 주기")).toBe("field:checkCycle");
    expect(splitCycleOwnerCell("매일/ 수급인반장")).toEqual({ checkCycle: "매일", owner: "수급인반장" });
    expect(splitCycleOwnerCell("매일")).toBeNull();
    const rows: QualityRowInput[] = CASE_B_ROWS.map((r) => ({
      id: `B-${r.no}`,
      hazardId: null,
      anchorRow: r.no + 3,
      scaleId: "s-b",
      acceptable: (CASE_B_ACCEPTABLE_LEVELS as readonly string[]).includes(r.before) ? "acceptable" : "unacceptable",
      fields: { task: r.task, hazard: r.hazard, controlMeasure: r.measure, ...splitCycleOwner(r.cycleOwner) },
      scale: { riskLevel: r.before, residualRiskLevel: r.after }
    }));
    expect(rows.map((r) => r.fields.checkCycle)).toEqual(["매일", "작업전", "작업전", "작업전", "작업중", "작업중", "작업중", "종료시"]);
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "설비보전" },
      scales: [scaleInput(BUILTIN_SPECS.three_level_v1, "s-b")],
      rows,
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R04": 8, "RQ-R17": 8 });
  });
});

// ── 사례 C: 체크리스트 12항목 + OPS ──────────────────────

const specChecklist = () => registered({ name: "체크리스트(적합·부적합)", shape: "level", axes: [{ label: "점검 결과", values: ["적합", "부적합"] }], acceptableGrades: ["적합"] }, "custom-checklist");

function qualityRowC(item: (typeof CASE_C_ITEMS)[number], scaleId: string): QualityRowInput {
  return {
    id: `C-${item.no}`,
    hazardId: null,
    anchorRow: item.no + 2,
    scaleId,
    acceptable: item.result === "적합" ? "acceptable" : "unacceptable",
    fields: { hazard: item.item, legalRequirement: item.basis, controlMeasure: blankDash(item.action) },
    scale: { riskLevel: item.result }
  };
}

describe("사례 C — 체크리스트 12항목", () => {
  it("내장 체크리스트 척도가 「적합·부적합」 표기를 받는다 — 적합은 허용 경계 안, 부적합은 밖, 범위 밖 값(RQ-R05) 없음", () => {
    const checklist = BUILTIN_SPECS.checklist_v1;
    for (const item of CASE_C_ITEMS) {
      const { values, errors } = applyRiskInput(checklist, { riskLevel: item.result }, {});
      expect(errors).toEqual([]);
      expect(values.riskLevel).toBe(item.result);
    }
    expect(suggestScale([{ header: "결과", target: "scale:riskLevel", samples: CASE_C_ITEMS.map((i) => i.result) }])?.id).toBe("checklist_v1");
    expect(CASE_C_ITEMS.filter((i) => withinBoundary(checklist, { level: i.result }) === true)).toHaveLength(CASE_C_SUMMARY.conforming);
    expect(CASE_C_ITEMS.filter((i) => withinBoundary(checklist, { level: i.result }) === false)).toHaveLength(CASE_C_SUMMARY.total - CASE_C_SUMMARY.conforming);
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "운전원" },
      scales: [scaleInput(checklist, "s-c")],
      rows: CASE_C_ITEMS.map((i) => qualityRowC(i, "s-c")),
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R03": 7, "RQ-R04": 7, "RQ-R07": 7, "RQ-R17": 7 });
  });

  it("자체 척도(적합·부적합, 적합만 허용)로 적합률 5/12(42%)", () => {
    const spec = specChecklist();
    const within = CASE_C_ITEMS.map((i) => withinBoundary(spec, { level: i.result }));
    const conforming = within.filter((x) => x === true).length;
    expect(conforming).toBe(CASE_C_SUMMARY.conforming);
    expect(within.filter((x) => x === false)).toHaveLength(CASE_C_SUMMARY.total - CASE_C_SUMMARY.conforming);
    expect(Math.round((conforming / CASE_C_ITEMS.length) * 100)).toBe(CASE_C_SUMMARY.percent);
  });

  it("품질 점검(행, 자체 척도): 부적합 7행은 개선조치가 있으나 담당·기한·개선 후 결과가 없다", () => {
    const spec = specChecklist();
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "운전원" },
      scales: [scaleInput(spec, "s-c")],
      rows: CASE_C_ITEMS.map((i) => qualityRowC(i, "s-c")),
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R03": 7, "RQ-R04": 7, "RQ-R07": 7, "RQ-R17": 7 });
    expect(rowsOf(findings, "RQ-R03")).toEqual(CASE_C_ITEMS.filter((i) => i.result === "부적합").map((i) => `C-${i.no}`));
  });
});

describe("사례 C — 핵심요인 기술법(OPS) 한 장", () => {
  // 서식은 다섯 규칙을 위험별로 나누지 않는다 — 한 장의 규칙 전체를 두 위험 행에 같이 둔다
  const opsRows = (): QualityRowInput[] =>
    CASE_C_OPS.hazards.map((hazard, i) => ({
      id: `OPS-${i + 1}`,
      hazardId: null,
      anchorRow: null,
      scaleId: "s-ops",
      acceptable: "unknown",
      fields: { task: CASE_C_OPS.title, hazard, controlMeasure: CASE_C_OPS.rules.join(" / ") },
      scale: {}
    }));

  it("OPS 척도는 위험성 수준 칸을 거부한다(감소대책 여부로 판단)", () => {
    const { errors } = applyRiskInput(BUILTIN_SPECS.direct_v1, { riskLevel: "상" }, {});
    expect(errors).toHaveLength(1);
  });

  it("품질 점검(행): 수준 공란은 누락이 아니고, 허용 여부·담당·기한이 비었다고 낸다", () => {
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "운전원" },
      scales: [{ id: "s-ops", formula: null, axes: [], scaleKey: "direct_v1" }],
      rows: opsRows(),
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R09": 2, "RQ-R03": 2, "RQ-R04": 2 });
  });

  it("OPS 공유(매일 TBM·현장 게시)는 공유 기록 두 건으로 들어간다", () => {
    const bodies = [
      { timing: "after", method: "periodic_meeting", audience: "호이스트 운전원(매일 작업 전 TBM)" },
      { timing: "after", method: "posting", audience: "금형가공 현장" }
    ];
    for (const body of bodies) expect("value" in parseSharing({ ...body, sharedAt: SYNTHETIC_DATE })).toBe(true);
  });
});

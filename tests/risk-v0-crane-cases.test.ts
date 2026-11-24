// 천장크레인 모델 사업장 견본 3종(tests/fixtures/risk-v0/crane-cases.ts)을 실제 위험성평가 모듈에 흘린다.
//   척도 해석(scale-spec) · 행 입력(applyRiskInput) · 품질 점검(quality) · 회차 비교(compare) · 법정 기록 입력(legal-records).
// 기대값은 견본 요약 쪽의 숫자다. 모듈이 견본을 그대로 못 받는 곳은 「현재 동작」으로 고정하고 it.todo 로 남긴다.
import { describe, expect, it } from "vitest";

import { compareRevisions } from "@/lib/risk-v0/compare";
import { parseParticipation, parseSharing } from "@/lib/risk-v0/legal-records";
import { evaluateQuality, parseLooseDate, type QualityFinding, type QualityInput, type QualityRowInput, type QualityScaleInput } from "@/lib/risk-v0/quality";
import type { RiskV0Acceptable, RiskV0Row } from "@/lib/risk-v0/row";
import { gradeOf } from "@/lib/risk-v0/scale-registry";
import { applyRiskInput, BUILTIN_SPECS, computeLevel, gradeFor, suggestScale, validateCustomScale, withinBoundary, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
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

/** 「1·4·4」 → 가능성·중대성·위험성 */
function parseAfter(text: string): { likelihood: number; severity: number; risk: number } {
  const [likelihood, severity, risk] = text.split("·").map((v) => Number(v.trim()));
  return { likelihood, severity, risk };
}

const specA = () => registered(CASE_A_SCALE, "custom-5x4-conditional");
/** 조건부 등급을 명세에 직접 넣은 판(chem_4x4 와 같은 방식). 등록 검사(validateCustomScale)는 이 칸을 받지 않는다 */
const specAWithConditional = (): ScaleSpec => {
  const spec = specA();
  return { ...spec, acceptableBoundary: { ...spec.acceptableBoundary, conditionalGrades: [...CASE_A_CONDITIONAL_GRADES] } };
};

/** 사람이 정한 허용 여부 — 허용 불가 등급이면 unacceptable, 조건부(8)는 세 값 중 맞는 것이 없어 unknown */
function acceptableA(spec: ScaleSpec, row: CaseARow): RiskV0Acceptable {
  const grade = gradeFor(spec, { likelihood: row.likelihood, severity: row.severity });
  if (grade !== null && (CASE_A_UNACCEPTABLE_GRADES as readonly string[]).includes(grade)) return "unacceptable";
  if (grade !== null && (CASE_A_CONDITIONAL_GRADES as readonly string[]).includes(grade)) return "unknown";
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

  it("현재 동작 고정: 등록 검사를 거친 척도는 조건부 등급을 몰라 8점을 「경계 밖」으로 본다", () => {
    const spec = specA();
    expect(spec.acceptableBoundary).toEqual({ acceptableGrades: ["매우낮음", "낮음"] });
    expect(withinBoundary(spec, { likelihood: 2, severity: 4 })).toBe(false);
    const afterOutside = CASE_A_ROWS.filter((r) => withinBoundary(spec, parseAfter(r.after)) === false).map((r) => r.no);
    expect(afterOutside).toEqual([3]);
  });

  it.todo("자체 척도 등록(validateCustomScale)이 조건부 허용 등급(8 보통)을 받는다 — 지금은 acceptableGrades·maxAcceptableScore 만 받는다");
  it.todo("행 허용 여부(acceptable)에 「조건부 허용」 값이 있다 — 지금은 acceptable·unacceptable·unknown 셋뿐이라 8점 행은 unknown 으로 둔다");

  it("척도 제안은 내장 kras_5x4(계산·등급 없음)를 고른다 — 판단 기준 구간은 자체 척도로 따로 등록해야 한다", () => {
    const columns = [
      { header: "가능성", target: "scale:likelihood", samples: CASE_A_ROWS.map((r) => r.likelihood) },
      { header: "중대성", target: "scale:severity", samples: CASE_A_ROWS.map((r) => r.severity) },
      { header: "위험성", target: "scale:riskLevel", samples: CASE_A_ROWS.map((r) => r.risk) }
    ];
    expect(suggestScale(columns)?.id).toBe("kras_5x4");
    expect(computeLevel(BUILTIN_SPECS.kras_5x4, 4, 4)).toBeNull();
  });

  it("품질 점검: 행 결과는 조건부 3행(No.6·7·11)의 허용 여부 미정뿐, 회차는 「이행 후 확인」 참여 기록 없음 1건", () => {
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
      participation: participation.map((p) => ({ stage: p.stage, method: p.method, walkthroughExceptionReason: p.walkthrough_exception_reason, workerRepRequested: p.worker_rep_requested })),
      sharing: sharing.map((s) => ({ timing: s.timing, forNewOrChangedWorkers: s.for_new_or_changed_workers })),
      today: TODAY
    };
    const findings = evaluateQuality(input);
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R09": 3 });
    expect(rowsOf(findings, "RQ-R09")).toEqual(["A-6", "A-7", "A-11"]);
    const cycleFindings = findings.filter((f) => f.target.kind === "cycle");
    expect(cycleFindings.map((f) => f.ruleId)).toEqual(["RQ-P02"]);
    expect(cycleFindings[0].message).toContain("이행 후 허용 수준 확인");
  });

  it("현재 동작 고정: 연도 없는 기한(「12. 15.」「'27. 1. 31.」「즉시」)은 날짜로 읽지 않아 기한 경과 점검(RQ-R08)에서 빠진다", () => {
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

/** 「매일/ 수급인반장」 → 확인주기·담당 */
function splitCycleOwner(text: string): { checkCycle: string; owner: string } {
  const [checkCycle, owner] = text.split("/").map((v) => v.trim());
  return { checkCycle, owner };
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
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R04": 8 });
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

  it.todo("도급인·수급인 공동평가 여부와 소속별 참여 인원을 회차·참여 기록에 남긴다(고시 제5조②~④)");
  it.todo("확인주기(매일·주 1회·작업 전 등)를 감소대책 칸으로 받는다 — 지금은 기한(due)만 있다");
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
  it("현재 동작 고정: 내장 체크리스트 척도는 「적합·부적합」 표기를 범위 밖으로 거부한다(적정·보완·○·X 만 받는다)", () => {
    const { errors } = applyRiskInput(BUILTIN_SPECS.checklist_v1, { riskLevel: "부적합" }, {});
    expect(errors).toHaveLength(1);
    expect(suggestScale([{ header: "결과", target: "scale:riskLevel", samples: CASE_C_ITEMS.map((i) => i.result) }])).toBeNull();
    const findings = evaluateQuality({
      cycle: { conductedFrom: SYNTHETIC_DATE, personInCharge: "운전원" },
      scales: [scaleInput(BUILTIN_SPECS.checklist_v1, "s-c")],
      rows: CASE_C_ITEMS.map((i) => qualityRowC(i, "s-c")),
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(rowRuleCounts(findings)["RQ-R05"]).toBe(12);
  });

  it.todo("내장 체크리스트 척도가 「적합·부적합」 표기를 받는다(어휘 결정 필요 — 지금은 자체 척도로 등록해야 한다)");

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
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R03": 7, "RQ-R04": 7, "RQ-R07": 7 });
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

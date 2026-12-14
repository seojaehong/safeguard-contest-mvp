// 기말과제 견본 4건(tests/fixtures/risk-v0/coursework-cases.ts)을 위험성평가 모듈에 흘린다 — 크레인 견본 시험과 같은 방식.
//   척도 등록·해석(scale-spec) · 행 입력(applyRiskInput) · 품질 점검(quality) · 합친 칸 나누기(multi-value) · 도급·참여·공유(legal-records) · 머리글 제안(sheet-binding).
// 기대값은 슬라이드에 적힌 숫자와 손 계산이다. 모듈이 아직 못 하는 것은 it.todo 로 두고 이유를 바로 위 주석에 적는다.
// 「조용히 틀리는」 4건(머리 칸 개선 후 문맥 · 개선 후 위험성만 · 서식 값≠계산값 · 확인 일자로 완료)은 lib 를 고쳐 it 로 옮겼다(261125).
import { describe, expect, it } from "vitest";

import { parseContractAssessmentMode, parseParticipation, parseSharing } from "@/lib/risk-v0/legal-records";
import { mergeCheckColumns, splitCycleOwner, splitEstimate, splitHierarchyMeasures, splitOwnerDue, splitPhaseTriple, splitScoreGrade } from "@/lib/risk-v0/multi-value";
import type { ExtractXlsxRowsResult, ExtractedXlsxCell, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { evaluateQuality, parseLooseDate, type QualityFinding, type QualityRowInput, type QualityScaleInput } from "@/lib/risk-v0/quality";
import { threeLevelGrade } from "@/lib/risk-v0/scale-registry";
import { applyRiskInput, BUILTIN_SPECS, computeLevel, gradeFor, scoreAndGrade, suggestScale, validateCustomScale, withinBoundary, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import { bindingForHeaderRows, buildRowDrafts, suggestTarget, validateSheetBinding, type SheetBinding, type TargetKey } from "@/lib/risk-v0/sheet-binding";
import { planWriteback, type WritebackRow } from "@/lib/risk-v0/writeback";
import { readCheckbox } from "@/lib/risk-v0/checkbox-notation";
import {
  CW10_CHECKLIST_ROWS,
  CW10_CHECKLIST_SUMMARY,
  CW10_EXAMPLE_4X4,
  CW10_FITI_2025_ROWS,
  CW10_FITI_2025_SCALE,
  CW10_FITI_2025_SUMMARY,
  CW10_FITI_2026_SCALE,
  CW10_MISCALC,
  CW10_PROF_FORM,
  CW43_HEADERS,
  CW43_RECORDS,
  CW43_ROWS,
  CW43_SCALE,
  CW43_SUMMARY,
  CW44_ARMY_BYEOLJI2_SCALE,
  CW44_ARMY_BYEOLPYO2_MATRIX,
  CW44_ARMY_CURRENT_LEVELS,
  CW44_ARMY_ROWS,
  CW44_ARMY_SUMMARY,
  CW44_ARMY_THESIS_SCALE,
  CW44_STEEL_DISTRIBUTION,
  CW44_STEEL_HEADERS,
  CW44_STEEL_ROWS,
  CW44_STEEL_SCALE,
  CW44_STEEL_SUMMARY,
  CW61_A_HEAD,
  CW61_A_HEADERS,
  CW61_A_MATRIX_TABLE,
  CW61_A_ROWS,
  CW61_A_SCALE,
  CW61_B_CONTRACT,
  CW61_B_HEADERS,
  CW61_B_MATRIX,
  CW61_B_REAL_ROWS,
  CW61_B_ROWS
} from "./fixtures/risk-v0/coursework-cases";

// ── 공통 ─────────────────────────────────────────────

const TODAY = "2026-11-25";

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

function rowRuleCounts(findings: QualityFinding[]): Record<string, number> {
  return countBy(findings.filter((f) => f.target.kind === "row"), (f) => f.ruleId);
}

/** 서식의 빈칸 표시(-·–·—)를 빈 글자로 */
const undash = (text: string) => (/^[-–—]$/u.test(text.trim()) ? "" : text);
/** 「12\n높음」 같은 한 칸의 줄 */
const lines = (text: string) => text.split("\n").map((l) => l.trim());

// ── 합친 칸 시험용 한 장짜리 시트(1행 머리, 2행부터 자료) ──
const SHA = "a".repeat(64);
const SHEET = { name: "견본", dims: "A1:Z40" };
const colOf = (i: number) => String.fromCharCode(65 + i);

function sheetOf(headers: readonly string[], data: readonly (readonly XlsxRaw[])[]): ExtractXlsxRowsResult {
  return {
    ok: true,
    sheet: SHEET.name,
    headers: [...headers],
    warnings: [],
    rows: data.map((values, r) => {
      const cells: Record<string, ExtractedXlsxCell> = {};
      values.forEach((raw, i) => (cells[headers[i] || colOf(i)] = { cell: `${colOf(i)}${r + 2}`, raw }));
      return { rowNumber: r + 2, cells };
    })
  } as ExtractXlsxRowsResult;
}

/** 머리글 제안에 사람이 고친 칸을 덮어 확정한 바인딩 */
function confirmed(extract: ExtractXlsxRowsResult, overrides: Record<string, TargetKey> = {}): SheetBinding {
  const proposal = bindingForHeaderRows(SHEET, extract, [1]);
  const columns = proposal.columns.map((c) => (overrides[c.col] ? { ...c, target: overrides[c.col] } : c));
  const binding = { ...proposal, dataEndRow: extract.rows.length + 1, columns };
  expect(validateSheetBinding(binding)).toEqual([]);
  return binding;
}

function draftsOf(extract: ExtractXlsxRowsResult, binding: SheetBinding): WritebackRow[] {
  const rows = extract.rows.map((r) => r.rowNumber);
  return buildRowDrafts(extract, binding, { fileSha256: SHA, adoptedRows: rows }).map((d) => ({ hazardId: null, anchorRow: d.anchor.row, cells: d.cells, fields: { ...d.fields }, scale: { ...d.scale } }));
}

function writeback(binding: SheetBinding, rows: WritebackRow[]) {
  const plan = planWriteback({ binding, sheet: SHEET, rows, adoptedRows: rows.map((r) => r.anchorRow!) });
  return { ...plan, data: plan.cells.filter((c) => !c.cell.startsWith(plan.idColumn)) };
}

function quality(scale: QualityScaleInput, rows: QualityRowInput[], conductedFrom = "2026-10-12") {
  return evaluateQuality({ cycle: { conductedFrom, personInCharge: "안전관리자" }, scales: [scale], rows, actions: [], participation: [], sharing: [], today: TODAY });
}

const specs = {
  cw10Example: () => registered(CW10_EXAMPLE_4X4, "cw10-example-4x4"),
  fiti2025: () => registered(CW10_FITI_2025_SCALE, "cw10-fiti-2025"),
  fiti2026: () => registered(CW10_FITI_2026_SCALE, "cw10-fiti-2026"),
  cw43: () => registered(CW43_SCALE, "cw43-4x4"),
  steel: () => registered(CW44_STEEL_SCALE, "cw44-steel-5x4"),
  byeolpyo2: () => registered(CW44_ARMY_BYEOLPYO2_MATRIX, "cw44-army-byeolpyo2"),
  byeolji2: () => registered(CW44_ARMY_BYEOLJI2_SCALE, "cw44-army-byeolji2"),
  thesis: () => registered(CW44_ARMY_THESIS_SCALE, "cw44-army-thesis"),
  cw61A: () => registered(CW61_A_SCALE, "cw61-a-5x4"),
  cw61B: () => registered(CW61_B_MATRIX, "cw61-b-3x3")
};

// ── 같은 8점, 기준마다 다른 판정 ────────────────────────────

describe("같은 8점 — 척도(판단 기준)에 따라 등급·허용 경계가 다르다", () => {
  // [척도, (2,4) 등급, (4,2) 등급, (2,4) 경계, (4,2) 경계]. 경계 null = 조건부라 표시를 비움(사람이 판단)
  const table: [string, () => ScaleSpec, string, string, boolean | null, boolean | null][] = [
    ["내장 kras_5x4(후보 구간)", () => BUILTIN_SPECS.kras_5x4, "보통", "보통", null, null],
    ["과제44 A제철소(8 이상 고위험)", specs.steel, "고위험·조건부 작업", "고위험·조건부 작업", false, false],
    ["과제44 군 별지 제2호(9 이상 허용 불가)", specs.byeolji2, "중간", "중간", true, true],
    ["과제44 군 육군 체계(8 이상 필수)", specs.thesis, "높음", "높음", false, false],
    ["과제44 군 별표 2(색 매트릭스)", specs.byeolpyo2, "높은", "중간", false, true],
    ["과제10 FITI 2026(8 이상 필수)", specs.fiti2026, "감소대책 필수", "감소대책 필수", false, false],
    ["과제61 A사(8 = Ⅳ, 필수)", specs.cw61A, "Ⅳ", "Ⅳ", false, false],
    ["과제43 4×4(보통도 허용 불가)", specs.cw43, "보통", "보통", false, false]
  ];

  it.each(table)("%s", (_name, make, g24, g42, w24, w42) => {
    const spec = make();
    expect(computeLevel(spec, 2, 4)).toBe(spec.formula === "matrix" ? g24 : 8);
    expect(gradeFor(spec, { likelihood: 2, severity: 4 })).toBe(g24);
    expect(gradeFor(spec, { likelihood: 4, severity: 2 })).toBe(g42);
    expect(withinBoundary(spec, { likelihood: 2, severity: 4 })).toBe(w24);
    expect(withinBoundary(spec, { likelihood: 4, severity: 2 })).toBe(w42);
  });

  it("8점이 허용·조건부·불가 세 가지로 모두 갈린다 — 같은 점수를 하나의 판정으로 묶으면 안 된다", () => {
    const verdicts = new Set(table.flatMap(([, make]) => [withinBoundary(make(), { likelihood: 2, severity: 4 }), withinBoundary(make(), { likelihood: 4, severity: 2 })].map(String)));
    expect(verdicts).toEqual(new Set(["true", "false", "null"]));
  });

  it("군 가스실습 5행: 「기준별 상이」 두 행(2×4)은 별지·별표2·논문 판정이 갈리고, 반복 노출(4×2)도 논문 기준으로는 갈린다", () => {
    const criteria = [specs.byeolji2(), specs.byeolpyo2(), specs.thesis()];
    const verdict = (l: number, s: number) => criteria.map((c) => withinBoundary(c, { likelihood: l, severity: s }));
    const differing = CW44_ARMY_ROWS.filter((r) => new Set(verdict(r.likelihood, r.severity).filter((v) => v !== null).map(String)).size > 1).map((r) => r.accidentType);
    expect(differing).toEqual(["중독", "반복 노출", "조치 지연"]);
    // 슬라이드는 2×4 두 행만 「상이」로 적고 4×2 는 「중간 위험 허용 가능」(별지·별표2 판정)으로 적었다 — 논문 기준(8 이상 필수)과 어긋남(분석 메모 특이점)
    expect(CW44_ARMY_ROWS.filter((r) => r.decisionBefore === "상이").map((r) => r.accidentType)).toEqual(["중독", "조치 지연"]);
  });

  it("군 가스실습 5행의 대책 필수 건수: 별지 2 · 논문 5 · 별표2 3(질병 악화 3×3 은 슬라이드 열이 없어 판정 불가). 개선 후는 모두 0", () => {
    const unacceptable = (spec: ScaleSpec, l: number, s: number) => withinBoundary(spec, { likelihood: l, severity: s }) === false;
    const count = (spec: ScaleSpec, after = false) => CW44_ARMY_ROWS.filter((r) => (after ? unacceptable(spec, r.residualLikelihood, r.residualSeverity) : unacceptable(spec, r.likelihood, r.severity))).length;
    expect(count(specs.byeolji2())).toBe(CW44_ARMY_SUMMARY.mandatoryBefore.byeolji2); // 9건 중 2건이 모두 이 5행 안에 있다
    expect(count(specs.thesis())).toBe(5);
    expect(count(specs.byeolpyo2())).toBe(3);
    expect(gradeFor(specs.byeolpyo2(), { likelihood: 3, severity: 3 })).toBeNull();
    for (const spec of [specs.byeolji2(), specs.thesis(), specs.byeolpyo2()]) expect(count(spec, true)).toBe(0);
    expect(Math.max(...CW44_ARMY_ROWS.map((r) => r.residualLikelihood * r.residualSeverity))).toBe(CW44_ARMY_SUMMARY.residualMax);
  });

  it("개선 후 「1 × 4 = 4 낮은 ~ 중간」은 별지(낮은)와 별표2(중간)의 차이다", () => {
    expect(gradeFor(specs.byeolji2(), { likelihood: 1, severity: 4 })).toBe("낮은");
    expect(gradeFor(specs.byeolpyo2(), { likelihood: 1, severity: 4 })).toBe("중간");
    expect(CW44_ARMY_ROWS.filter((r) => r.estimateAfter.includes("낮은 ~ 중간")).every((r) => r.residualLikelihood === 1 && r.residualSeverity === 4)).toBe(true);
  });

  it("군 별표 2 는 행렬표로만 담긴다(같은 8점, 칸마다 다른 등급). 슬라이드에 없는 중대성 1·3 열을 비운 채로는 등록이 거절된다", () => {
    const partial = { ...CW44_ARMY_BYEOLPYO2_MATRIX, axes: [CW44_ARMY_BYEOLPYO2_MATRIX.axes[0], { label: "중대성", values: [1, 2, 3, 4] }] };
    expect(validateCustomScale(partial).errors.some((e) => e.includes("행렬표 칸"))).toBe(true);
  });

  it("같은 점수, 다른 등급(3×3): 내장 kosha_3x3 은 4점 보통·6점 높음, 과제61 B사는 4점 상(C)·6점 상(B), FITI 2025 는 6점 보통", () => {
    const kosha = BUILTIN_SPECS.kosha_3x3_v1;
    expect(gradeFor(kosha, { likelihood: 2, severity: 2 })).toBe("보통");
    expect(gradeFor(specs.cw61B(), { likelihood: 2, severity: 2 })).toBe("상(C)");
    expect(gradeFor(kosha, { likelihood: 2, severity: 3 })).toBe("높음");
    expect(gradeFor(specs.cw61B(), { likelihood: 2, severity: 3 })).toBe("상(B)");
    expect(gradeFor(specs.fiti2025(), { likelihood: 2, severity: 3 })).toBe("보통");
    expect(gradeFor(kosha, { likelihood: 1, severity: 3 })).toBe("보통");
    expect(gradeFor(specs.cw61B(), { likelihood: 1, severity: 3 })).toBe("중(D)");
  });

  // 「16 이상 작업 불허」(A제철소)·「15점 이상 활동 중지」(육군 체계)처럼 허용 불가 안에서 「작업 중지」를 따로 가르는 판정 칸이 없다.
  // 등급 글자로는 담기지만(위 시험), 허용 경계는 참/거짓/비움 셋뿐이라 「대책 달고 작업 계속」과 「작업 중지」를 구분해 표시·점검하지 못한다.
  it.todo("허용 불가 안의 조치 단계(대책 후 작업 계속 / 작업 중지·불허)를 척도에 등록하고 품질 점검에 쓴다");
  // A제철소 8~15 「고위험·조건부 작업」은 슬라이드 14 기준 허용 불가다. conditionalGrades(조건부 허용)로 넣으면 경계가 비워져(null) 허용 불가가 아니게 보인다.
  it.todo("「허용 불가 + 조건부 작업」을 「조건부 허용」과 다른 값으로 둔다(A제철소 8~15)");
});

// ── 과제 44 — A제철소 주름관 교체 ─────────────────────────

describe("과제44 A제철소 — 빈도·강도 5×4, 47건 모두 8점 미만", () => {
  it("「1 · 4 · 4」(가운뎃점 U+00B7) 세 칸 표기를 나누고, 서식 위험성이 곱과 같고, 개선 후 = 현재다", () => {
    const spec = specs.steel();
    for (const row of CW44_STEEL_ROWS) {
      const before = splitPhaseTriple(row.before);
      const after = splitPhaseTriple(row.after);
      expect(before, row.hazard).not.toBeNull();
      expect(computeLevel(spec, before!.likelihood, before!.severity)).toBe(before!.riskLevel);
      expect(after).toEqual(before);
      expect(gradeFor(spec, before!)).toBe("허용 가능");
      expect(withinBoundary(spec, before!)).toBe(true);
    }
  });

  it("47건 분포: 4점 31(2×2 13 · 1×4 18) · 3점 1 · 2점 15, 고위험 0, 중대성 4 는 18건 모두 가능성 1", () => {
    const spec = specs.steel();
    const total = CW44_STEEL_DISTRIBUTION.reduce((s, d) => s + d.count, 0);
    expect(total).toBe(CW44_STEEL_SUMMARY.total);
    const byScore: Record<string, number> = {};
    for (const d of CW44_STEEL_DISTRIBUTION) {
      const score = String(computeLevel(spec, d.likelihood, d.severity));
      byScore[score] = (byScore[score] ?? 0) + d.count;
    }
    expect(byScore).toEqual(CW44_STEEL_SUMMARY.byScore);
    expect(CW44_STEEL_DISTRIBUTION.filter((d) => withinBoundary(spec, d) === false)).toHaveLength(CW44_STEEL_SUMMARY.highRisk);
    expect(CW44_STEEL_DISTRIBUTION.filter((d) => d.severity === 4).map((d) => [d.likelihood, d.count])).toEqual([[1, CW44_STEEL_SUMMARY.severity4]]);
    expect(Object.values(CW44_STEEL_SUMMARY.byCategory).reduce<number>((s, n) => s + n, 0)).toBe(CW44_STEEL_SUMMARY.total);
  });

  it("품질 점검(행): 허용 가능·대책 없음(—) 5행은 걸리는 규칙이 없다", () => {
    const spec = specs.steel();
    const rows: QualityRowInput[] = CW44_STEEL_ROWS.map((r, i) => {
      const b = splitPhaseTriple(r.before)!;
      const a = splitPhaseTriple(r.after)!;
      return {
        id: `S-${i + 1}`,
        hazardId: null,
        anchorRow: i + 6,
        scaleId: "s",
        acceptable: "acceptable",
        fields: { task: r.stage, hazardCategory: r.category, hazard: r.hazard, currentControls: r.current, controlMeasure: undash(r.measure), owner: undash(r.dueOwner) },
        scale: { likelihood: b.likelihood, severity: b.severity, riskLevel: b.riskLevel, residualLikelihood: a.likelihood, residualSeverity: a.severity, residualRiskLevel: a.riskLevel }
      };
    });
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), rows))).toEqual({});
  });

  it("머리글 제안: 위험분류·감소대책·개선 후는 묶이고, 「현재 위험성 가능·중대·위험」 세 칸 합친 열은 묶이지 않는다", () => {
    const got = Object.fromEntries(CW44_STEEL_HEADERS.map((h) => [h, suggestTarget(h)]));
    expect(got["위험분류"]).toBe("field:hazardCategory");
    expect(got["현재 안전조치"]).toBe("field:currentControls");
    expect(got["감소대책 (8점 이상)"]).toBe("field:controlMeasure");
    expect(got["개선 후 위험성 가능·중대·위험"]).toBe("scale:residualRiskLevel");
    // 세 값 합친 머리글은 위험성 칸 하나로 묶고 값을 나눈다(아래 시험)
    expect(got["현재 위험성 가능·중대·위험"]).toBe("scale:riskLevel");
  });

  it("세 값 합친 열(가능·중대·위험)을 바인딩에서 세 척도 칸으로 나눠 묶는다 — 원값은 그대로, 그대로 내려받으면 쓰지 않는다", () => {
    const extract = sheetOf(
      CW44_STEEL_HEADERS,
      CW44_STEEL_ROWS.map((r) => [r.stage, r.category, r.hazard, r.current, r.before, r.measure, r.after, r.dueOwner])
    );
    const binding = confirmed(extract, { C: "field:hazard" });
    expect(binding.columns.find((c) => c.col === "E")?.target).toBe("scale:riskLevel");
    expect(binding.columns.find((c) => c.col === "G")?.target).toBe("scale:residualRiskLevel");
    const rows = draftsOf(extract, binding);
    expect(rows[0].scale).toEqual({ likelihood: 1, severity: 4, riskLevel: "1 · 4 · 4", residualLikelihood: 1, residualSeverity: 4, residualRiskLevel: "1 · 4 · 4" });
    expect(rows[0].cells.E.raw).toBe("1 · 4 · 4");
    // 나눈 값으로 품질 점검(RQ-R12 포함)이 돈다 — 47건 견본 5행은 걸리는 규칙이 없다
    const spec = specs.steel();
    const q = rows.map((r, i): QualityRowInput => ({ id: `S-${i}`, hazardId: null, anchorRow: r.anchorRow, scaleId: "s", acceptable: "acceptable", fields: { hazard: r.fields.hazard }, scale: r.scale }));
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), q))).toEqual({});
    // 아무것도 안 바꾸면 합친 칸을 쓰지 않는다
    expect(writeback(binding, rows)).toMatchObject({ data: [], conflicts: [] });
    // 가능성을 바꾸면(서버가 위험성을 다시 계산) 같은 표기로 다시 합친다
    rows[1].scale = { ...rows[1].scale, likelihood: 4, riskLevel: 8 };
    expect(writeback(binding, rows).data).toEqual([{ sheet: SHEET.name, cell: "E3", value: "4 · 2 · 8" }]);
  });
});

// ── 과제 44 — 군 화생방 가스실습 ──────────────────────────

describe("과제44 군 가스실습 — 공개 자료 기반 예시 5행", () => {
  it("「5 × 2 = 10」 추정 칸의 곱이 가능성×중대성과 같다(행렬표 별표2 는 점수가 아니라 글자를 낸다)", () => {
    for (const row of CW44_ARMY_ROWS) {
      const written = Number(/=\s*(\d+)/u.exec(row.estimateBefore)?.[1]);
      expect(computeLevel(specs.thesis(), row.likelihood, row.severity)).toBe(written);
      expect(computeLevel(specs.byeolji2(), row.likelihood, row.severity)).toBe(written);
    }
  });

  it("현행 3단계(낮음·보통·높음)는 자체 수준 척도로는 등록되지만 내장 3단계는 이 표기를 받지 않는다", () => {
    const level = registered({ name: "육군 현행 3단계", shape: "level", axes: [{ label: "위험성", values: [...CW44_ARMY_CURRENT_LEVELS] }] }, "cw44-army-current");
    expect(applyRiskInput(level, { riskLevel: "높음" }, {}).errors).toEqual([]);
    expect(CW44_ARMY_CURRENT_LEVELS.map((v) => threeLevelGrade(v))).toEqual([null, null, null]);
    expect(applyRiskInput(BUILTIN_SPECS.three_level_v1, { riskLevel: "높음" }, {}).errors).toHaveLength(1);
    expect(suggestScale([{ header: "위험성", target: "scale:riskLevel", samples: [...CW44_ARMY_CURRENT_LEVELS] }])).toBeNull();
  });
  // 내장 3단계 별칭은 상·중·하 / 저·중·고 / 빨강·노랑·초록뿐 — 「낮음·보통·높음」(군 현행·과제10 FITI·과제43 등급 글자) 표기를 같은 3단계로 읽지 못한다.
  it.todo("내장 3단계 척도가 「낮음·보통·높음」 표기를 받는다(별칭)");

  it("머리글 제안: 「누가」·「위험성 추정 (최초)」·「결정 (최초)」 같은 군 서식 머리글은 묶이지 않는다", () => {
    expect(suggestTarget("감소대책 방안")).toBe("field:controlMeasure");
    expect(suggestTarget("사고유형")).toBe("field:accidentType");
    for (const h of ["위험성 추정 (최초)", "결정 (최초)", "어떻게 (세부내용)", "누가", "위험성 추정 (나중)", "결정 (나중)"]) expect(suggestTarget(h), h).toBe("unbound");
  });
  // 「위험성 추정」(=위험성)·「결정」(=허용 여부 판정)·「누가」(=담당)·「(나중)」(=개선 후)을 원장 칸으로 제안하는 머리글 사전이 없다.
  // 또 허용 여부(결정 칸 「허용 불가능/허용 가능」)를 파일에서 읽어 acceptable 로 옮기는 바인딩 대상이 없다(사람이 정한다는 원칙과 별개로 원문 판정을 보존할 칸).
  it.todo("군 서식 머리글(위험성 추정·결정·누가·나중)과 원문 허용 판정 칸을 바인딩한다");
  it("「L × S = R 등급」 한 칸을 가능성·중대성·위험성·등급으로 나눈다", () => {
    for (const row of CW44_ARMY_ROWS) {
      const before = splitEstimate(row.estimateBefore)!;
      expect(before).toEqual({ likelihood: row.likelihood, severity: row.severity, riskLevel: row.likelihood * row.severity, grade: lines(row.estimateBefore)[1] });
      expect(splitEstimate(row.estimateAfter)).toMatchObject({ likelihood: row.residualLikelihood, severity: row.residualSeverity });
    }
    expect(splitEstimate("2 × 4 = 8\n기준별 상이")?.grade).toBe("기준별 상이");
    expect(splitEstimate("1 × 4 = 4\n낮은 ~ 중간")?.grade).toBe("낮은 ~ 중간");
    // 띄어쓰기 없음·한 줄 등급·Windows 줄바꿈
    expect(splitEstimate("1×3=3")).toEqual({ likelihood: 1, severity: 3, riskLevel: 3, grade: null });
    expect(splitEstimate("2×4=8 높음")).toEqual({ likelihood: 2, severity: 4, riskLevel: 8, grade: "높음" });
    expect(splitEstimate("5 x 2 = 10\r\n높은 위험")).toEqual({ likelihood: 5, severity: 2, riskLevel: 10, grade: "높은 위험" });
    // 나누지 않는 것: 세 줄 칸·식이 아닌 글·숫자 하나
    for (const t of ["1 × 4 = 4\n낮은\n잠정", "높음", "12", "1 · 4 · 4", "", null]) expect(splitEstimate(t), String(t)).toBeNull();
    // 적힌 식이 가능성·중대성과 다르면(「1×2=5」) RQ-R12
    const findings = quality(scaleInput(specs.thesis(), "s"), [{ id: "E-1", hazardId: null, anchorRow: 4, scaleId: "s", acceptable: "acceptable", fields: { hazard: "식 오기" }, scale: { likelihood: 1, severity: 2, riskLevel: "1 × 2 = 5\n낮음" } }]);
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R12": 1 });
  });
});

// ── 과제 61 — A사(플랜트 설비 정비, 합동평가) ────────────────

describe("과제61 A사 — 5×4 로마 숫자 등급(Ⅰ~Ⅵ), 도급인 합동평가", () => {
  it("절차서 표의 20칸(점수·등급)이 등록한 구간과 모두 같고, 구간 경계는 내장 kras_5x4 후보 구간과 같다", () => {
    const spec = specs.cw61A();
    const toKras: Record<string, string> = { Ⅵ: "매우낮음", Ⅴ: "낮음", Ⅳ: "보통", Ⅲ: "약간높음", Ⅱ: "높음", Ⅰ: "매우높음" };
    for (const row of CW61_A_MATRIX_TABLE) {
      row.cells.forEach((cell, i) => {
        const [score, roman] = cell.split(" ");
        const raw = { likelihood: row.likelihood, severity: i + 1 };
        expect(computeLevel(spec, raw.likelihood, raw.severity), cell).toBe(Number(score));
        expect(gradeFor(spec, raw), cell).toBe(roman);
        expect(gradeFor(BUILTIN_SPECS.kras_5x4, raw), cell).toBe(toKras[roman]);
      });
    }
  });

  it("평가표 5행: 위험성 칸 「9\\n(Ⅲ)」의 점수·등급이 계산과 같고, 8 이상(Ⅳ~Ⅰ)은 모터 분리 1행뿐", () => {
    const spec = specs.cw61A();
    for (const row of CW61_A_ROWS) {
      const [score, roman] = lines(row.riskCell);
      expect(computeLevel(spec, row.likelihood, row.severity), row.task).toBe(Number(score));
      expect(`(${gradeFor(spec, row)})`).toBe(roman);
    }
    expect(CW61_A_ROWS.filter((r) => withinBoundary(spec, r) === false).map((r) => r.task)).toEqual(["모터 분리 · 이동"]);
    // 배관·필터 분해(6, Ⅴ)는 허용 가능인데도 추가 개선을 했다(허용 가능 + 감소대책 — 품질 점검이 막지 않는다)
    expect(withinBoundary(spec, CW61_A_ROWS[2])).toBe(true);
  });

  it("안내서 55쪽 수립한 기준 안으로 줄어든 행과 자발적 조치는 별도 확인일 불필요, 소음 행은 위험성 공란·기한 형식 확인", () => {
    const spec = specs.cw61A();
    const rows: QualityRowInput[] = CW61_A_ROWS.map((r, i) => ({
      id: `A61-${i + 1}`,
      hazardId: null,
      anchorRow: i + 5,
      scaleId: "s",
      acceptable: withinBoundary(spec, r) === false ? "unacceptable" : "acceptable",
      fields: { task: r.task, hazardCategory: r.category, hazard: r.hazard, currentControls: r.current, controlMeasure: undash(r.measure), due: undash(r.due), owner: undash(r.owner), completedDate: undash(r.completed) },
      scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.riskCell, residualLikelihood: undash(r.residualLikelihood), residualSeverity: undash(r.residualSeverity), residualRiskLevel: undash(r.residualCell) }
    }));
    const findings = quality({ ...scaleInput(spec, "s"), spec }, rows, "2026-10-27");
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R07": 1, "RQ-R10": 1 });
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), rows))["RQ-R18"]).toBe(1);
    expect(findings.flatMap(f => f.target.kind === "row" ? [[f.ruleId, f.target.assessmentId]] : [])).toEqual([
      ["RQ-R07", "A61-5"], ["RQ-R10", "A61-5"]
    ]);
    // 「11.06.」은 연도가 없어 날짜로 읽지 않는다(평가기간 2026. 10. 27.~11. 05. 으로 연도가 뻔해도 짐작하지 않는다)
    expect(parseLooseDate("11.06.")).toBeNull();
  });

  it("합동평가는 도급 평가 방식 joint 로 남고, 「9\\n(Ⅲ)」 점수·등급 한 칸은 세 값 나누기로는 나뉘지 않는다", () => {
    expect(parseContractAssessmentMode(CW61_A_HEAD.mode)).toEqual({ value: "joint" });
    expect(splitPhaseTriple(CW61_A_ROWS[1].riskCell)).toBeNull();
  });

  it("점수+등급 한 칸(「9 (Ⅲ)」·「12\\n높음」·「6 상(B)」)을 위험성 점수와 등급 글자로 나눈다", () => {
    const spec = specs.cw61A();
    for (const row of CW61_A_ROWS) expect(splitScoreGrade(row.riskCell)).toEqual({ score: row.likelihood * row.severity, grade: gradeFor(spec, row) });
    for (const row of CW43_ROWS) expect(splitScoreGrade(row.riskCell)).toEqual({ score: Number(lines(row.riskCell)[0]), grade: lines(row.riskCell)[1] });
    expect(CW61_B_REAL_ROWS.map((r) => splitScoreGrade(r.grade))).toEqual([{ score: 6, grade: "상(B)" }, { score: 4, grade: "상(C)" }, { score: 2, grade: "중(E)" }]);
    expect(splitScoreGrade("12 / 높음")).toEqual({ score: 12, grade: "높음" });
    expect(splitScoreGrade("9 (Ⅲ)")).toEqual({ score: 9, grade: "Ⅲ" });
    expect(splitScoreGrade("12\r\n높음")).toEqual({ score: 12, grade: "높음" });
    // 나누지 않는 것: 세 줄 칸(잠정 위험성 — 남은 todo)·날짜·숫자 하나·글자 하나·식
    for (const t of ["1\n낮음\n잠정 8", "11. 30.", "2026.7.10", "12", "높음", "2 × 4 = 8", "", null]) expect(splitScoreGrade(t), String(t)).toBeNull();
    // 나눈 점수로 RQ-R12 가 돈다(적힌 9 = 3×3 → 조용, 적힌 8 → 확인 필요)
    const findingsOf = (riskLevel: string) => quality(scaleInput(spec, "s"), [{ id: "A-1", hazardId: null, anchorRow: 6, scaleId: "s", acceptable: "unacceptable", fields: { hazard: "점수 등급 칸", controlMeasure: "대책", owner: "담당", due: "2026-12-31" }, scale: { likelihood: 3, severity: 3, riskLevel, residualLikelihood: 1, residualSeverity: 3, residualRiskLevel: "3\n(Ⅵ)" } }]);
    expect(rowRuleCounts(findingsOf("9\n(Ⅲ)"))).toEqual({ "RQ-R17": 1 });
    expect(rowRuleCounts(findingsOf("8\n(Ⅳ)"))).toEqual({ "RQ-R12": 1, "RQ-R17": 1 });
  });

  it("점수+등급 칸은 그대로 내려받으면 쓰지 않고, 점수만 바뀌면 등급을 다시 적어야 하므로 충돌로 돌린다", () => {
    const extract = sheetOf(["세부작업", "유해·위험요인", "가능성 (빈도)", "중대성 (강도)", "위험성 (등급)"], CW61_A_ROWS.map((r) => [r.task, r.hazard, r.likelihood, r.severity, r.riskCell]));
    const binding = confirmed(extract);
    const rows = draftsOf(extract, binding);
    expect(rows[1].scale.riskLevel).toBe("9\n(Ⅲ)");
    expect(writeback(binding, rows)).toMatchObject({ data: [], conflicts: [] });
    // 서버 계산값(숫자)이 원래 점수와 같으면 쓰지 않는다
    rows[1].scale = { ...rows[1].scale, riskLevel: 9 };
    expect(writeback(binding, rows)).toMatchObject({ data: [], conflicts: [] });
    rows[1].scale = { ...rows[1].scale, likelihood: 2, riskLevel: 6 };
    const plan = writeback(binding, rows);
    expect(plan.data).toEqual([{ sheet: SHEET.name, cell: "C3", value: 2 }]);
    expect(plan.conflicts).toEqual([{ row: 3, col: "E", reason: "점수와 등급을 한 칸에 적은 칸이라 등급을 다시 적어야 해 쓰지 않음 — 확인 필요" }]);
  });

  it("머리글 제안(3단 머리): 개선 전 칸은 맞게 묶인다", () => {
    const got = Object.fromEntries(CW61_A_HEADERS.map((h) => [h, suggestTarget(h)]));
    expect(got["세부작업"]).toBe("field:task");
    expect(got["현재의 안전보건조치"]).toBe("field:currentControls");
    expect(got["위험성 결정 / 가능성 (빈도)"]).toBe("scale:likelihood");
    expect(got["위험성 결정 / 위험성 (등급)"]).toBe("scale:riskLevel");
    expect(got["개선 예정일"]).toBe("field:due");
    expect(got["완료일"]).toBe("field:completedDate");
  });
  // 머리 경로의 마지막 칸만 보면 「재평가 / 개선 후 위험성 / 가능성 (빈도)」가 개선 전 가능성으로 묶였다 — 위 칸의 「개선 후」 문맥을 반영한다.
  it("머리 경로 위 칸이 「개선 후」면 아래 칸 가능성·중대성·위험성을 residual* 로 묶는다(A사 재평가 3열)", () => {
    const got = Object.fromEntries(CW61_A_HEADERS.map((h) => [h, suggestTarget(h)]));
    expect(got["재평가 / 개선 후 위험성 / 가능성 (빈도)"]).toBe("scale:residualLikelihood");
    expect(got["재평가 / 개선 후 위험성 / 중대성 (강도)"]).toBe("scale:residualSeverity");
    expect(got["재평가 / 개선 후 위험성 / 위험성 (등급)"]).toBe("scale:residualRiskLevel");
    // 개선 전 칸은 그대로, 위 칸이 「재평가」·「잔여」여도 같다. 단독 「재평가」는 아직 묶지 않는다(남은 todo)
    expect(got["위험성 결정 / 위험성 (등급)"]).toBe("scale:riskLevel");
    expect(suggestTarget("재평가 / 가능성")).toBe("scale:residualLikelihood");
    expect(suggestTarget("잔여 위험 / 위험성")).toBe("scale:residualRiskLevel");
    expect(suggestTarget("재평가")).toBe("unbound");
  });
});

// ── 과제 61 — B사(건설 미장·타일, 도급인 C사 검토·승인) ─────────

describe("과제61 B사 — 3×3 행렬표(상·중·하 + A~F), 수급인 각각 실시", () => {
  it("행렬표 척도로 등록되고 평가표 8행의 등급 글자가 칸과 같다. 상은 경계 밖, 중은 조건부(비움), 재평가 하는 경계 안", () => {
    const spec = specs.cw61B();
    expect(spec.gradeLabels).toEqual(["하(F)", "중(E)", "중(D)", "중(E)", "상(C)", "상(B)", "중(D)", "상(B)", "상(A)"].filter((g, i, a) => a.indexOf(g) === i));
    for (const row of CW61_B_ROWS) expect(gradeFor(spec, row), row.hazard).toBe(row.grade);
    expect(countBy(CW61_B_ROWS, (r) => String(withinBoundary(spec, r)))).toEqual({ false: 4, null: 4 });
    expect(countBy(CW61_B_ROWS, (r) => r.regrade)).toEqual({ "하(F)": 4, "중(D)": 3, "중(E)": 1 });
    expect(CW61_B_ROWS.map((r) => withinBoundary(spec, { level: r.regrade }))).not.toContain(false);
  });

  it("실제 기록 3행(슬라이드 19)도 같은 칸 글자가 나온다 — 단 「타일 절단」 재평가가 실제 중(D)·가상 예시 중(E)로 다르다", () => {
    const spec = specs.cw61B();
    for (const row of CW61_B_REAL_ROWS) expect(row.grade.endsWith(gradeFor(spec, row)!)).toBe(true);
    const fictional = CW61_B_ROWS.find((r) => r.step === "타일 절단")!;
    expect(CW61_B_REAL_ROWS[1].regrade).toBe("중(D)");
    expect(fictional.regrade).toBe("중(E)");
  });

  it("행렬표 척도는 위험성 칸에 글자(「상(B)」)를 내고 점수(6)는 내지 않는다", () => {
    expect(computeLevel(specs.cw61B(), 2, 3)).toBe("상(B)");
  });
  // 실제 B사 기록은 「6 상(B)」처럼 점수와 등급을 같이 적는다. 위험성 칸(computeLevel)은 표의 글자 그대로 두고, 점수는 따로 낸다.
  it("행렬표 척도가 점수(곱)와 등급 글자를 함께 낸다(B사 「6 상(B)」) — 위험성 칸 계산값은 글자 그대로", () => {
    const spec = specs.cw61B();
    for (const row of CW61_B_REAL_ROWS) {
      const split = splitScoreGrade(row.grade)!;
      expect(scoreAndGrade(spec, row.likelihood, row.severity)).toEqual(split);
    }
    expect(scoreAndGrade(specs.cw61A(), 3, 3)).toEqual({ score: 9, grade: "Ⅲ" });
    expect(scoreAndGrade(spec, 4, 3)).toEqual({ score: null, grade: null });
    expect(computeLevel(spec, 2, 3)).toBe("상(B)");
    // 행렬표에서도 적힌 점수를 보존해 견준다 — 「6 상(B)」(2×3) 조용, 「4 상(B)」 확인 필요
    const findingsOf = (riskLevel: string) => quality(scaleInput(spec, "s"), [{ id: "B-1", hazardId: null, anchorRow: 8, scaleId: "s", acceptable: "acceptable", fields: { hazard: "행렬표 점수" }, scale: { likelihood: 2, severity: 3, riskLevel } }]);
    expect(rowRuleCounts(findingsOf("6 상(B)"))).toEqual({});
    expect(rowRuleCounts(findingsOf("4 상(B)"))).toEqual({ "RQ-R12": 1 });
    // 글자만 적은 행렬표 칸은 점수가 없어 견주지 않는다
    expect(rowRuleCounts(findingsOf("상(B)"))).toEqual({});
  });

  // 계산 척도(곱·합·행렬표)는 개선 후 가능성·중대성이 와야 위험성을 계산한다. 개선 후 등급(B사 재평가)·점수(과제43 「4\n낮음」)만 적는 서식은
  // 그 값이 조용히 버려졌다. 축이 비었으면 적힌 값을 그대로 두고, 계산하지 못한 사실을 품질 점검(RQ-R11)이 알린다.
  it("계산 척도에서 개선 후 위험성(등급·점수)만 적힌 행을 받는다(B사 재평가·과제43 개선 후)", () => {
    const b = applyRiskInput(specs.cw61B(), { residualRiskLevel: "중(D)" }, {});
    expect(b.errors).toEqual([]);
    expect(b.values.residualRiskLevel).toBe("중(D)");
    const c43 = applyRiskInput(specs.cw43(), { residualRiskLevel: "4\n낮음" }, {});
    expect(c43.errors).toEqual([]);
    expect(c43.values.residualRiskLevel).toBe("4\n낮음");
    // 개선 후 축이 있으면 지금처럼 서버가 계산한다
    expect(applyRiskInput(specs.cw43(), { residualLikelihood: 1, residualSeverity: 4 }, {}).values.residualRiskLevel).toBe(4);

    const spec = specs.cw61B();
    const findings = quality(scaleInput(spec, "s"), [
      { id: "B-1", hazardId: null, anchorRow: 8, scaleId: "s", acceptable: "unacceptable", fields: { hazard: "개선 후 등급만", controlMeasure: "대책", owner: "담당", due: "2026-12-31" }, scale: { likelihood: 2, severity: 3, riskLevel: "상(B)", residualRiskLevel: "중(D)" } }
    ]);
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R11": 1, "RQ-R17": 1 });
    const f = findings.find((x) => x.ruleId === "RQ-R11")!;
    expect(f.message.endsWith("확인 필요")).toBe(true);
    expect(f.message).not.toMatch(/적법|위법|불법|합법/u);
  });

  it("품질 점검(행): 담당·기한 열이 없는 서식이라 8행 모두 RQ-R03·RQ-R04", () => {
    const spec = specs.cw61B();
    const rows: QualityRowInput[] = CW61_B_ROWS.map((r, i) => ({
      id: `B61-${i + 1}`,
      hazardId: null,
      anchorRow: i + 8,
      scaleId: "s",
      acceptable: r.grade.startsWith("상") ? "unacceptable" : "conditional",
      fields: { task: r.step, hazardCategory: r.fourM, identificationMethod: r.derivedFrom, hazard: r.hazard, accidentType: r.accidentType, controlMeasure: r.measure },
      scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.grade, residualRiskLevel: r.regrade }
    }));
    // 재평가는 등급만 적어(개선 후 가능성·중대성 없음) 행렬표로 계산하지 못한다 — RQ-R11 8행
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), rows))).toEqual({ "RQ-R03": 8, "RQ-R04": 8, "RQ-R11": 8, "RQ-R17": 4 });
  });

  it("도급: 수급인 각각 실시(separate)로 남는다", () => {
    expect(parseContractAssessmentMode(CW61_B_CONTRACT.mode)).toEqual({ value: "separate" });
  });
  // 발주자 → 도급인(C사, 검토·반려·승인) → 수급인(B사) 3단 관계와, 도급인의 검토·반려·승인 이력(최초·매월·매주·매일 TBM 통보)을 남길 칸이 없다.
  // parseContractAssessmentMode 는 joint/separate 두 값뿐이다.
  it.todo("도급인 검토·반려·승인 이력과 발주자 단계를 회차 기록에 남긴다(고시 제5조③)");

  it("머리글 제안: 4M·등급·안전대책·재해유형은 묶이고 작업절차·도출·재평가는 묶이지 않는다", () => {
    const got = Object.fromEntries(CW61_B_HEADERS.map((h) => [h, suggestTarget(h)]));
    expect(got["4M"]).toBe("field:hazardCategory");
    expect(got["등급"]).toBe("scale:riskLevel");
    expect(got["안전대책"]).toBe("field:controlMeasure");
    expect(got["재해유형"]).toBe("field:accidentType");
    expect(got["위험요인"]).toBe("field:hazard");
    expect([got["작업절차"], got["도출"], got["재평가"]]).toEqual(["unbound", "unbound", "unbound"]);
  });
  // 「작업절차」(=작업)·「도출」(=파악 방법 identificationMethod: 공단 자료·사고사례·작업자 의견)·「재평가」(=개선 후 위험성)·건설 「공종」을 제안하지 못한다.
  it.todo("머리글 「작업절차·도출·재평가·공종」을 task·identificationMethod·residualRiskLevel·process 로 제안한다");
});

// ── 과제 43 — 가상 제조사업장 4×4 ──────────────────────────

describe("과제43 — 빈도·강도 4×4, 14행, 보통도 허용 불가", () => {
  it("행마다 「점수\\n등급」 칸이 계산·구간과 같다", () => {
    const spec = specs.cw43();
    for (const row of CW43_ROWS) {
      const [score, grade] = lines(row.riskCell);
      expect(computeLevel(spec, row.likelihood, row.severity), row.no).toBe(Number(score));
      expect(gradeFor(spec, row), row.no).toBe(grade);
    }
  });

  it("요약: 높음 6 · 보통 7 · 낮음 1, 합계 119 → 44(63% 감소), 개선 후 전 항목 낮음", () => {
    const spec = specs.cw43();
    expect(countBy(CW43_ROWS, (r) => gradeFor(spec, r))).toEqual(CW43_SUMMARY.before);
    const before = CW43_ROWS.reduce((s, r) => s + Number(lines(r.riskCell)[0]), 0);
    const after = CW43_ROWS.reduce((s, r) => s + Number(lines(r.afterCell)[0]), 0);
    expect([before, after]).toEqual([CW43_SUMMARY.sumBefore, CW43_SUMMARY.sumAfter]);
    expect(Math.round((1 - after / before) * 100)).toBe(CW43_SUMMARY.reductionPercent);
    expect(CW43_ROWS.every((r) => lines(r.afterCell)[1] === "낮음")).toBe(true);
    expect(CW43_ROWS.filter((r) => withinBoundary(spec, r) === true).map((r) => r.no)).toEqual(["5-5"]);
  });

  it("감소대책 36건 위계(①근원 1 · ②공학 15 · ③관리 15 · ④보호구 5) — 허용 불가 행 중 보호구뿐인 행(RQ-R06)은 없다", () => {
    const stageOf: Record<string, "elimination" | "engineering" | "administrative" | "ppe"> = { "①": "elimination", "②": "engineering", "③": "administrative", "④": "ppe" };
    const actions = CW43_ROWS.flatMap((r) =>
      lines(r.measure)
        .filter((l) => /^[①②③④]/u.test(l))
        .map((l, i) => ({ id: `${r.no}-${i}`, assessmentId: r.no, measure: l.slice(1).trim(), controlStage: stageOf[l[0]], owner: lines(r.ownerDueCell)[0], dueOn: null, status: "planned" }))
    );
    expect(actions).toHaveLength(CW43_SUMMARY.measures.total);
    expect(countBy(actions, (a) => a.controlStage)).toEqual({ elimination: 1, engineering: 15, administrative: 15, ppe: 5 });
    const spec = specs.cw43();
    const findings = evaluateQuality({
      cycle: { conductedFrom: CW43_RECORDS.conductedFrom, personInCharge: CW43_RECORDS.personInCharge },
      scales: [scaleInput(spec, "s")],
      rows: CW43_ROWS.map((r) => ({ id: r.no, hazardId: null, anchorRow: null, scaleId: "s", acceptable: withinBoundary(spec, r) ? "acceptable" : "unacceptable", fields: { hazard: r.hazard, controlMeasure: r.measure }, scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: Number(lines(r.riskCell)[0]), residualRiskLevel: Number(lines(r.afterCell)[0]) } })),
      actions,
      participation: [],
      sharing: [],
      today: TODAY
    });
    expect(findings.some((f) => f.ruleId === "RQ-R06")).toBe(false);
    // 조치 행 기한(dueOn)이 비어 담당은 있어도 기한 누락(RQ-R04)으로 13행이 잡힌다 — 「11. 30.」 같은 연도 없는 기한을 dueOn 으로 못 옮겨서다.
    // 5-5(현 상태 유지)는 위계 표시가 없어 조치 행이 없고, 이 시험은 원장 담당·기한 칸을 비웠으므로 RQ-R03·RQ-R04 가 하나씩 더 잡힌다
    // 개선 후 칸은 「점수\n등급」만 있고 개선 후 가능성·중대성이 없다 — RQ-R11 14행
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R03": 1, "RQ-R04": 14, "RQ-R11": 14, "RQ-R17": 13 });
  });
  it("감소대책 칸의 ①~④ 위계 표시를 조치 행(controlStage)으로 나눈다", () => {
    const all = CW43_ROWS.flatMap((r) => splitHierarchyMeasures(r.measure) ?? []);
    expect(all).toHaveLength(CW43_SUMMARY.measures.total);
    expect(countBy(all, (a) => a.controlStage)).toEqual({ elimination: 1, engineering: 15, administrative: 15, ppe: 5 });
    expect(splitHierarchyMeasures(CW43_ROWS[0].measure)).toEqual([
      { controlStage: "engineering", measure: "통로 분리(펜스·바닥 도색)" },
      { controlStage: "engineering", measure: "후방감지기·블루라이트" },
      { controlStage: "administrative", measure: "작업계획서·교차구역 유도자" }
    ]);
    // (잠정)·(1차) 같은 앞말은 대책 글에 남긴다
    expect(splitHierarchyMeasures(CW43_ROWS.find((r) => r.no === "3-1")!.measure)?.[2]).toEqual({ controlStage: "engineering", measure: "(잠정) 국소배기 보강" });
    // 위계 표시가 없는 칸(5-5 현 상태 유지)·빈 칸은 나누지 않는다. 표시 없는 이어진 줄은 앞 대책에 붙인다
    expect(splitHierarchyMeasures(CW43_ROWS.find((r) => r.no === "5-5")!.measure)).toBeNull();
    expect(splitHierarchyMeasures("")).toBeNull();
    expect(splitHierarchyMeasures("② 방호 덮개\n  (11월 설치)\r\n④ 보안경")).toEqual([
      { controlStage: "engineering", measure: "방호 덮개 (11월 설치)" },
      { controlStage: "ppe", measure: "보안경" }
    ]);
  });

  it("안내서 53쪽 잠정조치 · 담당·기한을 「담당\\n기한」에서 나눠 넣으면 연도 없는 기한 14행(RQ-R10)과 축 없는 개선 후 위험성 14행(RQ-R11)도 확인한다", () => {
    const spec = specs.cw43();
    const rows: QualityRowInput[] = CW43_ROWS.map((r) => {
      const [owner, ...due] = lines(r.ownerDueCell);
      return {
        id: r.no,
        hazardId: null,
        anchorRow: null,
        scaleId: "s",
        acceptable: withinBoundary(spec, r) ? "acceptable" : "unacceptable",
        fields: { process: r.process, hazardCategory: r.category, hazard: r.hazard, legalRequirement: r.legal, currentControls: r.current, controlMeasure: r.measure, owner, due: due.join(" ") },
        scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: Number(lines(r.riskCell)[0]), residualRiskLevel: Number(lines(r.afterCell)[0]) }
      };
    });
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), rows))).toEqual({ "RQ-R10": 14, "RQ-R11": 14, "RQ-R17": 13 });
    // 「담당 · 기한」은 슬래시 칸이 아니다 — 확인주기/담당 나누기 함수로는 나뉘지 않는다
    expect(splitCycleOwner(CW43_ROWS[0].ownerDueCell)).toBeNull();
  });
  it("「담당\\n기한」 한 칸과 기한이 둘인 칸(잠정·대체, 1차·2차)을 나눈다", () => {
    const of = (no: string) => splitOwnerDue(CW43_ROWS.find((r) => r.no === no)!.ownerDueCell);
    expect(of("1-1")).toEqual({ owner: "물류반장", dues: [{ label: null, text: "11. 30." }], due: "11. 30." });
    expect(of("3-1")).toEqual({ owner: "생산팀장", dues: [{ label: "잠정", text: "11. 15." }, { label: "대체", text: "2027. 3." }], due: "잠정 11. 15. · 대체 2027. 3." });
    expect(of("5-4")?.dues.map((d) => d.label)).toEqual(["1차", "2차"]);
    expect(of("6-1")).toEqual({ owner: "환경담당·수급인", dues: [{ label: null, text: "작업 전" }, { label: null, text: "(11. 20.)" }], due: "작업 전 · (11. 20.)" });
    expect(of("5-5")?.due).toBe("상시");
    expect(CW43_ROWS.every((r) => splitOwnerDue(r.ownerDueCell) !== null)).toBe(true);
    // 한 줄·두 줄 다 사람(「설비파트\n담당B」)은 나누지 않는다
    for (const t of ["물류반장", "설비파트\n담당B", "", null]) expect(splitOwnerDue(t), String(t)).toBeNull();
    expect(splitOwnerDue("물류반장\r\n11. 30.")?.owner).toBe("물류반장");
  });

  it("「담당 · 기한」 열 하나를 담당·기한으로 나눠 원장에 넣고, 그대로 내려받으면 쓰지 않으며 바꾸면 같은 모양으로 합친다", () => {
    const extract = sheetOf(CW43_HEADERS, CW43_ROWS.map((r) => [r.no, r.process, r.category, r.hazard, r.legal, r.current, r.likelihood, r.severity, r.riskCell, r.measure, r.afterCell, r.ownerDueCell]));
    const binding = confirmed(extract, { D: "field:hazard" });
    expect(binding.columns.find((c) => c.col === "L")?.target).toBe("field:due");
    const rows = draftsOf(extract, binding);
    expect(rows[0].fields).toMatchObject({ owner: "물류반장", due: "11. 30." });
    expect(rows[4].fields).toMatchObject({ owner: "생산팀장", due: "잠정 11. 15. · 대체 2027. 3." });
    expect(rows[0].cells.L.raw).toBe("물류반장\n11. 30.");
    expect(writeback(binding, rows)).toMatchObject({ data: [], conflicts: [] });
    rows[0].fields = { ...rows[0].fields, owner: "물류팀장" };
    rows[4].fields = { ...rows[4].fields, due: "잠정 11. 20. · 대체 2027. 3." };
    expect(writeback(binding, rows).data).toEqual([
      { sheet: SHEET.name, cell: "L2", value: "물류팀장\n11. 30." },
      { sheet: SHEET.name, cell: "L6", value: "생산팀장\n잠정 11. 20.\n대체 2027. 3." }
    ]);
  });
  // 3-1 「12 → 잠정 8 → 1」·5-4 「12 → 1차 6 → 3」 — 잠정조치·1차 대책 뒤의 중간 위험성을 담을 칸이 없다(개선 전·후 두 단계뿐).
  // interimMeasure(잠정 조치 글)는 있으나 그 뒤 위험성 값은 없다. 고시 제12조③(이행 후 확인·추가 대책)·④(잠정조치) 기록에 쓰인다.
  it.todo("잠정·1차 대책 뒤 중간 위험성(3-1 잠정 8, 5-4 1차 6)을 기록한다");

  it("안내서 28~29쪽 대표 참여 · 공유 5건이 모두 받아지고(신규 입사자 포함), 참여는 방법별 인원만 있어 단계별 참여 기록이 3단계 비고 대표 협의가 없다", () => {
    for (const body of CW43_RECORDS.sharing) expect("value" in parseSharing(body as unknown as Record<string, unknown>), body.audience).toBe(true);
    const p = CW43_RECORDS.participation;
    const parsed = [
      { method: "site_walkthrough", participantCount: p.walkthrough },
      { method: "survey", participantCount: p.survey },
      { method: "interview", participantCount: p.interview }
    ].map((b) => parseParticipation({ ...b, stage: "hazard_identification", heldAt: CW43_RECORDS.conductedFrom, workerRepRequested: true, workerRepParticipated: p.workerRep > 0 }));
    for (const r of parsed) expect("value" in r).toBe(true);
    const findings = evaluateQuality({
      cycle: { conductedFrom: CW43_RECORDS.conductedFrom, personInCharge: CW43_RECORDS.personInCharge },
      scales: [],
      rows: [],
      actions: [],
      participation: parsed.flatMap((r) => ("value" in r ? [{ stage: r.value.stage, method: r.value.method, walkthroughExceptionReason: null, workerRepRequested: r.value.worker_rep_requested, workerRepParticipated: r.value.worker_rep_participated }] : [])),
      sharing: CW43_RECORDS.sharing.map((s) => ({ timing: s.timing, resultSharingMethod: false, forNewOrChangedWorkers: "forNewOrChangedWorkers" in s })),
      today: TODAY
    });
    // 슬라이드는 「4단계 참여」라고만 적고 단계별 기록을 보이지 않는다 — 방법별 인원을 파악 단계에만 넣었다
    expect(findings.map((f) => f.ruleId)).toEqual(["RQ-P02", "RQ-P02", "RQ-P02", "RQ-P04", "RQ-S02", "RQ-S03"]);
    expect(findings[3].message).toContain("협의");
    expect(parseContractAssessmentMode(CW43_RECORDS.contractMode)).toEqual({ value: "joint" });
  });
  // 도급 공동 평가는 6-1(집수조 청소) 한 행뿐인데 도급 평가 방식은 회차 하나에 한 값이다 — 행(작업) 단위 도급 표시가 없다.
  it.todo("행 단위 도급(수급인 공동) 표시 — 과제43 6-1 만 공동 실시");

  it("머리글 제안: 「위험발생 상황 및 결과」(KOSHA 표준 머리글)는 묶이지 않고, 「담당 · 기한」은 기한으로만 묶인다", () => {
    const got = Object.fromEntries(CW43_HEADERS.map((h) => [h, suggestTarget(h)]));
    expect(got["위험발생 상황 및 결과"]).toBe("unbound");
    expect(got["담당 · 기한"]).toBe("field:due");
    expect(got["개선 후"]).toBe("scale:residualRiskLevel");
    expect(got["감소대책 (위계)"]).toBe("field:controlMeasure");
    expect(got["분류"]).toBe("field:hazardCategory");
    expect(got["빈도"]).toBe("scale:likelihood");
    expect(got["강도"]).toBe("scale:severity");
  });
  // 「위험발생 상황 및 결과」(과제43·61 A사 공통, KOSHA 서식 머리글)가 hazard 로 묶이지 않는다 — 사전은 「위험상황」「위험한상황」만 본다.
  it.todo("머리글 「위험발생 상황 및 결과」를 hazard 로 제안한다");
});

// ── 과제 10 — 교수님 서식 · 연구기관(FITI) ──────────────────

describe("과제10 — 교수님 서식(4×4 예시) · FITI 3×3 · 체크리스트", () => {
  it("교수님 서식 3행: 등급 칸 숫자가 곱과 같고(12·9·6), 예시 구간으로 높음·높음·보통", () => {
    const spec = specs.cw10Example();
    for (const row of CW10_PROF_FORM.rows) expect(computeLevel(spec, row.likelihood, row.severity)).toBe(row.grade);
    expect(CW10_PROF_FORM.rows.map((r) => gradeFor(spec, r))).toEqual(["높음", "높음", "보통"]);
  });

  it("안내서 55쪽 감소 확인 · 완료일 열은 없지만 확인 일자가 있어 기한 경과(RQ-R08)는 없고, 개선 후 칸이 없어 RQ-R07 3행", () => {
    const spec = specs.cw10Example();
    const rows: QualityRowInput[] = CW10_PROF_FORM.rows.map((r, i) => ({
      id: `P-${i + 1}`,
      hazardId: null,
      anchorRow: i + 8,
      scaleId: "s",
      acceptable: withinBoundary(spec, r) ? "acceptable" : "unacceptable",
      fields: { process: r.trade, task: r.task, location: r.place, equipment: r.equipment, hazard: r.hazard, accidentType: r.accidentType, controlMeasure: r.measure, owner: r.owner, due: r.due, verificationDate: r.checkedOn },
      scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.grade }
    }));
    expect(parseLooseDate(CW10_PROF_FORM.rows[0].due)).toBe("2026-07-10");
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), rows, parseLooseDate(CW10_PROF_FORM.header.writtenOn)!))).toEqual({ "RQ-R07": 3, "RQ-R18": 3 });
  });
  // 이 서식은 「이행 확인 / 확인 일자」가 완료 확인이다. RQ-R08 이 completedDate 만 봐서 확인 일자가 있어도 기한 경과로 잡던 것을 고쳤다.
  it("완료일 열 없이 이행 확인 일자만 있는 서식에서 기한 경과(RQ-R08)를 확인 일자로 본다", () => {
    const spec = specs.cw10Example();
    const row = (verificationDate: string): QualityRowInput => ({
      id: "P-1",
      hazardId: null,
      anchorRow: 8,
      scaleId: "s",
      acceptable: "unacceptable",
      fields: { hazard: "확인 일자 행", controlMeasure: "대책", owner: "담당A", due: CW10_PROF_FORM.rows[0].due, verificationDate },
      scale: { likelihood: 3, severity: 4, riskLevel: 12, residualLikelihood: 1, residualSeverity: 4, residualRiskLevel: 4 }
    });
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), [row(CW10_PROF_FORM.rows[0].checkedOn)], parseLooseDate(CW10_PROF_FORM.header.writtenOn)!))).toEqual({});
    // 확인 일자도 없으면 그대로 기한 경과
    expect(rowRuleCounts(quality(scaleInput(spec, "s"), [row("")], parseLooseDate(CW10_PROF_FORM.header.writtenOn)!))).toEqual({ "RQ-R08": 1, "RQ-R17": 1 });
  });

  it("안내서 55쪽 이행 후 확인 일자 열은 인식하고 중점관리대상은 비워 둔다", () => {
    const got = Object.fromEntries(CW10_PROF_FORM.headers.map((h) => [h, suggestTarget(h)]));
    expect(got["위험성 수준 / 등급"]).toBe("scale:riskLevel");
    expect(got["위험성 감소대책 / 조치 담당자"]).toBe("field:owner");
    expect(got["위험성 감소대책 / 조치 기한"]).toBe("field:due");
    expect(got["작업 장소"]).toBe("field:location");
    expect(got["재해 형태"]).toBe("field:accidentType");
    expect(got["이행 확인 / 확인자 서명"]).toBe("clear");
    expect([got["이행 확인 / 확인 일자"], got["중점관리대상"], got["공종"]]).toEqual(["field:verificationDate", "unbound", "field:process"]);
  });
  // 「중점관리대상(★)」은 원장 칸 자체가 없다(고시 서식 작성 유의 「중점관리대상 명시」).
  it.todo("「중점관리대상(★)」을 원장 칸으로 받는다");

  it("FITI 2025 3×3 발췌 7행: 서식 위험성 = 곱, 9점(높음) 3행만 감소대책·개선 후 「1×3=3」", () => {
    const spec = specs.fiti2025();
    for (const row of CW10_FITI_2025_ROWS) expect(computeLevel(spec, row.likelihood, row.severity), row.room).toBe(row.risk);
    const high = CW10_FITI_2025_ROWS.filter((r) => withinBoundary(spec, r) === false);
    expect(high.map((r) => r.risk)).toEqual([9, 9, 9]);
    expect(high.every((r) => undash(r.measure) !== "" && r.after === "1×3=3")).toBe(true);
    expect(CW10_FITI_2025_ROWS.filter((r) => withinBoundary(spec, r) === true).every((r) => undash(r.measure) === "")).toBe(true);
    // 「1×3=3」은 가운뎃점 세 칸 표기가 아니라 나뉘지 않는다
    expect(splitPhaseTriple(high[0].after)).toBeNull();
    // 103건 분포는 행이 없어 상수(42·54·7)로만 둔다
    expect(CW10_FITI_2025_SUMMARY.low + CW10_FITI_2025_SUMMARY.medium + CW10_FITI_2025_SUMMARY.high).toBe(CW10_FITI_2025_SUMMARY.total);
  });

  // 파일에서 읽은 위험성 원값(5)이 가능성×중대성(2)과 다를 때 알리는 품질 규칙이 없었다 — 서버 계산이 조용히 덮어쓰거나(입력), 그대로 뒀다(점검).
  it("서식 위험성 값과 가능성×중대성 계산값이 다르면 「확인 필요」로 알린다(FITI 「1×2 를 5로 기재」)", () => {
    const spec = specs.fiti2025();
    const { values, errors, written } = applyRiskInput(spec, { likelihood: CW10_MISCALC.likelihood, severity: CW10_MISCALC.severity, riskLevel: CW10_MISCALC.written }, {});
    expect(errors).toEqual([]);
    // 계산 척도의 위험성 칸은 서버 계산값(계약 그대로)이고, 버린 서식 값은 따로 돌려준다
    expect(values.riskLevel).toBe(2);
    expect(written).toEqual({ riskLevel: CW10_MISCALC.written });
    const findingsOf = (riskLevel: string | number) =>
      quality(scaleInput(spec, "s"), [{ id: "M-1", hazardId: null, anchorRow: 9, scaleId: "s", acceptable: "acceptable", fields: { hazard: "오기 행" }, scale: { likelihood: 1, severity: 2, riskLevel } }]);
    const findings = findingsOf(CW10_MISCALC.written);
    expect(rowRuleCounts(findings)).toEqual({ "RQ-R12": 1 });
    const f = findings.find((x) => x.ruleId === "RQ-R12")!;
    expect(f.message).toContain("「5」");
    expect(f.message).toContain("2");
    expect(f.message.endsWith("확인 필요")).toBe(true);
    expect(f.message).not.toMatch(/적법|위법|불법|합법/u);
    // 계산값과 같으면(글자 「2」 포함) 조용하다. 점수+등급 한 칸도 점수를 나눠 견준다
    expect(rowRuleCounts(findingsOf(2))).toEqual({});
    expect(rowRuleCounts(findingsOf("2"))).toEqual({});
    expect(rowRuleCounts(findingsOf("2\n(Ⅵ)"))).toEqual({});
    expect(rowRuleCounts(findingsOf("5\n(Ⅵ)"))).toEqual({ "RQ-R12": 1 });
    expect(findingsOf("5\n(Ⅵ)").find((x) => x.ruleId === "RQ-R12")?.message).toContain("「5 (Ⅵ)」");
  });

  it("FITI 체크리스트: 적정·보완·해당없음이 세 열로 갈라진 √ 표시 — 시험에서 한 칸으로 모으면 내장 체크리스트가 받고 적정 4 · 보완 2", () => {
    const result = (r: (typeof CW10_CHECKLIST_ROWS)[number]) => (["적정", "보완", "해당없음"] as const).filter((k) => r[k].trim() === "√");
    expect(CW10_CHECKLIST_ROWS.every((r) => result(r).length === 1)).toBe(true);
    const checklist = BUILTIN_SPECS.checklist_v1;
    for (const r of CW10_CHECKLIST_ROWS) expect(applyRiskInput(checklist, { riskLevel: result(r)[0] }, {}).errors).toEqual([]);
    expect(countBy(CW10_CHECKLIST_ROWS, (r) => String(withinBoundary(checklist, { level: result(r)[0] })))).toEqual({ true: 4, false: 2 });
    expect(CW10_CHECKLIST_ROWS.filter((r) => result(r)[0] === "보완").every((r) => undash(r.measure) !== "")).toBe(true);
    // 「√」 한 글자는 체크 칸 표기(☑□)가 아니라 원값 그대로 돌아온다
    expect(readCheckbox("√")).toBe("√");
    expect(Math.round((CW10_CHECKLIST_SUMMARY.needsAction / CW10_CHECKLIST_SUMMARY.total) * 100)).toBe(CW10_CHECKLIST_SUMMARY.percent);
  });
  it("세 열에 갈라진 √ 표시(적정·보완·해당없음)를 점검 결과 한 칸으로 모은다", () => {
    expect(mergeCheckColumns([{ label: "적정", raw: "√" }, { label: "보완", raw: "" }, { label: "해당없음", raw: null }])).toBe("적정");
    expect(mergeCheckColumns([{ label: "적정", raw: " ✔ " }, { label: "보완", raw: null }])).toBe("적정");
    // 아무것도 없거나 둘 이상이면 고르지 않는다(사람이 확인)
    expect(mergeCheckColumns([{ label: "적정", raw: "" }, { label: "보완", raw: null }])).toBeNull();
    expect(mergeCheckColumns([{ label: "적정", raw: "√" }, { label: "보완", raw: "√" }])).toBeNull();
    expect(mergeCheckColumns([{ label: "적정", raw: "확인함" }, { label: "보완", raw: "" }])).toBeNull();

    const headers = ["점검 항목", "적정", "보완", "해당없음", "개선대책", "관련 근거"];
    const extract = sheetOf(headers, CW10_CHECKLIST_ROWS.map((r) => [r.item, r.적정, r.보완, r.해당없음, r.measure, r.basis]));
    const binding = confirmed(extract, { A: "field:hazard" });
    expect(binding.columns.slice(1, 4).map((c) => c.target)).toEqual(["check", "check", "check"]);
    const rows = draftsOf(extract, binding);
    expect(countBy(rows, (r) => String(r.scale.riskLevel))).toEqual({ 적정: 4, 보완: 2 });
    expect(rows.every((r) => applyRiskInput(BUILTIN_SPECS.checklist_v1, { riskLevel: r.scale.riskLevel }, {}).errors.length === 0)).toBe(true);
    expect(rows[0].cells.B.raw).toBe("√");
    // 그대로 내려받으면 쓰지 않고, 결과를 바꾸면 √ 를 옮긴다
    expect(writeback(binding, rows)).toMatchObject({ data: [], conflicts: [] });
    rows[0].scale = { ...rows[0].scale, riskLevel: "보완" };
    expect(writeback(binding, rows).data).toEqual([
      { sheet: SHEET.name, cell: "B2", value: null },
      { sheet: SHEET.name, cell: "C2", value: "√" }
    ]);
    // 체크 열이 하나뿐이거나 위험성 열과 같이 있으면 바인딩 오류
    const one = { ...binding, columns: binding.columns.map((c) => (c.col === "C" || c.col === "D" ? { ...c, target: "unbound" as const } : c)) };
    expect(validateSheetBinding(one).some((e) => e.includes("체크 열"))).toBe(true);
    const both = { ...binding, columns: binding.columns.map((c) => (c.col === "F" ? { ...c, target: "scale:riskLevel" as const } : c)) };
    expect(validateSheetBinding(both).some((e) => e.includes("체크 열"))).toBe(true);
  });
});

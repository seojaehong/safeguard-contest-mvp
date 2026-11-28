// 내용 품질 점검(RQ-Q01~Q07) — 경계 양쪽 표본과 실제 서식 음성(오탐 건수 고정).
// 행 문장은 전부 우리가 지은 합성 문장이거나 tests/fixtures 견본(교육용·실명 없음)이다. 라이브러리·KRAS 문장은 쓰지 않는다.
import { describe, expect, it } from "vitest";
import { evaluateContentQuality, type ContentReference } from "@/lib/risk-v0/quality-content";
import { evaluateQuality, type QualityFinding, type QualityInput, type QualityRowInput, type QualityScaleInput } from "@/lib/risk-v0/quality";
import { splitPhaseTriple } from "@/lib/risk-v0/multi-value";
import { BUILTIN_SPECS, validateCustomScale } from "@/lib/risk-v0/scale-spec";
import { KOGAS_CUSTOM } from "./helpers/risk-scale-fixtures";
import { CASE_A_ROWS, CASE_A_SCALE, CASE_B_ROWS, CASE_C_ITEMS, CASE_C_OPS } from "./fixtures/risk-v0/crane-cases";
import { CW10_CHECKLIST_ROWS, CW10_FITI_2025_ROWS, CW10_FITI_2025_SCALE, CW43_ROWS, CW43_SCALE } from "./fixtures/risk-v0/coursework-cases";

const builtin = (id: keyof typeof BUILTIN_SPECS, sid = "s"): QualityScaleInput => ({ id: sid, formula: BUILTIN_SPECS[id].formula, axes: BUILTIN_SPECS[id].axes, scaleKey: id });
const custom = (input: Parameters<typeof validateCustomScale>[0], key: string): QualityScaleInput => {
  const { spec, errors } = validateCustomScale(input);
  expect(errors).toEqual([]);
  return { id: "s", formula: spec!.formula, axes: spec!.axes, scaleKey: key };
};

/** 합성 참고 데이터 — 질식은 업종에서 흔해도 누락 판정 대상이 아니다(사전 재현율 낮음) */
const REF: ContentReference = {
  basis: "library",
  harms: [
    { harmCode: "FALL_HEIGHT", label: "떨어짐(추락)", prevalence: 0.8, severityFloor: 3 },
    { harmCode: "CAUGHT_IN", label: "끼임·말림", prevalence: 0.6, severityFloor: 2 },
    { harmCode: "ELECTRIC", label: "감전", prevalence: 0.2, severityFloor: 3 },
    { harmCode: "SLIP_TRIP", label: "넘어짐(미끄러짐·걸림)", prevalence: 0.3, severityFloor: 2 },
    { harmCode: "FIRE_EXPLOSION", label: "화재·폭발", prevalence: null, severityFloor: 3 },
    { harmCode: "ASPHYXIA", label: "질식·산소결핍", prevalence: 0.9, severityFloor: 4 }
  ]
};
/** 업종 집계 없이 재해형태별 중대성 하한만 있는 참고 데이터(업종 코드를 안 준 원장) */
const FLOORS_ONLY: ContentReference = { basis: "library", harms: REF.harms.map((h) => ({ ...h, prevalence: null })) };

type Spec = { hazard: string; accident: string; l: number; s: number; measure: string; rl: number; rs: number };
const GOOD: Spec[] = [
  { hazard: "개구부 단부에서 자재를 옮기다 떨어짐", accident: "떨어짐", l: 2, s: 4, measure: "개구부 덮개·안전난간 설치", rl: 1, rs: 4 },
  { hazard: "컨베이어 벨트 회전부에 손 끼임", accident: "끼임", l: 3, s: 3, measure: "회전부 방호덮개 설치", rl: 1, rs: 3 },
  { hazard: "분전반 충전부 노출로 감전", accident: "감전", l: 2, s: 4, measure: "충전부 절연덮개 부착·분전반 잠금", rl: 1, rs: 4 },
  { hazard: "젖은 바닥에서 미끄러져 넘어짐", accident: "넘어짐", l: 3, s: 2, measure: "미끄럼방지 매트·배수로 정비", rl: 1, rs: 2 },
  { hazard: "절단기 날에 손 베임", accident: "베임", l: 2, s: 3, measure: "절단기 날 방호판 설치", rl: 1, rs: 3 }
];

function row(spec: Spec, i: number, extra: Partial<QualityRowInput> = {}): QualityRowInput {
  return {
    id: `r${i}`,
    hazardId: `H-${i}`,
    anchorRow: 6 + i,
    scaleId: "s",
    acceptable: "unacceptable",
    fields: { hazard: spec.hazard, accidentType: spec.accident, controlMeasure: spec.measure, owner: "합성 담당", due: "2026-12-31" },
    scale: { likelihood: spec.l, severity: spec.s, riskLevel: spec.l * spec.s, residualLikelihood: spec.rl, residualSeverity: spec.rs, residualRiskLevel: spec.rl * spec.rs },
    ...extra
  };
}
const goodRows = () => GOOD.map((g, i) => row(g, i + 1));
const S55 = builtin("safeclaw_5x5");
const q = (rows: QualityRowInput[], content: Parameters<typeof evaluateContentQuality>[2], scales: QualityScaleInput[] = [S55]) => evaluateContentQuality(rows, scales, content);
const rules = (findings: QualityFinding[]) => findings.map((f) => f.ruleId);
const countByRule = (findings: QualityFinding[]) => findings.reduce<Record<string, number>>((acc, f) => ((acc[f.ruleId] = (acc[f.ruleId] ?? 0) + 1), acc), {});

describe("내용 점검 — 좋은 행만 있으면 0건", () => {
  it("참고 데이터·이전 회차가 있어도 좋은 행 5개는 0건", () => {
    const previousRows = new Map(goodRows().map((r) => [r.hazardId!, { fields: { ...r.fields, hazard: `${r.fields.hazard} (지난 회차 표현)` }, scale: r.scale }]));
    expect(q(goodRows(), { reference: REF, previousRows })).toEqual([]);
  });

  it("evaluateQuality 에 content 가 없으면 내용 점검을 돌지 않는다", () => {
    const rows = goodRows().map((r) => ({ ...r, fields: { ...r.fields, hazard: "작업자 부주의" } }));
    const input: QualityInput = { cycle: { conductedFrom: "2026-11-01", personInCharge: "x" }, scales: [S55], rows, actions: [], participation: [], sharing: [], today: "2026-11-28" };
    expect(evaluateQuality(input).some((f) => f.ruleId.startsWith("RQ-Q"))).toBe(false);
    expect(evaluateQuality({ ...input, content: {} }).some((f) => f.ruleId === "RQ-Q06")).toBe(true);
  });
});

describe("RQ-Q01 누락 후보(회차 1건)", () => {
  it("떨어짐·끼임이 있으면 0건, 없으면 1건에 이름 목록 — 질식은 흔해도 넣지 않는다", () => {
    expect(rules(q(goodRows(), { reference: REF }))).not.toContain("RQ-Q01");
    const rows = goodRows().slice(2);
    const found = q(rows, { reference: REF }).filter((f) => f.ruleId === "RQ-Q01");
    expect(found).toHaveLength(1);
    expect(found[0].target).toEqual({ kind: "cycle" });
    expect(found[0].message).toContain("「떨어짐(추락)」");
    expect(found[0].message).toContain("「끼임·말림」");
    expect(found[0].message).not.toContain("질식");
    expect(found[0].message).toMatch(/해당 없으면 사유를 적어 주세요\. 확인 필요$/u);
  });

  it("참고 데이터가 없거나 업종 집계(prevalence)가 없으면 건너뛴다", () => {
    const rows = goodRows().slice(2);
    expect(rules(q(rows, {}))).not.toContain("RQ-Q01");
    expect(rules(q(rows, { reference: FLOORS_ONLY }))).not.toContain("RQ-Q01");
  });

  it("서식의 옛 재해형태 낱말(「전도」=넘어짐 · 「절단」=베임)도 있는 것으로 본다 — 있는데 없다고 내지 않는다", () => {
    const ref: ContentReference = {
      basis: "library",
      harms: [
        { harmCode: "SLIP_TRIP", label: "넘어짐(미끄러짐·걸림)", prevalence: 0.7, severityFloor: 2 },
        { harmCode: "CUT", label: "베임·찔림", prevalence: 0.7, severityFloor: 1 }
      ]
    };
    const rows = [row({ ...GOOD[2] }, 1), row({ ...GOOD[2], hazard: "통로 바닥 단차", accident: "전도" }, 2), row({ ...GOOD[2], hazard: "프레스 금형 사이 손가락", accident: "절단" }, 3)];
    expect(rules(q(rows, { reference: ref }))).not.toContain("RQ-Q01");
    const missing = q(rows.slice(0, 1), { reference: ref }).filter((f) => f.ruleId === "RQ-Q01");
    expect(missing).toHaveLength(1);
    expect(missing[0].message).toContain("「넘어짐(미끄러짐·걸림)」, 「베임·찔림」");
  });

  it("위험요인 문장·위험 분류 칸에 적혀 있어도 있는 것으로 본다", () => {
    const rows = goodRows().slice(2);
    rows[0].fields.hazardCategory = "추락";
    rows[1].fields.hazard = "롤러 사이에 손가락이 말려 들어감";
    expect(rules(q(rows, { reference: REF }))).not.toContain("RQ-Q01");
  });

  it("「원인」 칸(field:cause)에 적힌 재해형태도 있는 것으로 본다 — 날씨 분류어 「고온」은 화상이 아니다", () => {
    const ref: ContentReference = {
      basis: "library",
      harms: [
        { harmCode: "CUT", label: "베임·찔림", prevalence: 0.7, severityFloor: 1 },
        { harmCode: "BURN", label: "화상", prevalence: 0.7, severityFloor: 2 }
      ]
    };
    const base = row({ ...GOOD[2], hazard: "도장 보수 중 공구 취급", accident: "" }, 1);
    const withCause = { ...base, fields: { ...base.fields, cause: "절단, 베임" } };
    const found = q([withCause], { reference: ref }).filter((f) => f.ruleId === "RQ-Q01");
    expect(found).toHaveLength(1);
    expect(found[0].message).not.toContain("베임·찔림");
    expect(found[0].message).toContain("「화상」");
    const weather = { ...base, fields: { ...base.fields, cause: "고온" } };
    expect(q([weather], { reference: ref }).filter((f) => f.ruleId === "RQ-Q01")[0].message).toContain("「화상」");
  });

  it("물체가 떨어져 맞는 행·「베어링」 행이 떨어짐·베임 누락 후보를 지우지 않는다", () => {
    const ref: ContentReference = {
      basis: "library",
      harms: [
        { harmCode: "FALL_HEIGHT", label: "떨어짐(추락)", prevalence: 0.8, severityFloor: 3 },
        { harmCode: "CUT", label: "베임·찔림", prevalence: 0.7, severityFloor: 1 }
      ]
    };
    const rows = [row({ ...GOOD[2], hazard: "크레인 인양 중 자재가 떨어져 맞음", accident: "맞음" }, 1), row({ ...GOOD[2], hazard: "베어링 교체 작업", accident: "기타" }, 2)];
    const found = q(rows, { reference: ref }).filter((f) => f.ruleId === "RQ-Q01");
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain("「떨어짐(추락)」, 「베임·찔림」");
  });

  it("체크리스트 척도 행은 점검 문항이지 위험요인 목록이 아니므로 누락 후보를 내지 않는다", () => {
    const rows = goodRows().slice(2).map((r) => ({ ...r, scaleId: "k" }));
    expect(rules(q(rows, { reference: REF }, [builtin("checklist_v1", "k")]))).not.toContain("RQ-Q01");
  });
});

describe("RQ-Q02 과소평가 의심 — 중대성 축 하한(축소판)", () => {
  const elec = (s: number, scale: QualityScaleInput = S55) => q([row({ ...GOOD[2], s, rs: s }, 1)], { reference: FLOORS_ONLY }, [scale]).filter((f) => f.ruleId === "RQ-Q02");

  it("5×5 감전 중대성 2는 뜨고 3은 안 뜬다", () => {
    const found = elec(2);
    expect(found).toHaveLength(1);
    expect(found[0].field).toBe("severity");
    expect(found[0].message).toMatch(/^7행: .*감전.*2\/5.*과소평가 의심\. 확인 필요$/u);
    expect(elec(3)).toEqual([]);
  });

  it("3×3 감전 1은 뜨고 2는 안 뜬다", () => {
    const s33 = builtin("kosha_3x3_v1");
    expect(elec(1, s33)).toHaveLength(1);
    expect(elec(2, s33)).toEqual([]);
  });

  it("끼임 중대성 1은 안 뜬다(라이브러리 하한 2 — 일괄 하한에서 뺀다)", () => {
    expect(rules(q([row({ ...GOOD[1], s: 1, rs: 1 }, 1)], { reference: FLOORS_ONLY }))).not.toContain("RQ-Q02");
  });

  it("행렬표 사용자 척도·화학물질 4×4·3단계는 건너뛴다", () => {
    expect(elec(1, custom(KOGAS_CUSTOM, "custom-matrix"))).toEqual([]);
    expect(elec(1, builtin("chem_4x4"))).toEqual([]);
    const three = q([{ ...row(GOOD[2], 1), scale: { riskLevel: "하" } }], { reference: FLOORS_ONLY }, [builtin("three_level_v1")]);
    expect(rules(three)).not.toContain("RQ-Q02");
  });

  it("재해형태 칸이 비고 위험요인에 「떨어져」만 있으면 안 뜬다 · 「감전」은 문장만으로도 뜬다(정밀도 0.9↑)", () => {
    const fall = row({ ...GOOD[0], accident: "", s: 1, rs: 1 }, 1);
    expect(rules(q([fall], { reference: FLOORS_ONLY }))).not.toContain("RQ-Q02");
    const shock = row({ ...GOOD[2], accident: "", s: 1, rs: 1 }, 1);
    expect(rules(q([shock], { reference: FLOORS_ONLY }))).toContain("RQ-Q02");
  });

  it("참고 데이터가 없으면 건너뛴다(익명 체험·견본)", () => {
    expect(rules(q([row({ ...GOOD[2], s: 1, rs: 1 }, 1)], {}))).not.toContain("RQ-Q02");
  });
});

describe("RQ-Q03 날짜만 바뀐 행 비율(회차)", () => {
  const ten = () => [...GOOD, ...GOOD].map((g, i) => row({ ...g, hazard: `${g.hazard} ${i + 1}구역` }, i + 1));
  const previousOf = (rows: QualityRowInput[], changed: number) =>
    new Map(rows.map((r, i) => [r.hazardId!, { fields: { ...r.fields, due: "2025-12-31", hazard: i < changed ? `${r.fields.hazard} 변경 전` : r.fields.hazard }, scale: { ...r.scale } }]));

  it("업로드 10행 중 9행이 날짜만 바뀌면 뜨고 8행이면 안 뜬다", () => {
    const rows = ten();
    const nine = q(rows, { previousRows: previousOf(rows, 1) }).filter((f) => f.ruleId === "RQ-Q03");
    expect(nine).toHaveLength(1);
    expect(nine[0].message).toContain("10행 가운데 9행");
    expect(rules(q(rows, { previousRows: previousOf(rows, 2) }))).not.toContain("RQ-Q03");
  });

  it("이월만 한 초안(파일에서 올린 행 없음)은 건너뛴다", () => {
    const rows = ten().map((r) => ({ ...r, anchorRow: null }));
    expect(rules(q(rows, { previousRows: previousOf(rows, 0) }))).not.toContain("RQ-Q03");
  });

  it("대응된 행이 5개 미만이면 건너뛴다", () => {
    const rows = ten().slice(0, 4);
    expect(rules(q(rows, { previousRows: previousOf(rows, 0) }))).not.toContain("RQ-Q03");
  });
});

describe("RQ-Q04 모든 행 대책이 같은 문장(회차)", () => {
  const same = (n: number, measure = "작업 전 점검표 작성·확인") => goodRows().slice(0, n).map((r) => ({ ...r, fields: { ...r.fields, controlMeasure: measure } }));
  it("4행 전부 같으면 안 뜨고(최소 행), 5/5 같으면 뜬다(공백·문장부호 차이는 같은 문장)", () => {
    expect(rules(q(same(4), {}))).not.toContain("RQ-Q04");
    const rows = same(5);
    rows[0].fields.controlMeasure = "작업 전  점검표 작성, 확인.";
    expect(q(rows, {}).filter((f) => f.ruleId === "RQ-Q04")).toHaveLength(1);
  });
  it("「추가 조치 없음」 5행·「해당 없음」 5행은 안 뜬다", () => {
    expect(rules(q(same(5, "추가 조치 없음"), {}))).not.toContain("RQ-Q04");
    expect(rules(q(same(5, "해당 없음"), {}))).not.toContain("RQ-Q04");
  });
  it("서식이 쓰는 조치 없음 문구(「현재의 안전대책 유지」·「현행 유지」·「현 상태 유지」)도 안 뜬다 — 뒤에 대책이 붙으면 대책으로 본다", () => {
    for (const m of ["현재의 안전대책 유지", "현행 유지", "현 상태 유지", "현행유지."]) expect(rules(q(same(5, m), {})), m).not.toContain("RQ-Q04");
    expect(q(same(5, "현행 유지 및 방호덮개 추가"), {}).filter((f) => f.ruleId === "RQ-Q04")).toHaveLength(1);
  });
});

describe("RQ-Q05 개선 후 위험성이 전부 같음(회차)", () => {
  it("3단계 척도에서 전부 「하」는 안 뜬다", () => {
    const rows = goodRows().map((r, i) => ({ ...r, scale: { riskLevel: i % 2 ? "상" : "중", residualRiskLevel: "하" } }));
    expect(rules(q(rows, {}, [builtin("three_level_v1")]))).not.toContain("RQ-Q05");
  });
  it("5×5 개선 후 전부 2이고 개선 전이 6·12면 뜬다 · 개선 전도 전부 같으면 안 뜬다", () => {
    const flat = (pre: (i: number) => [number, number]) =>
      goodRows().map((r, i) => {
        const [l, s] = pre(i);
        return { ...r, scale: { likelihood: l, severity: s, riskLevel: l * s, residualLikelihood: 1, residualSeverity: 2, residualRiskLevel: 2 } };
      });
    expect(q(flat((i) => (i % 2 ? [3, 2] : [3, 4])), {}).filter((f) => f.ruleId === "RQ-Q05")).toHaveLength(1);
    expect(rules(q(flat(() => [3, 4]), {}))).not.toContain("RQ-Q05");
  });
});

describe("RQ-Q06·Q07 일반어뿐(행)", () => {
  it("위험요인 「작업자 부주의」는 뜨고 「부주의로 컨베이어 벨트에 손 끼임」은 안 뜬다", () => {
    const rows = goodRows();
    rows[0].fields.hazard = "작업자 부주의";
    rows[1].fields.hazard = "부주의로 컨베이어 벨트에 손 끼임";
    rows[2].fields.hazard = "안전수칙 미준수로 인한 사고 발생";
    const found = q(rows, {}).filter((f) => f.ruleId === "RQ-Q06");
    expect(found.map((f) => (f.target.kind === "row" ? f.target.assessmentId : ""))).toEqual(["r1", "r3"]);
    expect(found[0].field).toBe("hazard");
  });
  it("감소대책 「안전교육 실시」는 뜨고 「안전교육 실시 후 회전부 방호덮개 설치」는 안 뜬다", () => {
    const rows = goodRows();
    rows[0].fields.controlMeasure = "안전교육 실시";
    rows[1].fields.controlMeasure = "안전교육 실시 후 회전부 방호덮개 설치";
    rows[2].fields.controlMeasure = "주의 철저, 안전수칙 준수";
    const found = q(rows, {}).filter((f) => f.ruleId === "RQ-Q07");
    expect(found.map((f) => (f.target.kind === "row" ? f.target.assessmentId : ""))).toEqual(["r1", "r3"]);
    expect(found[0].field).toBe("controlMeasure");
  });
  it("일반어가 없는 짧은 글(「감전 위험」)·빈 칸·「추가 조치 없음」은 지적하지 않는다", () => {
    const rows = goodRows();
    rows[0].fields.hazard = "감전 위험";
    rows[1].fields.hazard = "";
    rows[2].fields.controlMeasure = "추가 조치 없음";
    rows[3].fields.controlMeasure = "";
    expect(rules(q(rows, {})).filter((r) => r === "RQ-Q06" || r === "RQ-Q07")).toEqual([]);
  });
});

describe("실제 서식 음성 — 견본·과제 서식의 내용 점검 오탐 건수 고정", () => {
  const caseA = (): QualityRowInput[] =>
    CASE_A_ROWS.map((r, i) => {
      const after = splitPhaseTriple(r.after)!;
      return {
        id: `a${i}`,
        hazardId: null,
        anchorRow: 6 + i,
        scaleId: "s",
        acceptable: "unknown",
        fields: { task: r.task, hazard: r.hazard, accidentType: r.accidentType, controlMeasure: r.measure, owner: r.owner, due: r.due },
        scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.risk, residualLikelihood: after.likelihood, residualSeverity: after.severity, residualRiskLevel: after.riskLevel }
      };
    });
  const caseB = (): QualityRowInput[] =>
    CASE_B_ROWS.map((r, i) => ({ id: `b${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown", fields: { task: r.task, hazard: r.hazard, controlMeasure: r.measure }, scale: { riskLevel: r.before, residualRiskLevel: r.after } }));
  const fiti = (): QualityRowInput[] =>
    CW10_FITI_2025_ROWS.map((r, i) => ({ id: `f${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown", fields: { task: r.task, hazard: r.hazard, currentControls: r.current, controlMeasure: r.measure }, scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.risk } }));
  const cw43 = (): QualityRowInput[] =>
    CW43_ROWS.map((r, i) => ({
      id: `c${i}`,
      hazardId: null,
      anchorRow: 6 + i,
      scaleId: "s",
      acceptable: "unknown",
      fields: { process: r.process, hazardCategory: r.category, hazard: r.hazard, controlMeasure: r.measure },
      scale: { likelihood: r.likelihood, severity: r.severity, riskLevel: r.riskCell, residualRiskLevel: r.afterCell }
    }));

  it("참고 데이터(중대성 하한)를 주고 돌려도 오탐이 없다", () => {
    expect(countByRule(q(caseA(), { reference: FLOORS_ONLY }, [custom(CASE_A_SCALE, "custom-5x4")]))).toEqual({});
    expect(countByRule(q(caseB(), { reference: FLOORS_ONLY }, [builtin("three_level_v1")]))).toEqual({});
    expect(countByRule(q(fiti(), { reference: FLOORS_ONLY }, [custom(CW10_FITI_2025_SCALE, "fiti")]))).toEqual({});
    expect(countByRule(q(cw43(), { reference: FLOORS_ONLY }, [custom(CW43_SCALE, "cw43")]))).toEqual({});
  });

  it("업종 집계(prevalence)가 있는 참고 데이터로 체크리스트·OPS 를 돌린다 — 체크리스트는 누락 후보 없음, OPS 는 적힌 재해형태만 빠진다", () => {
    // 최악 가정: 누락 판정 6갈래가 전부 흔하다(0.6)
    const ALL_COMMON: ContentReference = {
      basis: "library",
      harms: [
        { harmCode: "FALL_HEIGHT", label: "떨어짐(추락)", prevalence: 0.6, severityFloor: 3 },
        { harmCode: "CAUGHT_IN", label: "끼임·말림", prevalence: 0.6, severityFloor: 2 },
        { harmCode: "ELECTRIC", label: "감전", prevalence: 0.6, severityFloor: 3 },
        { harmCode: "SLIP_TRIP", label: "넘어짐(미끄러짐·걸림)", prevalence: 0.6, severityFloor: 2 },
        { harmCode: "CUT", label: "베임·찔림", prevalence: 0.6, severityFloor: 1 },
        { harmCode: "BURN", label: "화상", prevalence: 0.6, severityFloor: 2 }
      ]
    };
    const checklistC = CASE_C_ITEMS.map((r, i) => ({ id: `k${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { hazard: r.item, controlMeasure: r.action }, scale: { riskLevel: r.result } }));
    expect(countByRule(q(checklistC, { reference: ALL_COMMON }, [builtin("checklist_v1")]))).toEqual({});
    const lab = CW10_CHECKLIST_ROWS.map((r, i) => ({ id: `l${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { hazard: r.item, controlMeasure: r.measure }, scale: { riskLevel: r.적정 ? "적정" : r.보완 ? "보완" : "해당없음" } }));
    expect(countByRule(q(lab, { reference: ALL_COMMON }, [builtin("checklist_v1")]))).toEqual({});
    const ops = CASE_C_OPS.hazards.map((h, i) => ({ id: `o${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { task: CASE_C_OPS.title, hazard: h, controlMeasure: CASE_C_OPS.rules.join(" / ") }, scale: {} }));
    const opsFound = q(ops, { reference: ALL_COMMON }, [builtin("direct_v1")]);
    expect(countByRule(opsFound)).toEqual({ "RQ-Q01": 1 });
    // OPS 에 적힌 끼임은 빠지고, 적히지 않은 5갈래가 후보로 남는다(최악 가정이라 규칙대로)
    expect(opsFound[0].message).toContain("「떨어짐(추락)」, 「감전」, 「넘어짐(미끄러짐·걸림)」, 「베임·찔림」, 「화상」");
    expect(opsFound[0].message).not.toContain("끼임");
  });

  it("등급 칸 없는 서식(체크리스트·OPS) — 업종 집계 없는 참고 데이터(중대성 하한만)로는 0건(Q01 은 이 시험에서 돌지 않는다)", () => {
    const checklistC = CASE_C_ITEMS.map((r, i) => ({ id: `k${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { hazard: r.item, controlMeasure: r.action }, scale: { riskLevel: r.result } }));
    expect(countByRule(q(checklistC, { reference: FLOORS_ONLY }, [builtin("checklist_v1")]))).toEqual({});
    const ops = CASE_C_OPS.hazards.map((h, i) => ({ id: `o${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { task: CASE_C_OPS.title, hazard: h, controlMeasure: CASE_C_OPS.rules.join(" / ") }, scale: {} }));
    expect(countByRule(q(ops, { reference: FLOORS_ONLY }, [builtin("direct_v1")]))).toEqual({});
    const lab = CW10_CHECKLIST_ROWS.map((r, i) => ({ id: `l${i}`, hazardId: null, anchorRow: 6 + i, scaleId: "s", acceptable: "unknown" as const, fields: { hazard: r.item, controlMeasure: r.measure }, scale: { riskLevel: r.적정 ? "적정" : r.보완 ? "보완" : "해당없음" } }));
    expect(countByRule(q(lab, { reference: FLOORS_ONLY }, [builtin("checklist_v1")]))).toEqual({});
  });
});

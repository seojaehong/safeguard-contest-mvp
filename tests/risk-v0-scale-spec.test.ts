import { describe, expect, it } from "vitest";

import { getScale, gradeOf, SCALE_IDS } from "@/lib/risk-v0/scale-registry";
import { applyRiskInput, axisPosition, BUILTIN_SPECS, computeLevel, gradeFor, shapeOf, specFromRow, suggestScale, validateCustomScale, viewOf, withinBoundary, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import { KOGAS_CUSTOM, kogasMatrix } from "./helpers/risk-scale-fixtures";

function customMatrix(): ScaleSpec {
  const { spec, errors } = validateCustomScale(KOGAS_CUSTOM);
  expect(errors).toEqual([]);
  return { ...spec!, key: "custom-matrix" };
}

describe("척도 명세 — 모양", () => {
  it("내장 척도 6종의 입력 모양", () => {
    const shapes = Object.fromEntries(SCALE_IDS.map((id) => [id, shapeOf(BUILTIN_SPECS[id])]));
    expect(shapes).toEqual({
      checklist_v1: "level",
      three_level_v1: "level",
      kosha_3x3_v1: "frequency_severity",
      safeclaw_5x5: "frequency_severity",
      kras_5x4: "frequency_severity",
      direct_v1: "none",
      chem_4x4: "frequency_severity"
    });
  });

  it("축 없는 이름만 등록 = 미등록, 산식만 있는 옛 등록 = 빈도·강도(검사 없음)", () => {
    expect(shapeOf({ key: "custom-1", formula: null, axes: [] })).toBe("unregistered");
    expect(shapeOf({ key: "custom-2", formula: "matrix", axes: [] })).toBe("frequency_severity");
  });
});

describe("척도 명세 — 등급은 등록부 gradeOf 와 같다", () => {
  it("kosha 3×3·safeclaw 5×5·kras 5×4 — 모든 조합에서 gradeFor = gradeOf, 구간 표시도 같은 값", () => {
    for (const id of ["kosha_3x3_v1", "safeclaw_5x5", "kras_5x4"] as const) {
      const spec = BUILTIN_SPECS[id];
      for (const l of spec.axes[0].values)
        for (const s of spec.axes[1].values) {
          const expected = gradeOf(id, { likelihood: l, severity: s }).grade;
          expect(expected).not.toBeNull();
          expect(gradeFor(spec, { likelihood: l, severity: s })).toBe(expected);
          const score = computeLevel(spec, l, s) as number;
          expect(spec.bands.find((b) => score >= b.min && score <= b.max)?.grade).toBe(expected);
        }
    }
  });

  it("3단계는 원값이 등급, 체크리스트·OPS 는 등급 없음, KRAS 5×4 는 곱·후보 구간 등급", () => {
    expect(gradeFor(BUILTIN_SPECS.three_level_v1, { level: "중" })).toBe("중");
    expect(gradeFor(BUILTIN_SPECS.checklist_v1, { level: "보완" })).toBeNull();
    expect(gradeFor(BUILTIN_SPECS.direct_v1, {})).toBeNull();
    expect(gradeFor(BUILTIN_SPECS.kras_5x4, { likelihood: 5, severity: 4 })).toBe("매우높음");
    expect(computeLevel(BUILTIN_SPECS.kras_5x4, 5, 4)).toBe(20);
  });

  it("문자로 온 값도 축 값과 글자 비교로 읽는다(「3」 = 3)", () => {
    expect(computeLevel(BUILTIN_SPECS.kosha_3x3_v1, "3", "2")).toBe(6);
    expect(gradeFor(BUILTIN_SPECS.kosha_3x3_v1, { likelihood: "3", severity: "2" })).toBe("높음");
  });
});

describe("자체 척도 — 행렬표·구간", () => {
  it("행렬표 축 방향: 가능성 5 × 중대성 3 = Ⅴ (뒤집히면 실패하는 칸)", () => {
    const spec = customMatrix();
    expect(computeLevel(spec, 5, 3)).toBe("Ⅴ");
    expect(computeLevel(spec, 3, 5)).toBeNull();
    expect(computeLevel(spec, 1, 4)).toBe("Ⅱ");
    expect(gradeFor(spec, { likelihood: 4, severity: 4 })).toBe("Ⅵ");
    expect(spec.gradeLabels.sort()).toEqual(["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ"].sort());
  });

  it("허용 경계는 참고 표시만(등급이 경계 안인지)", () => {
    const spec = customMatrix();
    expect(withinBoundary(spec, { likelihood: 1, severity: 1 })).toBe(true);
    expect(withinBoundary(spec, { likelihood: 5, severity: 4 })).toBe(false);
    expect(withinBoundary(BUILTIN_SPECS.three_level_v1, { level: "상" })).toBeNull();
  });

  it("행렬표 칸이 하나라도 비면 등록 거부", () => {
    const matrix = kogasMatrix();
    delete matrix["5"]["1"];
    const { spec, errors } = validateCustomScale({ name: "x", shape: "frequency_severity", formula: "matrix", axes: [{ values: [1, 2, 3, 4, 5] }, { values: [1, 2, 3, 4] }], matrix });
    expect(spec).toBeNull();
    expect(errors.join()).toMatch(/행렬표 칸/u);
  });

  it("곱 척도: 구간이 겹치거나 빈 점수가 있으면 거부, 다 덮으면 등록", () => {
    const axes = [{ values: [1, 2, 3, 4] }, { values: [1, 2, 3, 4] }];
    const gap = validateCustomScale({ name: "x", shape: "frequency_severity", formula: "product", axes, bands: [{ min: 1, max: 3, grade: "낮음" }, { min: 5, max: 16, grade: "높음" }] });
    expect(gap.errors.join()).toMatch(/구간에 들지 않는 점수: 4/u);
    const overlap = validateCustomScale({ name: "x", shape: "frequency_severity", formula: "product", axes, bands: [{ min: 1, max: 4, grade: "낮음" }, { min: 4, max: 16, grade: "높음" }] });
    expect(overlap.errors.join()).toMatch(/겹친다/u);
    const ok = validateCustomScale({ name: "4×4 합", shape: "frequency_severity", formula: "sum", axes, bands: [{ min: 2, max: 4, grade: "낮음" }, { min: 5, max: 8, grade: "높음" }], acceptableGrades: ["낮음"] });
    expect(ok.errors).toEqual([]);
    const spec = { ...ok.spec!, key: "custom-sum" };
    expect(computeLevel(spec, 4, 3)).toBe(7);
    expect(gradeFor(spec, { likelihood: 4, severity: 3 })).toBe("높음");
  });

  it("수준 척도(자체): 값 2~10개, 겹침 거부", () => {
    expect(validateCustomScale({ name: "4단계", shape: "level", axes: [{ values: ["매우높음", "높음", "보통", "낮음"] }] }).errors).toEqual([]);
    expect(validateCustomScale({ name: "x", shape: "level", axes: [{ values: ["상"] }] }).errors.length).toBeGreaterThan(0);
    expect(validateCustomScale({ name: "x", shape: "level", axes: [{ values: ["상", "상"] }] }).errors.join()).toMatch(/겹친다/u);
  });

  it("ra_scales 행 → 명세 → 보기", () => {
    const spec = customMatrix();
    const view = viewOf(specFromRow({ id: "s1", scale_key: spec.key, name: spec.name, method: spec.method, formula: spec.formula, axes: spec.axes, bands: spec.bands, matrix: spec.matrix, grade_labels: spec.gradeLabels, acceptable_boundary: spec.acceptableBoundary }));
    expect(view).toMatchObject({ id: "s1", shape: "frequency_severity", builtin: false });
    expect(computeLevel(view, 5, 3)).toBe("Ⅴ");
    expect(viewOf(BUILTIN_SPECS.direct_v1)).toMatchObject({ shape: "none", builtin: true });
  });
});

describe("행 입력 — 범위 검사·계산(원값 보존)", () => {
  it("빈도·강도 계산 척도: 두 축을 받으면 위험성을 서버가 계산(보낸 위험성은 무시)", () => {
    const { values, errors } = applyRiskInput(customMatrix(), { likelihood: "5", severity: 3, riskLevel: "아무거나" }, {});
    expect(errors).toEqual([]);
    expect(values).toMatchObject({ likelihood: 5, severity: 3, riskLevel: "Ⅴ" });
  });

  it("개선 후도 같은 방식(residual 키)", () => {
    const { values } = applyRiskInput(BUILTIN_SPECS.kosha_3x3_v1, { residualLikelihood: 1, residualSeverity: 2 }, { likelihood: 3, severity: 3, riskLevel: 9 });
    expect(values).toMatchObject({ likelihood: 3, severity: 3, riskLevel: 9, residualLikelihood: 1, residualSeverity: 2, residualRiskLevel: 2 });
  });

  it("범위 밖 값은 받지 않는다", () => {
    expect(applyRiskInput(BUILTIN_SPECS.kosha_3x3_v1, { likelihood: 4 }, {}).errors[0].key).toBe("likelihood");
    expect(applyRiskInput(BUILTIN_SPECS.three_level_v1, { riskLevel: "매우높음" }, {}).errors[0].key).toBe("riskLevel");
    expect(applyRiskInput(BUILTIN_SPECS.three_level_v1, { likelihood: 2 }, {}).errors[0].key).toBe("likelihood");
    expect(applyRiskInput(BUILTIN_SPECS.checklist_v1, { residualRiskLevel: "적정" }, {}).errors).toEqual([]);
  });

  it("OPS: 수준 값을 거부, 지우기(null)는 허용", () => {
    expect(applyRiskInput(BUILTIN_SPECS.direct_v1, { riskLevel: "상" }, {}).errors).toHaveLength(1);
    expect(applyRiskInput(BUILTIN_SPECS.direct_v1, { riskLevel: null }, { riskLevel: "상" })).toEqual({ values: { riskLevel: null }, errors: [] });
  });

  it("KRAS 5×4(곱): 두 축 검사 + 위험성은 서버가 계산한다(보낸 값은 무시)", () => {
    const { values, errors } = applyRiskInput(BUILTIN_SPECS.kras_5x4, { likelihood: 5, severity: 4, riskLevel: "높음" }, {});
    expect(errors).toEqual([]);
    expect(values).toEqual({ likelihood: 5, severity: 4, riskLevel: 20 });
    expect(applyRiskInput(BUILTIN_SPECS.kras_5x4, { severity: 5 }, {}).errors).toHaveLength(1);
  });

  it("미등록 척도·척도 없음은 지금처럼 원값을 그대로 받는다", () => {
    expect(applyRiskInput(null, { likelihood: "3", riskLevel: "Ⅱ" }, {}).values).toEqual({ likelihood: "3", riskLevel: "Ⅱ" });
    expect(applyRiskInput({ ...BUILTIN_SPECS.direct_v1, key: "custom-x" }, { severity: "4" }, {}).values).toEqual({ severity: "4" });
  });

  it("한 축을 지우면 계산값도 지운다 — 파일 원값이 계산값이 아니면 그대로", () => {
    const spec = customMatrix();
    expect(applyRiskInput(spec, { severity: null }, { likelihood: 5, severity: 3, riskLevel: "Ⅴ" }).values.riskLevel).toBeNull();
    expect(applyRiskInput(spec, { severity: null }, { likelihood: 5, severity: 3, riskLevel: "서식 원값" }).values.riskLevel).toBe("서식 원값");
  });
});

describe("KOSHA 위험성평가 방법 표기(산업안전포털 kras-method)", () => {
  it("3단계: 「저·중·고」도 받고 상·중·하 등급으로 읽되 원값 표기는 그대로", () => {
    const spec = BUILTIN_SPECS.three_level_v1;
    expect(gradeFor(spec, { level: "고" })).toBe("상");
    expect(gradeFor(spec, { level: "저" })).toBe("하");
    expect(gradeOf("three_level_v1", { level: "중" }).grade).toBe("중");
    expect(applyRiskInput(spec, { riskLevel: "고" }, {}).values.riskLevel).toBe("고");
    expect(applyRiskInput(spec, { riskLevel: "높음" }, {}).errors).toHaveLength(1);
  });

  it("체크리스트: ○·X·개선 필요/불필요 표기, 허용 경계(○·개선 불필요·적정)는 참고 표시", () => {
    const spec = BUILTIN_SPECS.checklist_v1;
    for (const v of ["○", "X", "개선 필요", "개선 불필요"]) expect(applyRiskInput(spec, { riskLevel: v }, {}).errors).toEqual([]);
    expect(withinBoundary(spec, { level: "○" })).toBe(true);
    expect(withinBoundary(spec, { level: "개선 불필요" })).toBe(true);
    expect(withinBoundary(spec, { level: "X" })).toBe(false);
    expect(withinBoundary(spec, { level: "개선 필요" })).toBe(false);
    expect(gradeFor(spec, { level: "○" })).toBeNull();
  });

  it("3단계: 빨강·노랑·초록도 같은 등급(상=빨강, 중=노랑, 저=초록), 원값은 그대로", () => {
    const spec = BUILTIN_SPECS.three_level_v1;
    expect(gradeFor(spec, { level: "빨강" })).toBe("상");
    expect(gradeFor(spec, { level: "노랑" })).toBe("중");
    expect(gradeFor(spec, { level: "초록" })).toBe("하");
    expect(applyRiskInput(spec, { riskLevel: "초록" }, {}).values.riskLevel).toBe("초록");
  });

  it("체크리스트: 양식 표준 적정·보완·해당없음이 앞, 적정은 허용 경계 안·보완은 밖·해당없음은 경계 없음", () => {
    const spec = BUILTIN_SPECS.checklist_v1;
    expect(spec.axes[0].values.slice(0, 3)).toEqual(["적정", "보완", "해당없음"]);
    expect(spec.axes[0].values).not.toContain("불량");
    expect(withinBoundary(spec, { level: "적정" })).toBe(true);
    expect(withinBoundary(spec, { level: "보완" })).toBe(false);
    expect(withinBoundary(spec, { level: "해당없음" })).toBeNull();
  });

  it("서식에서 척도 제안 — 위험성 칸 없음 OPS · 숫자 최댓값 3×3/5×4/5×5 · 노출 머리글 화학 · 3단계(체크 칸 포함)·체크리스트 값 · 근거 없으면 null", () => {
    const col = (target: string, samples: unknown[], header = "") => ({ target, samples, header });
    expect(suggestScale([col("field:hazard", ["합성"])])?.id).toBe("direct_v1");
    expect(suggestScale([col("scale:likelihood", [1, 3]), col("scale:severity", [2, "3"])])?.id).toBe("kosha_3x3_v1");
    expect(suggestScale([col("scale:likelihood", [5]), col("scale:severity", [4])])?.id).toBe("kras_5x4");
    expect(suggestScale([col("scale:likelihood", [5]), col("scale:severity", [5])])?.id).toBe("safeclaw_5x5");
    expect(suggestScale([col("scale:likelihood", [], "노출 수준"), col("scale:severity", [], "유해성")])?.id).toBe("chem_4x4");
    expect(suggestScale([col("scale:likelihood", [null]), col("scale:severity", [null]), col("scale:riskLevel", [null])])).toBeNull();
    expect(suggestScale([col("scale:riskLevel", ["☑□□ 상 중 하", "빨강"])])?.id).toBe("three_level_v1");
    expect(suggestScale([col("scale:riskLevel", ["적정", "보완"])])?.id).toBe("checklist_v1");
    expect(suggestScale([col("scale:riskLevel", ["Ⅲ"])])).toBeNull();
  });

  it("화학물질 4×4: 노출 수준 × 유해성 곱, 12~16 매우 높음 · 5~11 높음 · 3~4 보통 · 1~2 낮음", () => {
    const spec = BUILTIN_SPECS.chem_4x4;
    expect(computeLevel(spec, 3, 4)).toBe(12);
    const cases: [number, number, string][] = [[1, 1, "낮음"], [1, 2, "낮음"], [1, 3, "보통"], [2, 2, "보통"], [1, 4, "보통"], [4, 1, "보통"], [2, 3, "높음"], [3, 3, "높음"], [4, 3, "매우 높음"], [4, 4, "매우 높음"]];
    for (const [l, s, g] of cases) {
      expect(gradeOf("chem_4x4", { likelihood: l, severity: s }).grade).toBe(g);
      expect(gradeFor(spec, { likelihood: l, severity: s })).toBe(g);
    }
    expect(getScale("chem_4x4")?.needsVerification).toBe(false);
    // 낮음 = 허용가능, 높음 이상 = 허용불가, 보통 = 조건부(유소견자·CMR) → 경계 표시를 비운다
    expect(withinBoundary(spec, { likelihood: 1, severity: 2 })).toBe(true);
    expect(withinBoundary(spec, { likelihood: 2, severity: 2 })).toBeNull();
    expect(withinBoundary(spec, { likelihood: 2, severity: 3 })).toBe(false);
    expect(applyRiskInput(spec, { likelihood: 5 }, {}).errors).toHaveLength(1);
  });

  it("빈도·강도 곱·덧셈·행렬 — 사업장이 정한 허용 점수 상한(maxAcceptableScore)", () => {
    const axes = [{ values: [1, 2, 3] }, { values: [1, 2, 3] }];
    const bands = [{ min: 1, max: 4, grade: "낮음" }, { min: 5, max: 9, grade: "높음" }];
    const product = validateCustomScale({ name: "3×3 곱", shape: "frequency_severity", formula: "product", axes, bands, maxAcceptableScore: 4 });
    expect(product.errors).toEqual([]);
    const spec = { ...product.spec!, key: "custom-p" };
    expect(computeLevel(spec, 3, 3)).toBe(9);
    expect(withinBoundary(spec, { likelihood: 2, severity: 2 })).toBe(true);
    expect(withinBoundary(spec, { likelihood: 3, severity: 2 })).toBe(false);
    const sum = validateCustomScale({ name: "3×3 합", shape: "frequency_severity", formula: "sum", axes, bands: [{ min: 2, max: 3, grade: "낮음" }, { min: 4, max: 6, grade: "높음" }] });
    expect(computeLevel({ ...sum.spec!, key: "custom-s" }, 3, 3)).toBe(6);
    expect(validateCustomScale({ ...KOGAS_CUSTOM, maxAcceptableScore: 3 }).errors.join()).toMatch(/허용 점수 상한/u);
  });
});

describe("척도 축 상대 위치(axisPosition) — 0~1", () => {
  it("숫자 오름차순 내장 척도는 끝값 0·1, 가운데는 index/(n-1)", () => {
    for (const id of ["kosha_3x3_v1", "safeclaw_5x5", "kras_5x4"] as const) {
      const spec = BUILTIN_SPECS[id];
      const values = spec.axes.find((a) => a.key === "severity")!.values;
      expect(axisPosition(spec, "severity", values[0])).toBe(0);
      expect(axisPosition(spec, "severity", values[values.length - 1])).toBe(1);
    }
    expect(axisPosition(BUILTIN_SPECS.safeclaw_5x5, "severity", 2)).toBe(0.25);
    expect(axisPosition(BUILTIN_SPECS.kosha_3x3_v1, "severity", "2")).toBe(0.5);
  });

  it("화학물질 4×4·수준 척도·OPS·행렬표 사용자 척도·척도 밖 값은 null", () => {
    expect(axisPosition(BUILTIN_SPECS.chem_4x4, "severity", 1)).toBeNull();
    expect(axisPosition(BUILTIN_SPECS.three_level_v1, "severity", "하")).toBeNull();
    expect(axisPosition(BUILTIN_SPECS.direct_v1, "severity", 1)).toBeNull();
    expect(axisPosition(customMatrix(), "severity", customMatrix().axes[1].values[0])).toBeNull();
    expect(axisPosition(BUILTIN_SPECS.safeclaw_5x5, "severity", 9)).toBeNull();
    expect(axisPosition(BUILTIN_SPECS.safeclaw_5x5, "severity", "")).toBeNull();
  });

  it("사용자 곱 척도: 오름차순이면 값, 순서가 뒤섞이면 null", () => {
    const up = { key: "custom-p", formula: "product" as const, axes: [{ key: "likelihood" as const, label: "가", values: [1, 2, 3] }, { key: "severity" as const, label: "중", values: [1, 3, 5] }] };
    expect(axisPosition(up, "severity", 3)).toBe(0.5);
    const mixed = { ...up, axes: [up.axes[0], { ...up.axes[1], values: [5, 1, 3] }] };
    expect(axisPosition(mixed, "severity", 3)).toBeNull();
  });
});

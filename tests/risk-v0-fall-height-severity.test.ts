// US-004 — 위험요인에 2m 이상 높이의 떨어짐(추락)이 적혔는데 중대성이 척도 아래쪽 절반이면 RQ-Q08(교차시험 261128 정답지 결함 ⑤).
// 라이브러리 참고 데이터 없이(익명 체험) 돈다. 표본 문장은 교차시험 서식 모양만 본뜬 합성값이다.
import { describe, expect, it } from "vitest";
import type { QualityFinding, QualityRowInput, QualityScaleInput } from "@/lib/risk-v0/quality";
import { evaluateContentQuality, fallHeightMeters, type ContentReference } from "@/lib/risk-v0/quality-content";
import { BUILTIN_SPECS } from "@/lib/risk-v0/scale-spec";

const builtin = (id: keyof typeof BUILTIN_SPECS): QualityScaleInput => ({ id: "s", formula: BUILTIN_SPECS[id].formula, axes: BUILTIN_SPECS[id].axes, scaleKey: id });
const KRAS = builtin("kras_5x4");

function row(anchorRow: number, hazard: string, accidentType: string, l: number, s: number): QualityRowInput {
  return {
    id: `r${anchorRow}`,
    hazardId: null,
    anchorRow,
    scaleId: "s",
    acceptable: "unknown",
    fields: { hazard, accidentType, controlMeasure: "합성 대책" },
    scale: { likelihood: l, severity: s, riskLevel: l * s }
  };
}
const RACK = (s = 1) => row(19, "높이 2.5m 랙 상단에 이동식 사다리를 딛고 올라가 제품을 올림", "떨어짐(추락)", 1, s);
const PRESS = () => row(11, "높이 2m 프레스 상부에 올라가 윤활유를 보충함(점검대에 난간 없음)", "떨어짐(추락)", 3, 3);
const q08 = (rows: QualityRowInput[], scales: QualityScaleInput[] = [KRAS], reference: ContentReference | null = null) =>
  evaluateContentQuality(rows, scales, { reference }).filter((f) => f.ruleId === "RQ-Q08");
const anchors = (fs: QualityFinding[]) => fs.map((f) => (f.target.kind === "row" ? f.target.anchorRow : null));

describe("fallHeightMeters — 높이 표기와 떨어짐 낱말을 함께 읽는다", () => {
  it.each([
    ["높이 2m 작업대에서 떨어짐", "", 2],
    ["높이 2.5m 랙 상단에 올라가 제품을 올림", "떨어짐(추락)", 2.5],
    ["지상 2미터 발판 위 작업", "추락", 2],
    ["3 m 높이 비계에서 자재 운반 중 추락", "", 3],
    ["사다리 1.8m 지점에서 실족", "", 1.8]
  ])("%s / %s → %s", (hazard, accident, meters) => {
    expect(fallHeightMeters(hazard, accident)).toBe(meters);
  });

  it.each([
    ["바닥 작업 중 추락", "떨어짐"], // 높이 없음
    ["높이 2m 선반에서 물건이 떨어짐", "맞음"], // 물체가 떨어짐 — 사람 추락 아님
    ["높이 3m 랙 정리", "베임"], // 떨어짐 낱말 없음
    ["두께 200mm 철판을 옮기다 떨어짐", ""], // mm 는 높이 아님
    ["50cm 단차에서 추락", ""] // cm 는 미터 아님
  ])("%s / %s → null", (hazard, accident) => {
    expect(fallHeightMeters(hazard, accident)).toBeNull();
  });
});

describe("RQ-Q08 높이 2m 이상 떨어짐인데 중대성이 낮음", () => {
  it("2.5m 랙 1×1 행(가람정밀 19행 모양)은 잡고, 2m 중대성 3/4 행(11행 모양)은 안 잡는다", () => {
    const found = q08([PRESS(), RACK()]);
    expect(anchors(found)).toEqual([19]);
    const f = found[0];
    expect(f.level).toBe("warning");
    expect(f.basis).toEqual([]);
    expect(f.field).toBe("severity");
    expect(f.message).toMatch(/^19행: .*2\.5m.*1\/4.*확인 필요$/u);
    expect(f.message).not.toMatch(/RQ-|severity|적법|과소평가/u);
  });

  it("중대성이 척도 최대의 절반(2/4)이면 잡고, 절반 넘으면(3/4) 안 잡는다", () => {
    expect(anchors(q08([RACK(2)]))).toEqual([19]);
    expect(q08([RACK(3)])).toEqual([]);
  });

  it("2m 미만·높이 없음은 중대성 1이어도 안 잡는다", () => {
    expect(q08([row(7, "높이 1.5m 발판에서 떨어짐", "떨어짐", 1, 1)])).toEqual([]);
    expect(q08([row(8, "계단을 내려가다 떨어짐", "떨어짐", 1, 1)])).toEqual([]);
  });

  it("5×5 척도에서도 아래쪽 절반(2/5)은 잡고 3/5 는 안 잡는다", () => {
    const s55 = builtin("safeclaw_5x5");
    expect(anchors(q08([RACK(2)], [s55]))).toEqual([19]);
    expect(q08([RACK(3)], [s55])).toEqual([]);
  });

  it("척도를 모르거나 등급 낱말 척도는 건너뛴다", () => {
    expect(q08([RACK()], [])).toEqual([]);
    expect(q08([{ ...RACK(), scale: { riskLevel: "하" } }], [builtin("three_level_v1")])).toEqual([]);
  });

  it("라이브러리 경로의 RQ-Q02 가 같은 행에 나면 RQ-Q08 은 내지 않는다", () => {
    const ref: ContentReference = { basis: "library", harms: [{ harmCode: "FALL_HEIGHT", label: "떨어짐(추락)", prevalence: null, severityFloor: 3 }] };
    const all = evaluateContentQuality([RACK()], [KRAS], { reference: ref });
    expect(all.filter((f) => f.ruleId === "RQ-Q02")).toHaveLength(1);
    expect(all.filter((f) => f.ruleId === "RQ-Q08")).toEqual([]);
  });
});

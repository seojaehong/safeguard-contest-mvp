// 위험성평가 v0 척도 등록부 — 척도 ID 별로 원값을 그대로 두고, 등급 규칙이 확인된 척도만 등급을 낸다.
// 허용 가능 여부(acceptable)는 사람이 정한다. 여기서 점수로 만들지 않는다(고시 제11조②).
import { RISK_LEVEL_LABELS, riskLevelFromScores } from "@/lib/risk-labels";

export const SCALE_IDS = [
  "checklist_v1",
  "three_level_v1",
  "kosha_3x3_v1",
  "safeclaw_5x5",
  "kras_5x4",
  "direct_v1",
  "chem_4x4"
] as const;

export type ScaleId = (typeof SCALE_IDS)[number];

/** 방법별 원값. 문자열은 문자열 그대로 둔다(「높음 (6)」 을 6 으로 바꾸지 않는다). */
export type RawValues = Readonly<Record<string, unknown>>;

export type ScaleDefinition = {
  readonly id: ScaleId;
  readonly method: string;
  /** raw 에서 읽는 키. 등록부는 이 키를 읽기만 한다. */
  readonly rawKeys: readonly string[];
  /** 등급 규칙이 확인되지 않은 척도. 등급을 지어내지 않는다. */
  readonly needsVerification: boolean;
  /** 등급 구간이 공개 지침에서 옮긴 「후보」(원문 대조 전)인 척도 — 등급은 내되 후보로 표시한다 */
  readonly gradeRuleCandidate?: boolean;
  readonly numeric: boolean;
};

export type GradeResult = { grade: string | null; reason?: string };

const SCALES: Readonly<Record<ScaleId, ScaleDefinition>> = {
  checklist_v1: { id: "checklist_v1", method: "체크리스트", rawKeys: ["result"], needsVerification: false, numeric: false },
  three_level_v1: { id: "three_level_v1", method: "3단계 판단", rawKeys: ["level"], needsVerification: false, numeric: false },
  kosha_3x3_v1: { id: "kosha_3x3_v1", method: "빈도·강도 3×3", rawKeys: ["likelihood", "severity"], needsVerification: false, numeric: true },
  safeclaw_5x5: {
    id: "safeclaw_5x5",
    method: "빈도·강도 5×5",
    rawKeys: ["likelihood", "severity", "riskLevel"],
    needsVerification: false,
    numeric: true
  },
  // KRAS 5×4: 가능성(1~5) × 중대성(1~4) 곱. 등급 구간은 KOSHA GUIDE X-14-2014 표4에서 옮긴 「후보」(원문 대조 전):
  //   1~3 매우낮음 · 4~6 낮음 · 8 보통 · 9~12 약간높음 · 15 높음 · 16~20 매우높음(곱으로 7·11·13·14 는 나오지 않는다)
  kras_5x4: { id: "kras_5x4", method: "빈도·강도 5×4", rawKeys: ["likelihood", "severity"], needsVerification: false, gradeRuleCandidate: true, numeric: true },
  direct_v1: { id: "direct_v1", method: "OPS·직접 결정", rawKeys: [], needsVerification: false, numeric: false },
  // KOSHA 화학물질 위험성평가: 노출 수준(측정결과 또는 취급량·비산성/휘발성·밀폐/환기 추정, 1~4) × 유해성(노출기준, 1~4).
  // 등급 구간(KOSHA 화학물질 가이드): 12~16 매우 높음 · 5~11 높음 · 3~4 보통 · 1~2 낮음.
  chem_4x4: { id: "chem_4x4", method: "화학물질 위험성평가(노출×유해성)", rawKeys: ["likelihood", "severity"], needsVerification: false, numeric: true }
};

/** 3단계 판단법 표기 — 상·중·하 / 저·중·고 / 빨강·노랑·초록은 같은 등급으로 읽는다(원값은 그대로 둔다) */
const THREE_LEVEL_ALIASES: Readonly<Record<string, "상" | "중" | "하">> = { 상: "상", 중: "중", 하: "하", 고: "상", 저: "하", 빨강: "상", 노랑: "중", 초록: "하" };

/** 3단계 표기를 상·중·하로 읽는다. 아니면 null */
export function threeLevelGrade(value: string): "상" | "중" | "하" | null {
  return THREE_LEVEL_ALIASES[value.trim()] ?? null;
}

export function isScaleId(value: unknown): value is ScaleId {
  return typeof value === "string" && (SCALE_IDS as readonly string[]).includes(value);
}

export function getScale(id: string): ScaleDefinition | undefined {
  return isScaleId(id) ? SCALES[id] : undefined;
}

function intInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function product(raw: RawValues, max: [number, number]): { score: number } | { reason: string } {
  const { likelihood, severity } = raw;
  if (!intInRange(likelihood, 1, max[0])) return { reason: `가능성 값이 1~${max[0]} 정수가 아님` };
  if (!intInRange(severity, 1, max[1])) return { reason: `중대성 값이 1~${max[1]} 정수가 아님` };
  return { score: likelihood * severity };
}

/** 척도 규칙으로 등급을 낸다. raw 는 읽기만 하고, 반환값에 acceptable 은 없다. */
export function gradeOf(scaleId: string, raw: RawValues): GradeResult {
  const scale = getScale(scaleId);
  if (!scale) return { grade: null, reason: "등록되지 않은 척도" };
  if (scale.needsVerification) return { grade: null, reason: "등급 규칙 미검증 척도 — 원값만 보존" };

  switch (scale.id) {
    case "checklist_v1":
      return { grade: null, reason: "체크리스트는 등급 없음(원값이 결과)" };
    case "direct_v1":
      return { grade: null, reason: "직접 결정은 등급 없음(허용 가능 여부만)" };
    case "three_level_v1": {
      // 원장(scale-spec PHASE_KEYS)은 위험성 칸을 riskLevel 로 둔다 — level 이 없으면 riskLevel 을 읽는다(level 우선)
      const value = typeof raw.level === "string" ? raw.level : raw.riskLevel;
      const level = typeof value === "string" ? THREE_LEVEL_ALIASES[value.trim()] : undefined;
      return level ? { grade: level } : { grade: null, reason: "3단계 원값이 상·중·하(저·중·고·빨강·노랑·초록)가 아님" };
    }
    case "kosha_3x3_v1": {
      const result = product(raw, [3, 3]);
      if ("reason" in result) return { grade: null, reason: result.reason };
      if (result.score >= 6) return { grade: "높음" };
      if (result.score >= 3) return { grade: "보통" };
      return { grade: "낮음" };
    }
    case "chem_4x4": {
      const result = product(raw, [4, 4]);
      if ("reason" in result) return { grade: null, reason: result.reason };
      if (result.score >= 12) return { grade: "매우 높음" };
      if (result.score >= 5) return { grade: "높음" };
      if (result.score >= 3) return { grade: "보통" };
      return { grade: "낮음" };
    }
    case "kras_5x4": {
      // 구간 후보 — KOSHA GUIDE X-14-2014 표4(원문 대조 전). scale-spec BUILTIN_SPECS.kras_5x4.bands 와 같은 값(시험이 고정)
      const result = product(raw, [5, 4]);
      if ("reason" in result) return { grade: null, reason: result.reason };
      if (result.score >= 16) return { grade: "매우높음" };
      if (result.score >= 15) return { grade: "높음" };
      if (result.score >= 9) return { grade: "약간높음" };
      if (result.score >= 8) return { grade: "보통" };
      if (result.score >= 4) return { grade: "낮음" };
      return { grade: "매우낮음" };
    }
    case "safeclaw_5x5": {
      // 기존 생성기 규칙(lib/risk-labels.ts riskLevelFromScores)을 그대로 쓴다.
      const result = product(raw, [5, 5]);
      if ("reason" in result) return { grade: null, reason: result.reason };
      return { grade: RISK_LEVEL_LABELS[riskLevelFromScores(raw.likelihood as number, raw.severity as number)] };
    }
    default:
      return { grade: null, reason: "등급 규칙 없음" };
  }
}

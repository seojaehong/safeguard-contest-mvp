// 척도 명세 — 회차 척도(ra_scales 한 행)를 「입력 모양 · 허용 값 · 계산 · 등급」으로 읽는 순수 모듈.
// 화면(행별 입력칸)·서버(범위 검사·계산)·품질 점검(공란 규칙 면제)이 모두 이것을 쓴다.
//   · 내장 척도는 ra_scales 에 scale_key = 등록부 id 로 실체화한다. 등급은 등록부 gradeOf 를 그대로 부른다.
//   · 자체 척도는 축 값·산식(곱/합/행렬표)·구간·허용 경계를 사용자가 등록한다. 등급은 구간 또는 행렬표에서.
//   · 원값은 서식 표기 그대로 둔다. 빈도·강도 계산 척도만 위험성 칸(riskLevel)을 서버가 계산해 채운다
//     (곱·합 = 점수, 행렬표 = 표의 글자). 허용 가능 여부는 여기서 정하지 않는다(사람이 정한다 — FR-06).
import { gradeOf, isScaleId, threeLevelGrade, type ScaleId } from "@/lib/risk-v0/scale-registry";
import { readCheckbox } from "@/lib/risk-v0/checkbox-notation";

export type ScaleFormula = "product" | "sum" | "matrix";
/** 빈도·강도(두 축) · 수준 하나를 고름(3단계·체크리스트 등) · 수준 칸 없음(핵심요인 기술법) · 미등록(원값만) */
export type ScaleShape = "frequency_severity" | "level" | "none" | "unregistered";
export type ScaleValue = string | number;
export type ScaleAxisSpec = { key: "likelihood" | "severity" | "riskLevel"; label: string; values: ScaleValue[] };
export type GradeManagement = { grade: string; deadline: string; work: string; approver: string };
export type ScaleBoundary = { acceptableGrades?: string[]; maxAcceptableScore?: number; conditionalGrades?: string[]; management?: GradeManagement[] };
export type ScaleBand = { min: number; max: number; grade: string };

/** ra_scales 한 행을 화면·서버가 같이 쓰는 모양으로 */
export type ScaleSpec = {
  id?: string;
  key: string;
  name: string;
  method: string;
  formula: ScaleFormula | null;
  axes: ScaleAxisSpec[];
  bands: ScaleBand[];
  /** 행렬표: matrix[가능성 값][중대성 값] = 등급 글자 */
  matrix: Record<string, Record<string, string>> | null;
  gradeLabels: string[];
  /** conditionalGrades = 허용 가능 여부가 조건에 달린 등급(경계 표시를 비운다 — 사람이 판단) */
  acceptableBoundary: ScaleBoundary | null;
};

export type ScaleView = ScaleSpec & { shape: ScaleShape; builtin: boolean; note: string };

/** 개선 전·개선 후 원값 키 */
export const PHASE_KEYS = {
  before: { likelihood: "likelihood", severity: "severity", level: "riskLevel" },
  after: { likelihood: "residualLikelihood", severity: "residualSeverity", level: "residualRiskLevel" }
} as const;
export type Phase = keyof typeof PHASE_KEYS;
export type PhaseRaw = { likelihood?: unknown; severity?: unknown; level?: unknown };

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const LIKELIHOOD = (n: number): ScaleAxisSpec => ({ key: "likelihood", label: "가능성(빈도)", values: range(n) });
const SEVERITY = (n: number): ScaleAxisSpec => ({ key: "severity", label: "중대성(강도)", values: range(n) });
const base: Pick<ScaleSpec, "bands" | "matrix" | "gradeLabels" | "acceptableBoundary"> = { bands: [], matrix: null, gradeLabels: [], acceptableBoundary: null };

/** 내장 척도 — 등급 규칙은 scale-registry.ts(gradeOf)가 정본이다. 구간은 그 규칙을 화면에 보이려고 적은 것(시험이 일치를 고정). */
export const BUILTIN_SPECS: Readonly<Record<ScaleId, ScaleSpec>> = {
  // KOSHA 3단계: 상·중·하 / 저·중·고 / 빨강·노랑·초록(상=빨강, 중=노랑, 저=초록) — 등급은 상·중·하로 읽고 원값 표기는 그대로.
  // 기록 양식의 체크 칸 표기(☑□□ 상 중 하)는 읽을 때 체크된 낱말로, 내려받기 때 원래 모양으로 쓴다(checkbox-notation.ts)
  three_level_v1: { ...base, key: "three_level_v1", name: "위험성 수준 3단계(상·중·하 / 저·중·고 / 빨강·노랑·초록)", method: "3단계 판단법", formula: null, axes: [{ key: "riskLevel", label: "위험성 수준", values: ["상", "중", "하", "고", "저", "빨강", "노랑", "초록"] }], gradeLabels: ["상", "중", "하"] },
  // KOSHA 체크리스트 양식: 적정(위험이 무시할 수준이거나 적절히 관리) · 보완(개선 필요 → 개선대책·완료일·담당자) · 해당없음. ○·X 표기도 받는다.
  // 「적합·부적합」 표기(천장크레인 견본 사례 C 등)도 같은 척도로 받는다 — 적합 = 적정, 부적합 = 보완 자리
  // 허용 경계는 참고 표시(허용 가능 여부는 사람이 고른다)
  // MOEL guide pp. 36–37: keep the original checklist notation.
  checklist_v1: {
    ...base,
    key: "checklist_v1",
    name: "체크리스트(적정·미흡 / O·X / 보완·해당없음 / 적합·부적합 / ○·X)",
    method: "체크리스트법",
    formula: null,
    axes: [{ key: "riskLevel", label: "점검 결과", values: ["적정", "보완", "해당없음", "적합", "부적합", "○", "X", "O", "미흡", "개선 불필요", "개선 필요"] }],
    acceptableBoundary: { acceptableGrades: ["적정", "적합", "○", "O", "개선 불필요"], conditionalGrades: ["해당없음"] }
  },
  // KRAS 3×3: 가능성 상(3)·중(2)·하(1) × 중대성 대(3)·중(2)·소(1). 1~2 낮음 · 3~4 보통 · 6~9 높음. 허용 경계는 사업장이 정한다
  kosha_3x3_v1: {
    ...base,
    key: "kosha_3x3_v1",
    name: "빈도·강도 3×3(KRAS, 곱)",
    method: "빈도·강도법",
    formula: "product",
    axes: [
      { key: "likelihood", label: "가능성(빈도) 상3·중2·하1", values: range(3) },
      { key: "severity", label: "중대성(강도) 대3·중2·소1", values: range(3) }
    ],
    bands: [
      { min: 1, max: 2, grade: "낮음" },
      { min: 3, max: 5, grade: "보통" },
      { min: 6, max: 9, grade: "높음" }
    ],
    gradeLabels: ["낮음", "보통", "높음"]
  },
  safeclaw_5x5: {
    ...base,
    key: "safeclaw_5x5",
    name: "빈도·강도 5×5(곱)",
    method: "빈도·강도법",
    formula: "product",
    axes: [LIKELIHOOD(5), SEVERITY(5)],
    bands: [
      { min: 1, max: 4, grade: "하" },
      { min: 5, max: 9, grade: "중" },
      { min: 10, max: 25, grade: "상" }
    ],
    gradeLabels: ["하", "중", "상"]
  },
  // KRAS 5×4(곱). 구간은 KOSHA GUIDE X-14-2014 표4에서 옮긴 「후보」(원문 대조 전 — 등록부 gradeRuleCandidate).
  // 허용 경계도 같은 표의 후보를 참고 표시로 둔다: 매우낮음·낮음 허용, 보통(8)은 조건부라 경계 표시를 비운다(사람이 판단)
  kras_5x4: {
    ...base,
    key: "kras_5x4",
    name: "빈도·강도 5×4(KRAS, 곱 — 등급 구간 후보)",
    method: "빈도·강도법",
    formula: "product",
    axes: [LIKELIHOOD(5), SEVERITY(4)],
    bands: [
      { min: 1, max: 3, grade: "매우낮음" },
      { min: 4, max: 6, grade: "낮음" },
      { min: 8, max: 8, grade: "보통" },
      { min: 9, max: 12, grade: "약간높음" },
      { min: 15, max: 15, grade: "높음" },
      { min: 16, max: 20, grade: "매우높음" }
    ],
    gradeLabels: ["매우낮음", "낮음", "보통", "약간높음", "높음", "매우높음"],
    acceptableBoundary: { acceptableGrades: ["매우낮음", "낮음"], conditionalGrades: ["보통"] }
  },
  direct_v1: { ...base, key: "direct_v1", name: "핵심요인 기술법(OPS)", method: "핵심요인 기술법", formula: null, axes: [] },
  // KOSHA 화학물질: 위험성 = 노출 수준(작업환경측정결과, 없으면 하루 취급량·비산성/휘발성·밀폐/환기로 추정, 1~4) × 유해성(노출기준, 1~4).
  // 구간: 12~16 매우 높음(허용불가) · 5~11 높음(허용불가) · 3~4 보통(허용 가능 또는 허용 불가능*) · 1~2 낮음(허용가능).
  // * 위험성 4 중 직업병 유소견자 발생(노출수준 4) 또는 CMR 물질(유해성 4)이면 허용 불가 — 그래서 보통은 경계 표시를 비우고 사람이 판단한다
  chem_4x4: {
    ...base,
    key: "chem_4x4",
    name: "화학물질 4×4(노출 수준 × 유해성)",
    method: "화학물질 위험성평가",
    formula: "product",
    axes: [
      { key: "likelihood", label: "노출 수준(측정결과·추정)", values: range(4) },
      { key: "severity", label: "유해성(노출기준)", values: range(4) }
    ],
    bands: [
      { min: 1, max: 2, grade: "낮음" },
      { min: 3, max: 4, grade: "보통" },
      { min: 5, max: 11, grade: "높음" },
      { min: 12, max: 16, grade: "매우 높음" }
    ],
    gradeLabels: ["낮음", "보통", "높음", "매우 높음"],
    acceptableBoundary: { acceptableGrades: ["낮음"], conditionalGrades: ["보통"] }
  }
};

const axisOf = (spec: Pick<ScaleSpec, "axes">, key: ScaleAxisSpec["key"]) => spec.axes.find((a) => a.key === key);

export function shapeOf(spec: Pick<ScaleSpec, "key" | "formula" | "axes">): ScaleShape {
  if (spec.key === "direct_v1") return "none";
  if (axisOf(spec, "likelihood")?.values.length && axisOf(spec, "severity")?.values.length) return "frequency_severity";
  if (axisOf(spec, "riskLevel")?.values.length) return "level";
  // 축 값 없이 산식만 적힌 옛 등록 — 등록된 척도로 보되 범위 검사·계산은 하지 않는다
  if (spec.formula !== null) return "frequency_severity";
  return "unregistered";
}

/** 빈도·강도 척도 중 위험성 칸을 계산하는 것(곱·합·행렬표 + 두 축 값) */
export function computes(spec: ScaleSpec): boolean {
  return shapeOf(spec) === "frequency_severity" && spec.formula !== null && Boolean(axisOf(spec, "likelihood")?.values.length);
}

/**
 * 축 값의 상대 위치 0~1(= 순번/(개수-1)). 숫자 축이 곱·합 산식이고 값이 엄격한 오름차순일 때만 낸다(내장 3×3·5×5·5×4, 사용자 곱·합 척도).
 * 행렬표·글자 축·순서가 뒤섞인 사용자 척도는 방향을 알 수 없어 null(validateCustomScale 이 축 순서를 강제하지 않는다).
 * 화학물질 4×4(유해성 축)·수준만 있는 척도·OPS·척도 밖 값도 null.
 */
export function axisPosition(spec: Pick<ScaleSpec, "key" | "formula" | "axes">, axis: "likelihood" | "severity", value: unknown): number | null {
  if (spec.key === "chem_4x4" || (spec.formula !== "product" && spec.formula !== "sum") || shapeOf(spec) !== "frequency_severity") return null;
  const values = axisOf(spec, axis)?.values ?? [];
  const numbers = values.map((v) => (typeof v === "number" ? v : Number(String(v).trim())));
  if (numbers.length < 2 || numbers.some((n, i) => !Number.isFinite(n) || (i > 0 && n <= numbers[i - 1]))) return null;
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const index = numbers.indexOf(Number(String(value).trim()));
  return index < 0 ? null : index / (numbers.length - 1);
}

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();
const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";

/** 축 값 목록에서 입력과 같은 값(글자 비교)을 찾아 척도의 원래 자료형으로 돌려준다. 없으면 undefined */
export function pickValue(axis: ScaleAxisSpec | undefined, input: unknown): ScaleValue | undefined {
  return axis?.values.find((v) => same(v, input));
}

function asNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(n) ? n : null;
}

/** 위험성 칸 계산 — 곱·합은 점수, 행렬표는 표의 글자. 계산할 수 없으면 null */
export function computeLevel(spec: ScaleSpec, likelihood: unknown, severity: unknown): ScaleValue | null {
  if (!computes(spec)) return null;
  const l = pickValue(axisOf(spec, "likelihood"), likelihood);
  const s = pickValue(axisOf(spec, "severity"), severity);
  if (l === undefined || s === undefined) return null;
  if (spec.formula === "matrix") return spec.matrix?.[String(l)]?.[String(s)] ?? null;
  const ln = asNumber(l);
  const sn = asNumber(s);
  if (ln === null || sn === null) return null;
  return spec.formula === "product" ? ln * sn : ln + sn;
}

/** 등급 — 내장 척도는 등록부 gradeOf, 자체 척도는 구간·행렬표·수준 값 */
export function gradeFor(spec: ScaleSpec, raw: PhaseRaw): string | null {
  const shape = shapeOf(spec);
  if (isScaleId(spec.key)) {
    if (shape === "level") return spec.key === "three_level_v1" ? gradeOf(spec.key, { level: raw.level }).grade : null;
    const l = pickValue(axisOf(spec, "likelihood"), raw.likelihood);
    const s = pickValue(axisOf(spec, "severity"), raw.severity);
    return gradeOf(spec.key, { likelihood: l, severity: s }).grade;
  }
  if (shape === "level") return pickValue(axisOf(spec, "riskLevel"), raw.level) !== undefined ? String(raw.level).trim() : null;
  if (shape !== "frequency_severity" || !computes(spec)) return null;
  const value = computeLevel(spec, raw.likelihood, raw.severity);
  if (value === null) return null;
  if (spec.formula === "matrix") return String(value);
  const score = Number(value);
  return spec.bands.find((b) => score >= b.min && score <= b.max)?.grade ?? null;
}

/**
 * 점수와 등급을 함께 — 「6 상(B)」처럼 둘을 한 칸에 적는 서식과 견줄 때 쓴다.
 * 점수 = 두 축 값의 곱(합 척도는 합). 행렬표도 축 값이 숫자면 곱을 낸다(위험성 칸 computeLevel 은 표의 글자 그대로).
 */
export function scoreAndGrade(spec: ScaleSpec, likelihood: unknown, severity: unknown): { score: number | null; grade: string | null } {
  const grade = gradeFor(spec, { likelihood, severity });
  if (!computes(spec)) return { score: null, grade };
  const lv = pickValue(axisOf(spec, "likelihood"), likelihood);
  const sv = pickValue(axisOf(spec, "severity"), severity);
  const l = lv === undefined ? null : asNumber(lv);
  const s = sv === undefined ? null : asNumber(sv);
  if (l === null || s === null) return { score: null, grade };
  return { score: spec.formula === "sum" ? l + s : l * s, grade };
}

/** 허용 경계 안인지(참고 표시용). 경계가 없거나 판단할 수 없으면 null — 허용 가능 여부를 정하지 않는다 */
export function withinBoundary(spec: ScaleSpec, raw: PhaseRaw): boolean | null {
  const boundary = spec.acceptableBoundary;
  if (!boundary) return null;
  const grade = shapeOf(spec) === "level" && !blank(raw.level) ? String(raw.level).trim() : gradeFor(spec, raw);
  if (grade !== null && boundary.conditionalGrades?.includes(grade)) return null;
  if (boundary.acceptableGrades?.length && grade !== null) return boundary.acceptableGrades.includes(grade);
  if (typeof boundary.maxAcceptableScore === "number" && computes(spec) && spec.formula !== "matrix") {
    const value = computeLevel(spec, raw.likelihood, raw.severity);
    return value === null ? null : Number(value) <= boundary.maxAcceptableScore;
  }
  return null;
}

// ── 행 입력 검사 · 계산 ─────────────────────────────────────

export type RiskInputError = { key: string; message: string };

/**
 * 행별 위험성 입력을 척도로 검사하고 저장할 원값을 낸다.
 *   input = 클라이언트가 보낸 척도 칸(바뀐 것만), current = 지금 원값.
 *   · 수준 칸 없음(OPS): 위험성 값이 오면 거부(지우는 null 만 허용).
 *   · 수준 고름: 수준 키만, 값 목록 안에서만.
 *   · 빈도·강도: 두 축 값 목록 안에서만. 계산 척도면 위험성 칸은 서버가 계산한다(보낸 값이 계산값과 다르면 written 으로 돌려준다).
 *     개선 후 두 축이 비었는데 개선 후 위험성만 오면 그 값을 그대로 둔다(B사 재평가 「중(D)」 — 계산 못 한 사실은 품질 점검이 알린다).
 *     계산하지 않는 척도(5×4 KRAS 등)는 위험성 칸을 글자로 받는다.
 *   · 미등록 척도: 지금처럼 원값을 그대로 받는다(검사 없음).
 */
export function applyRiskInput(
  spec: ScaleSpec | null,
  input: Record<string, unknown>,
  current: Record<string, unknown>
): { values: Record<string, unknown>; errors: RiskInputError[]; written?: Record<string, unknown> } {
  const values: Record<string, unknown> = { ...current };
  const errors: RiskInputError[] = [];
  const written: Record<string, unknown> = {};
  const shape = spec ? shapeOf(spec) : "unregistered";
  const norm = (v: unknown) => (v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? null : typeof v === "number" ? v : String(v).trim());

  if (!spec || shape === "unregistered" || (shape === "frequency_severity" && !axisOf(spec, "likelihood"))) {
    for (const [key, value] of Object.entries(input)) values[key] = value === null || typeof value === "number" || typeof value === "string" ? value : String(value);
    return { values, errors };
  }

  for (const phase of ["before", "after"] as const) {
    const keys = PHASE_KEYS[phase];
    const touched = [keys.likelihood, keys.severity, keys.level].filter((k) => k in input);
    if (touched.length === 0) continue;
    const word = phase === "before" ? "위험성" : "개선 후 위험성";

    if (shape === "none") {
      for (const key of touched) if (norm(input[key]) !== null) errors.push({ key, message: `${spec.name}은(는) ${word} 수준 칸이 없다(개선대책 여부로 판단)` });
      for (const key of touched) values[key] = null;
      continue;
    }
    if (shape === "level") {
      for (const key of [keys.likelihood, keys.severity]) if (key in input && norm(input[key]) !== null) errors.push({ key, message: `${spec.name}은(는) 가능성·중대성 칸이 없다` });
      if (keys.level in input) {
        const value = norm(input[keys.level]);
        const picked = value === null ? null : pickValue(axisOf(spec, "riskLevel"), value);
        if (picked === undefined) errors.push({ key: keys.level, message: `${word} 「${String(value)}」은(는) 척도 값(${axisOf(spec, "riskLevel")!.values.join("·")}) 밖이다` });
        else values[keys.level] = picked;
      }
      continue;
    }
    // 빈도·강도
    for (const [key, axisKey] of [[keys.likelihood, "likelihood"], [keys.severity, "severity"]] as const) {
      if (!(key in input)) continue;
      const value = norm(input[key]);
      const axis = axisOf(spec, axisKey)!;
      const picked = value === null ? null : pickValue(axis, value);
      if (picked === undefined) errors.push({ key, message: `${axis.label} 「${String(value)}」은(는) 척도 값(${axis.values.join("·")}) 밖이다` });
      else values[key] = picked;
    }
    if (computes(spec)) {
      const sent = keys.level in input ? norm(input[keys.level]) : null;
      // 개선 후 축이 비었는데 개선 후 위험성(등급·점수)만 왔으면 적힌 값을 그대로 둔다 — 계산하지 못한 사실은 품질 점검(RQ-R11)이 알린다
      if (phase === "after" && sent !== null && blank(values[keys.likelihood]) && blank(values[keys.severity])) {
        if (String(sent).length > 40) errors.push({ key: keys.level, message: `${word} 칸은 40자 이하` });
        else values[keys.level] = sent;
        continue;
      }
      // 계산 척도의 위험성 칸은 서버 계산값이다. 계산값과 다른 서식 값은 버리지 않고 written 으로 돌려준다(불일치는 품질 점검 RQ-R12)
      if (sent !== null) {
        const level = computeLevel(spec, values[keys.likelihood], values[keys.severity]);
        if (!same(sent, level)) written[keys.level] = sent;
      }
      if (touched.some((k) => k !== keys.level)) {
        const level = computeLevel(spec, values[keys.likelihood], values[keys.severity]);
        // 두 축이 다 차야 계산한다. 한 축을 지우면 계산값도 지운다(파일 원값이 계산값이 아니었으면 그대로 둔다)
        if (level !== null) values[keys.level] = level;
        else if (blank(values[keys.likelihood]) || blank(values[keys.severity])) {
          const previous = computeLevel(spec, current[keys.likelihood], current[keys.severity]);
          if (previous !== null && same(previous, current[keys.level])) values[keys.level] = null;
        }
      }
    } else if (keys.level in input) {
      const value = norm(input[keys.level]);
      if (value !== null && String(value).length > 40) errors.push({ key: keys.level, message: `${word} 칸은 40자 이하` });
      else values[keys.level] = value;
    }
  }
  return Object.keys(written).length ? { values, errors, written } : { values, errors };
}

// ── 자체 척도 등록 검사 ─────────────────────────────────────

export type CustomScaleInput = {
  name?: unknown;
  shape?: unknown;
  formula?: unknown;
  axes?: unknown;
  bands?: unknown;
  matrix?: unknown;
  acceptableGrades?: unknown;
  /** 조건부 허용 등급(예: 8점 보통) — 허용 경계 표시를 비우고 사람이 판단한다. 등급 글자 중에서, 허용 등급과 겹치지 않게 */
  conditionalGrades?: unknown;
  /** 곱·합 척도: 이 점수 이하를 허용 가능으로(사업장이 정한다, 참고 표시) */
  maxAcceptableScore?: unknown;
};

function gradeList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((g) => String(g ?? "").trim()).filter(Boolean) : [];
}

/** 조건부 허용 등급 검사 — 등급 글자 중에서, 허용 등급과 겹치지 않게 */
function conditionalErrors(conditional: string[], acceptable: string[], grades: string[]): string[] {
  const errors: string[] = [];
  if (conditional.some((g) => !grades.includes(g))) errors.push("조건부 허용 등급은 등급 글자 중에서 고른다");
  if (conditional.some((g) => acceptable.includes(g))) errors.push("조건부 허용 등급은 허용 등급과 겹치지 않게 고른다");
  return errors;
}

function valuesOf(raw: unknown, numeric: boolean): ScaleValue[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ScaleValue[] = [];
  for (const v of raw) {
    const text = String(v ?? "").trim();
    if (!text || text.length > 20) return null;
    if (numeric) {
      const n = Number(text);
      if (!Number.isInteger(n) || n < 0 || n > 100) return null;
      out.push(n);
    } else out.push(/^-?\d+$/u.test(text) ? Number(text) : text);
  }
  return out;
}

/** 사용자가 등록하는 자체 척도를 검사해 ra_scales 에 넣을 명세로. 오류가 있으면 errors 에 */
export function validateCustomScale(input: CustomScaleInput): { spec: Omit<ScaleSpec, "key" | "id"> | null; errors: string[] } {
  const errors: string[] = [];
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 60) errors.push("척도 이름은 1~60자");
  const shape = input.shape;
  const axesIn = Array.isArray(input.axes) ? (input.axes as Record<string, unknown>[]) : [];
  const acceptable = gradeList(input.acceptableGrades);
  const conditional = gradeList(input.conditionalGrades);

  if (shape === "level") {
    const values = valuesOf(axesIn[0]?.values, false);
    const label = String(axesIn[0]?.label ?? "").trim() || "위험성 수준";
    if (!values || values.length < 2 || values.length > 10) errors.push("수준 값은 2~10개(각 20자 이하)");
    else if (new Set(values.map(String)).size !== values.length) errors.push("수준 값이 겹친다");
    const grades = (values ?? []).map(String);
    if (acceptable.some((g) => !grades.includes(g))) errors.push("허용 경계는 수준 값 중에서 고른다");
    errors.push(...conditionalErrors(conditional, acceptable, grades));
    if (errors.length) return { spec: null, errors };
    const levelBoundary = acceptable.length || conditional.length ? { ...(acceptable.length ? { acceptableGrades: acceptable } : {}), ...(conditional.length ? { conditionalGrades: conditional } : {}) } : null;
    return {
      spec: { name, method: "위험성 수준 판단(자체 척도)", formula: null, axes: [{ key: "riskLevel", label: label.slice(0, 30), values: values! }], bands: [], matrix: null, gradeLabels: grades, acceptableBoundary: levelBoundary },
      errors
    };
  }
  if (shape !== "frequency_severity") return { spec: null, errors: [...errors, "척도 모양은 빈도·강도 또는 수준 고르기"] };

  const formula = input.formula;
  if (formula !== "product" && formula !== "sum" && formula !== "matrix") errors.push("산식은 곱·합·행렬표 중 하나");
  const numeric = formula === "product" || formula === "sum";
  const axes: ScaleAxisSpec[] = [];
  for (const [i, key] of (["likelihood", "severity"] as const).entries()) {
    const values = valuesOf(axesIn[i]?.values, numeric);
    const label = String(axesIn[i]?.label ?? "").trim() || (key === "likelihood" ? "가능성(빈도)" : "중대성(강도)");
    if (!values || values.length < 2 || values.length > 10) errors.push(`${label} 값은 2~10개${numeric ? "(0~100 정수)" : "(각 20자 이하)"}`);
    else if (new Set(values.map(String)).size !== values.length) errors.push(`${label} 값이 겹친다`);
    else axes.push({ key, label: label.slice(0, 30), values });
  }
  if (errors.length) return { spec: null, errors };

  let bands: ScaleBand[] = [];
  let matrix: Record<string, Record<string, string>> | null = null;
  let gradeLabels: string[] = [];
  if (formula === "matrix") {
    const raw = typeof input.matrix === "object" && input.matrix !== null ? (input.matrix as Record<string, Record<string, unknown>>) : {};
    matrix = {};
    for (const l of axes[0].values) {
      matrix[String(l)] = {};
      for (const s of axes[1].values) {
        const cell = String(raw[String(l)]?.[String(s)] ?? "").trim();
        if (!cell || cell.length > 20) {
          errors.push(`행렬표 칸(${axes[0].label} ${l} × ${axes[1].label} ${s})이 비었거나 20자 초과`);
          continue;
        }
        matrix[String(l)][String(s)] = cell;
        if (!gradeLabels.includes(cell)) gradeLabels.push(cell);
      }
    }
  } else {
    const rawBands = Array.isArray(input.bands) ? (input.bands as Record<string, unknown>[]) : [];
    bands = rawBands.map((b) => ({ min: Number(b.min), max: Number(b.max), grade: String(b.grade ?? "").trim() }));
    if (bands.length === 0) errors.push("등급 구간을 하나 이상 적는다(예: 1-2 낮음)");
    for (const b of bands) {
      if (!Number.isInteger(b.min) || !Number.isInteger(b.max) || b.min > b.max) errors.push(`구간 ${b.min}-${b.max} 이 바르지 않다`);
      if (!b.grade || b.grade.length > 20) errors.push("구간 등급 글자는 1~20자");
    }
    const sorted = [...bands].sort((a, b) => a.min - b.min);
    for (let i = 1; i < sorted.length; i++) if (sorted[i].min <= sorted[i - 1].max) errors.push(`구간 ${sorted[i - 1].min}-${sorted[i - 1].max} 과 ${sorted[i].min}-${sorted[i].max} 이 겹친다`);
    if (errors.length === 0) {
      // 나올 수 있는 점수는 모두 어느 구간에 들어가야 한다(등급이 비는 칸이 없게)
      const scores = new Set<number>();
      for (const l of axes[0].values) for (const s of axes[1].values) scores.add(formula === "product" ? Number(l) * Number(s) : Number(l) + Number(s));
      const missing = [...scores].sort((a, b) => a - b).filter((score) => !bands.some((b) => score >= b.min && score <= b.max));
      if (missing.length) errors.push(`구간에 들지 않는 점수: ${missing.join(", ")}`);
    }
    gradeLabels = [...new Set(sorted.map((b) => b.grade))];
  }
  if (acceptable.some((g) => !gradeLabels.includes(g))) errors.push("허용 경계는 등급 글자 중에서 고른다");
  errors.push(...conditionalErrors(conditional, acceptable, gradeLabels));
  const maxScore = input.maxAcceptableScore;
  const hasMax = maxScore !== undefined && maxScore !== null && maxScore !== "";
  if (hasMax && (formula === "matrix" || !Number.isInteger(Number(maxScore)))) errors.push("허용 점수 상한은 곱·합 척도의 정수");
  if (errors.length) return { spec: null, errors };
  const boundary =
    acceptable.length || hasMax || conditional.length
      ? { ...(acceptable.length ? { acceptableGrades: acceptable } : {}), ...(conditional.length ? { conditionalGrades: conditional } : {}), ...(hasMax ? { maxAcceptableScore: Number(maxScore) } : {}) }
      : null;
  return {
    spec: { name, method: "빈도·강도법(자체 척도)", formula: formula as ScaleFormula, axes, bands, matrix, gradeLabels, acceptableBoundary: boundary },
    errors
  };
}

// ── ra_scales 행 ↔ 명세 ─────────────────────────────────────

export type ScaleRowLike = {
  id: string;
  scale_key: string;
  name: string;
  method?: string | null;
  formula: ScaleFormula | null;
  axes: unknown;
  bands?: unknown;
  matrix?: unknown;
  grade_labels?: string[] | null;
  acceptable_boundary?: unknown;
};

function axesFrom(raw: unknown): ScaleAxisSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is Record<string, unknown> => typeof a === "object" && a !== null)
    .filter((a) => a.key === "likelihood" || a.key === "severity" || a.key === "riskLevel")
    .map((a) => ({ key: a.key as ScaleAxisSpec["key"], label: String(a.label ?? a.key), values: Array.isArray(a.values) ? (a.values as ScaleValue[]) : [] }));
}

export function specFromRow(row: ScaleRowLike): ScaleSpec {
  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const axes = axesFrom(row.axes);
  const boundary = isRecord(row.acceptable_boundary) ? (row.acceptable_boundary as ScaleSpec["acceptableBoundary"]) : null;
  // 안내서 36~37쪽 — 이전 판 내장 체크리스트(값이 모두 내장 값)만 O·미흡 표기를 더 받는다.
  // 허용 경계는 사람이 정한 것이라 넓히지 않는다(O 는 경계에 넣기 전까지 허용으로 보지 않는다)
  if (row.scale_key === "checklist_v1") {
    const level = axes.find(axis => axis.key === "riskLevel");
    if (level && level.values.length > 0 && level.values.every(v => CHECKLIST_WORDS.has(String(v)))) {
      level.values = [...new Set([...level.values, "O", "미흡"])];
    }
  }
  return {
    id: row.id,
    key: row.scale_key,
    name: row.name,
    method: row.method ?? "",
    formula: row.formula,
    axes,
    bands: Array.isArray(row.bands) ? (row.bands as ScaleBand[]) : [],
    matrix: isRecord(row.matrix) ? (row.matrix as Record<string, Record<string, string>>) : null,
    gradeLabels: row.grade_labels ?? [],
    acceptableBoundary: boundary
  };
}

/** 이 회차 행에 가장 많이 걸린 척도 id(제안값) */
export function dominantScaleId(rows: readonly { scale_id: string | null }[]): string | null {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.scale_id) counts.set(r.scale_id, (counts.get(r.scale_id) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** 새 행이 따를 척도 — 이 회차 행에 가장 많이 걸린 것. 행이 없으면 하나뿐인 척도 */
export function inheritedScale(rows: readonly { scale_id: string | null }[], scales: readonly (ScaleRowLike & { id: string })[]) {
  const dominant = dominantScaleId(rows);
  const row = dominant ? scales.find(s => s.id === dominant) : !rows.length && scales.length === 1 ? scales[0] : undefined;
  const spec = row ? specFromRow(row) : null;
  return { id: row?.id ?? null, spec, method: spec ? spec.method || spec.name : "" };
}

const NOTE: Record<ScaleShape, string> = {
  frequency_severity: "가능성·중대성을 고르면 위험성이 계산됩니다",
  level: "위험성 수준을 고릅니다",
  none: "위험성 수준 칸이 없습니다 — 개선대책 여부로 판단합니다",
  unregistered: "척도 미등록 — 원값만 보존합니다"
};

export function viewOf(spec: ScaleSpec): ScaleView {
  const shape = shapeOf(spec);
  const note = shape === "frequency_severity" && !computes(spec) ? "가능성·중대성을 고르고 위험성은 서식 표기대로 직접 적습니다(등급 규칙 미등록)" : NOTE[shape];
  return { ...spec, shape, builtin: isScaleId(spec.key), note };
}

// ── 서식에서 척도 제안(바인딩 화면 기본값 — 사람이 바꾼다) ─────────────

export type ScaleSuggestion = { id: ScaleId; reason: string };
type SuggestColumn = { header?: string; target: string; samples: readonly unknown[] };

const CHECKLIST_WORDS = new Set(BUILTIN_SPECS.checklist_v1.axes[0].values.map(String));

/**
 * 바인딩 후보 열과 앞 자료로 내장 척도를 하나 제안한다. 근거가 모자라면 null(미등록으로 둔다).
 *  · 위험성 관련 열이 하나도 없으면 핵심요인 기술법(OPS)
 *  · 가능성·중대성 숫자가 있으면 최댓값으로 3×3 / 5×4 / 5×5, 머리글에 「노출」이 있으면 화학물질 4×4
 *  · 위험성 칸만 있으면 값(체크 칸 표기는 체크된 낱말)이 3단계 표기인지, 체크리스트 표기인지
 */
export function suggestScale(columns: readonly SuggestColumn[]): ScaleSuggestion | null {
  const of = (...keys: string[]) => columns.filter((c) => keys.some((k) => c.target === `scale:${k}`));
  const likelihood = of("likelihood", "residualLikelihood");
  const severity = of("severity", "residualSeverity");
  const level = of("riskLevel", "residualRiskLevel");
  const checks = columns.filter(c => c.target === "check").map(c => c.header?.split(" / ").at(-1)?.trim() ?? "");
  if (checks.length >= 2 && !likelihood.length && !severity.length && !level.length && checks.every(word => CHECKLIST_WORDS.has(word)))
    return { id: "checklist_v1", reason: `점검 결과 열 ${checks.join("·")}` };
  if (likelihood.length + severity.length + level.length === 0) return { id: "direct_v1", reason: "위험성 칸(가능성·중대성·위험성)이 없는 서식" };
  const nums = (cols: SuggestColumn[]) => cols.flatMap((c) => c.samples).map((v) => (typeof v === "number" ? v : typeof v === "string" && /^\d+$/u.test(v.trim()) ? Number(v) : NaN)).filter((n) => Number.isInteger(n) && n > 0);
  if (likelihood.length && severity.length) {
    if (columns.some((c) => (c.target === "scale:likelihood" || c.target === "scale:severity") && /노출/u.test(c.header ?? ""))) return { id: "chem_4x4", reason: "머리글에 노출 수준이 있는 가능성·중대성 서식" };
    const l = nums(likelihood);
    const s = nums(severity);
    if (!l.length || !s.length) return null;
    const maxL = Math.max(...l);
    const maxS = Math.max(...s);
    if (maxL <= 3 && maxS <= 3) return { id: "kosha_3x3_v1", reason: `가능성 최대 ${maxL} · 중대성 최대 ${maxS}` };
    if (maxL <= 5 && maxS <= 4) return { id: "kras_5x4", reason: `가능성 최대 ${maxL} · 중대성 최대 ${maxS}` };
    if (maxL <= 5 && maxS <= 5) return { id: "safeclaw_5x5", reason: `가능성 최대 ${maxL} · 중대성 최대 ${maxS}` };
    return null;
  }
  const words = level.flatMap((c) => c.samples).map((v) => readCheckbox((v ?? null) as never)).filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim());
  if (!words.length) return null;
  if (words.every((w) => threeLevelGrade(w) !== null)) return { id: "three_level_v1", reason: `위험성 값 ${[...new Set(words)].join("·")}` };
  if (words.every((w) => CHECKLIST_WORDS.has(w))) return { id: "checklist_v1", reason: `점검 결과 값 ${[...new Set(words)].join("·")}` };
  return null;
}

export function boundaryGrades(spec: ScaleSpec): string[] {
  const levels = spec.axes.find((axis) => axis.key === "riskLevel")?.values ?? [];
  return [...new Set([...spec.gradeLabels, ...spec.bands.map((band) => band.grade), ...levels.map(String),
    ...Object.values(spec.matrix ?? {}).flatMap((row) => Object.values(row))])];
}

// 합친 칸(병합 셀) 다중값 나누기 — 서식이 한 칸에 여러 값을 적은 것을 원장 칸으로 나눈다. 순수 함수, 짐작 없음.
//   · 「1·4·4」(개선 후 = 가능성·중대성·위험성) → 세 숫자. 칸 수가 셋이 아니거나 숫자가 아니면 나누지 않는다(null).
//   · 「5 × 2 = 10\n높은 위험」(가능성 × 중대성 = 위험성 + 등급) → 네 값.
//   · 「9\n(Ⅲ)」「12 / 높음」「6 상(B)」(점수 + 등급) → 점수·등급.
//   · 「매일/ 수급인반장」(확인주기/ 담당) → 확인주기·담당. 「/」 가 정확히 하나이고 양쪽이 차 있을 때만.
//   · 「물류반장\n11. 30.」「생산팀장\n잠정 11. 15.\n대체 2027. 3.」(담당 + 기한 하나 이상) → 담당·기한.
//   · 「② 통로 분리\n③ 작업계획서」(위계 표시) → 조치 행(대책 단계).
//   · 「적정 | 보완 | 해당없음」 세 열의 √ → 결과 낱말 하나.
// 원값은 바꾸지 않는다 — 나눈 값은 빈 칸을 채우거나 견주는 데만 쓴다(sheet-binding·quality·writeback).

const SEPARATOR_DOT = /[·•ㆍ]/u;

/** 줄바꿈(\r\n·\r)을 \n 하나로 */
function normalize(text: unknown): string {
  return String(text ?? "").replace(/\r\n?/gu, "\n").trim();
}

/** 「1·4·4」 → { likelihood, severity, riskLevel }. 나눌 수 없으면 null */
export function splitPhaseTriple(text: unknown): { likelihood: number; severity: number; riskLevel: number } | null {
  const parts = String(text ?? "").split(SEPARATOR_DOT).map((v) => v.trim());
  if (parts.length !== 3 || parts.some((v) => !/^\d+$/u.test(v))) return null;
  const [likelihood, severity, riskLevel] = parts.map(Number);
  return { likelihood, severity, riskLevel };
}

export type Estimate = { likelihood: number; severity: number; riskLevel: number; grade: string | null };

const ESTIMATE = /^(\d+)\s*[×xX*]\s*(\d+)\s*=\s*(\d+)(?:\s+([\s\S]+))?$/u;

/** 「5 × 2 = 10\n높은 위험」·「2×4=8 높음」·「1×3=3」 → 가능성·중대성·위험성·등급(없으면 null). 등급이 두 줄 이상이면 null */
export function splitEstimate(text: unknown): Estimate | null {
  const match = ESTIMATE.exec(normalize(text));
  if (!match) return null;
  const grade = match[4]?.trim() ?? null;
  if (grade !== null && grade.includes("\n")) return null;
  return { likelihood: Number(match[1]), severity: Number(match[2]), riskLevel: Number(match[3]), grade: grade || null };
}

/** 위험성 칸 하나에 가능성·중대성·위험성을 같이 적은 것(가운뎃점 세 값 또는 L × S = R 식) */
export function splitPhaseCell(text: unknown): Estimate | null {
  const triple = splitPhaseTriple(text);
  return triple ? { ...triple, grade: null } : splitEstimate(text);
}

const SCORE_GRADE = /^(\d+)\s*(?:\n|\/|\s)\s*([\s\S]+)$/u;

/** 「9\n(Ⅲ)」·「12 / 높음」·「6 상(B)」 → { score, grade }. 등급이 두 줄 이상·숫자로 시작·식이면 null */
export function splitScoreGrade(text: unknown): { score: number; grade: string } | null {
  const match = SCORE_GRADE.exec(normalize(text));
  if (!match) return null;
  let grade = match[2].trim();
  if (!grade || grade.includes("\n") || /^\d/u.test(grade) || /[=×*]/u.test(grade)) return null;
  const wrapped = /^\((.+)\)$/u.exec(grade);
  if (wrapped) grade = wrapped[1].trim();
  return grade ? { score: Number(match[1]), grade } : null;
}

/** 적힌 위험성 칸에서 점수만(숫자 하나·세 값·식·점수+등급). 없으면 null */
export function writtenScore(text: unknown): number | null {
  const value = normalize(text);
  if (/^-?\d+(?:\.\d+)?$/u.test(value)) return Number(value);
  return splitPhaseCell(value)?.riskLevel ?? splitScoreGrade(value)?.score ?? null;
}

/** 「매일/ 수급인반장」 → { checkCycle, owner }. 나눌 수 없으면 null */
export function splitCycleOwner(text: unknown): { checkCycle: string; owner: string } | null {
  const parts = String(text ?? "").split("/").map((v) => v.trim());
  if (parts.length !== 2 || parts.some((v) => v === "")) return null;
  const [checkCycle, owner] = parts;
  return { checkCycle, owner };
}

export type DueEntry = { label: string | null; text: string };
export type OwnerDue = { owner: string; dues: DueEntry[]; due: string };

/** 기한 줄 사이 구분(원장 기한 칸 한 줄로 합칠 때) */
export const DUE_JOINER = " · ";
/** 날짜가 없어도 기한으로 읽는 낱말 */
const DUE_WORDS = /상시|수시|즉시|작업\s*전|매일|매주|매월/u;
const LABELED_DUE = /^(\d+차|[^\d\s(][^\s]{0,5})\s+(.*\d.*)$/u;

/**
 * 「담당\n기한」 한 칸 → 담당·기한. 첫 줄이 담당, 나머지 줄이 기한이다(「잠정 11. 15.」처럼 앞말이 붙으면 label).
 * 기한 줄에 숫자도 기한 낱말(상시·작업 전 등)도 없으면 두 줄 다 사람으로 보고 나누지 않는다(「설비파트\n담당B」).
 */
export function splitOwnerDue(text: unknown): OwnerDue | null {
  const lines = normalize(text).split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const [owner, ...rest] = lines;
  if (/\d/u.test(owner)) return null;
  if (!rest.some((l) => /\d/u.test(l) || DUE_WORDS.test(l))) return null;
  const dues = rest.map((line): DueEntry => {
    const labeled = LABELED_DUE.exec(line);
    return labeled ? { label: labeled[1], text: labeled[2].trim() } : { label: null, text: line };
  });
  return { owner, dues, due: dues.map((d) => (d.label ? `${d.label} ${d.text}` : d.text)).join(DUE_JOINER) };
}

/** 담당·기한을 「담당\n기한…」 한 칸으로 다시 합친다(기한 칸의 「 · 」는 줄로) */
export function joinOwnerDue(owner: string, due: string): string {
  return [owner.trim(), ...due.split(DUE_JOINER).map((d) => d.trim())].filter(Boolean).join("\n");
}

export type ControlStage = "elimination" | "engineering" | "administrative" | "ppe";
export type StagedMeasure = { controlStage: ControlStage; measure: string };

const STAGE_MARK: Record<string, ControlStage> = { "①": "elimination", "②": "engineering", "③": "administrative", "④": "ppe" };

/**
 * 감소대책 칸의 줄 앞 ①~④(제거·대체 / 공학 / 관리 / 보호구) 위계 표시를 조치 행으로 나눈다.
 * 표시 없는 줄은 앞 대책에 이어 붙인다. 표시가 하나도 없거나 첫 줄이 표시 없이 시작하면 null(짐작하지 않는다).
 */
export function splitHierarchyMeasures(text: unknown): StagedMeasure[] | null {
  const lines = normalize(text).split(/\n|\s+(?=[①②③④])/u).map((l) => l.trim()).filter(Boolean);
  const out: StagedMeasure[] = [];
  for (const line of lines) {
    const stage = STAGE_MARK[line[0]];
    if (stage) out.push({ controlStage: stage, measure: line.slice(1).trim() });
    else if (out.length > 0) out[out.length - 1].measure = `${out[out.length - 1].measure} ${line}`;
    else return null;
  }
  return out.length > 0 && out.every((m) => m.measure !== "") ? out : null;
}

const CHECK_MARK = /^[√✓✔☑■●○◎OoVvXx×]$/u;

/** 체크 표시 한 글자(√·✔·○·O·V 등)인가 */
export function isCheckMark(raw: unknown): boolean {
  return CHECK_MARK.test(normalize(raw));
}

/** 「적정 | 보완 | 해당없음」 세 열 중 체크된 열의 낱말. 하나도 없거나 둘 이상이면 null(사람이 확인) */
export function mergeCheckColumns(options: readonly { label: string; raw: unknown }[]): string | null {
  const checked = options.filter((o) => isCheckMark(o.raw));
  return checked.length === 1 ? checked[0].label : null;
}

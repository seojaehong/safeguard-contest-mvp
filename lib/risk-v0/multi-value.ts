// 합친 칸(병합 셀) 다중값 나누기 — 서식이 한 칸에 여러 값을 적은 것을 원장 칸으로 나눈다. 순수 함수, 짐작 없음.
//   · 「1·4·4」(개선 후 = 가능성·중대성·위험성) → 세 숫자. 칸 수가 셋이 아니거나 숫자가 아니면 나누지 않는다(null).
//   · 「매일/ 수급인반장」(확인주기/ 담당) → 확인주기·담당. 「/」 가 정확히 하나이고 양쪽이 차 있을 때만.
// 서식 바인딩(sheet-binding)이 이 함수를 자동으로 부르지는 않는다 — 나누는 규칙만 둔다.

const SEPARATOR_DOT = /[·•ㆍ]/u;

/** 「1·4·4」 → { likelihood, severity, riskLevel }. 나눌 수 없으면 null */
export function splitPhaseTriple(text: unknown): { likelihood: number; severity: number; riskLevel: number } | null {
  const parts = String(text ?? "").split(SEPARATOR_DOT).map((v) => v.trim());
  if (parts.length !== 3 || parts.some((v) => !/^\d+$/u.test(v))) return null;
  const [likelihood, severity, riskLevel] = parts.map(Number);
  return { likelihood, severity, riskLevel };
}

/** 「매일/ 수급인반장」 → { checkCycle, owner }. 나눌 수 없으면 null */
export function splitCycleOwner(text: unknown): { checkCycle: string; owner: string } | null {
  const parts = String(text ?? "").split("/").map((v) => v.trim());
  if (parts.length !== 2 || parts.some((v) => v === "")) return null;
  const [checkCycle, owner] = parts;
  return { checkCycle, owner };
}

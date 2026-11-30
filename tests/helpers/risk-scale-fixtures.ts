// 합성 자체 척도 — 가스공사 공개 표본 Sheet1 과 같은 모양(가능성 1~5 × 중대성 1~4 → Ⅰ~Ⅵ 행렬표)
const MATRIX_ROWS: Record<string, string[]> = {
  // 중대성 4,3,2,1(표본 A~D) 마다 가능성 5..1 순서
  "4": ["Ⅵ", "Ⅵ", "Ⅳ", "Ⅲ", "Ⅱ"],
  "3": ["Ⅴ", "Ⅳ", "Ⅳ", "Ⅱ", "Ⅰ"],
  "2": ["Ⅳ", "Ⅲ", "Ⅱ", "Ⅱ", "Ⅰ"],
  "1": ["Ⅱ", "Ⅱ", "Ⅰ", "Ⅰ", "Ⅰ"]
};

/** matrix[가능성][중대성] = 등급 */
export function kogasMatrix(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [s, cells] of Object.entries(MATRIX_ROWS)) cells.forEach((grade, i) => ((out[String(5 - i)] ??= {})[s] = grade));
  return out;
}

export const KOGAS_CUSTOM = {
  name: "합성 5×4 행렬(Ⅰ~Ⅵ)",
  shape: "frequency_severity",
  formula: "matrix",
  axes: [{ label: "가능성", values: [1, 2, 3, 4, 5] }, { label: "중대성", values: [1, 2, 3, 4] }],
  matrix: kogasMatrix(),
  acceptableGrades: ["Ⅰ", "Ⅱ"]
} as const;

// 합성 시험 자료 — 2단 머리 위험성평가표(실서식 구조만 흉내, 글자는 지어낸 것).
// xlsx.extract(headerRow=1) 가 돌려주는 모양: 1행은 머리(headers), 2행부터 rows. 완전히 빈 행은 빠진다.
import type { ExtractXlsxRowsResult, ExtractedXlsxCell, ExtractedXlsxRow, XlsxRaw } from "@/lib/risk-v0/office-contract";

const COLS = "ABCDEFGHIJKLMNOP".split("");

type CellSpec = XlsxRaw | { raw: XlsxRaw; mergedFrom?: string; formula?: string };

function row(rowNumber: number, values: Partial<Record<string, CellSpec>>, lastCol = "P"): ExtractedXlsxRow {
  const cells: Record<string, ExtractedXlsxCell> = {};
  for (const col of COLS.slice(0, COLS.indexOf(lastCol) + 1)) {
    const spec = values[col];
    const cell: ExtractedXlsxCell = { cell: `${col}${rowNumber}`, raw: null };
    if (spec !== undefined && spec !== null && typeof spec === "object") {
      cell.raw = spec.raw;
      if (spec.mergedFrom) cell.mergedFrom = spec.mergedFrom;
      if (spec.formula) cell.formula = spec.formula;
    } else if (spec !== undefined) {
      cell.raw = spec;
    }
    cells[col === "A" ? "합성 위험성평가표" : col] = cell;
  }
  return { rowNumber, cells };
}

/** 1행 제목(A1:N1 병합) · 3행 메타 · 4~5행 2단 머리 · 6~11행 자료(10행은 위험요인 없음) · 8행 빈 행 · O·P 열은 서식만 */
export function twoTierExtract(): ExtractXlsxRowsResult {
  const headers = ["합성 위험성평가표", ...COLS.slice(1)];
  return {
    ok: true,
    sheet: "합성 작업",
    headers,
    warnings: [],
    rows: [
      row(3, { A: "공정명 :", B: "합성공정", M: "평가일시 :" }),
      row(4, {
        A: "세부 작업명",
        B: "유해위험요인 파악",
        C: { raw: "유해위험요인 파악", mergedFrom: "B4" },
        D: { raw: "유해위험요인 파악", mergedFrom: "B4" },
        E: "관련근거",
        F: "현재안전보건조치",
        G: "현재 위험성",
        H: { raw: "현재 위험성", mergedFrom: "G4" },
        I: { raw: "현재 위험성", mergedFrom: "G4" },
        J: "위험성 감소대책",
        K: "개선 후\n위험성\n(등급)",
        L: "개선\n예정일",
        M: "완료일",
        N: "담당자"
      }),
      row(5, {
        A: { raw: "세부 작업명", mergedFrom: "A4" },
        B: "분류",
        C: "원인",
        D: "유해위험요인",
        E: "법규/노출기준 등",
        F: { raw: "현재안전보건조치", mergedFrom: "F4" },
        G: "가능성\n(빈도)",
        H: "중대성\n(강도)",
        I: "위험성",
        J: { raw: "위험성 감소대책", mergedFrom: "J4" },
        K: { raw: "개선 후\n위험성\n(등급)", mergedFrom: "K4" },
        L: { raw: "개선\n예정일", mergedFrom: "L4" },
        M: { raw: "완료일", mergedFrom: "M4" },
        N: { raw: "담당자", mergedFrom: "N4" }
      }),
      row(6, { A: "합성작업", B: "기계적 요인", C: "끼임", D: "합성 위험요인 일", E: "합성 근거 일", J: "합성 대책 일", G: 3 }),
      row(7, { A: { raw: "합성작업", mergedFrom: "A6" }, B: { raw: "기계적 요인", mergedFrom: "B6" }, C: "넘어짐", D: "합성 위험요인 이", I: { raw: 6, formula: "G7*H7" } }),
      row(9, { A: { raw: "합성작업", mergedFrom: "A6" }, B: "화학적 요인", C: "노출", D: "합성 위험요인 삼", N: "합성 담당" }),
      row(10, { A: { raw: "합성작업", mergedFrom: "A6" }, J: "대책만 있는 행" }),
      row(11, { A: "다른작업", B: "전기적 요인", C: "감전", D: "합성 위험요인 사", L: "2026-12-31" })
    ]
  };
}

export const TWO_TIER_SHEET = { name: "합성 작업", dims: "A1:P12", merges: ["A1:N1", "A4:A5", "B4:D4", "G4:I4", "A6:A10", "B6:B7"], printArea: "A1:N12" };
export const SCALE_SHEET = { name: "Sheet1", dims: "B2:G6", merges: [] as string[] };
export const FILE_SHA = "ab".repeat(32);

import { expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { isStandardSheetOrder, sameTerm, shiftedTableRow, V0_SHEET_NAMES } from "@/lib/risk-v0/sheet-binding";

// 실제 엑셀로 견주는 시험은 risk-v0-law-terms.test.ts(엔진이 있는 컴퓨터에서만 돈다)
const OLD = ["작업", "위험한 상황과 결과", "허용 여부", "척도 등급(참고)", "감소대책"];
const NEW = ["작업", "위험한 상황과 결과", "허용 가능 여부", "척도 등급(참고)", "개선대책"];
const ROW = ["운반", "걸려 넘어진다", "불가", "중", "통로를 비운다"];
function sheet(lines: string[][]): ExtractXlsxRowsResult {
  const cols = ["A", "B", "C", "D", "E"];
  return { ok: true, sheet: "3 위험성평가표", headers: lines[0], warnings: [],
    rows: lines.slice(1).map((line, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(line.map((raw, c) => [lines[0][c], { cell: `${cols[c]}${i + 2}`, raw }])) })) };
}

it("예전 용어와 새 용어만 같은 이름으로 본다", () => {
  expect(NEW.map(sameTerm)).toEqual(OLD.map(sameTerm));
  expect(sameTerm("허용가능여부")).toBe("허용여부");
  for (const other of ["개선 후 위험성", "허용 조건", "현재 안전조치", "대책 단계"]) expect(sameTerm(other)).toBe(other);
});

it("시트 이름의 순서는 그대로 보고 용어만 넘어간다", () => {
  const renamed = V0_SHEET_NAMES.map(name => name.replace("감소대책", "개선대책"));
  expect(isStandardSheetOrder(V0_SHEET_NAMES)).toBe(true);
  expect(isStandardSheetOrder(renamed)).toBe(true);
  expect(isStandardSheetOrder([...renamed].reverse())).toBe(false);
  expect(isStandardSheetOrder(renamed.slice(1))).toBe(false);
});

it("용어만 다른 표는 같은 표이고, 열 순서가 다른 표는 찾아낸다", () => {
  for (const [up, down] of [[OLD, OLD], [OLD, NEW], [NEW, OLD], [NEW, NEW]]) expect(shiftedTableRow(sheet([up, ROW, down, ROW]))).toBeNull();
  const moved = [NEW[4], NEW[1], NEW[2], NEW[3], NEW[0]];
  expect(shiftedTableRow(sheet([NEW, ROW, moved, ROW]))).toBe(3);
});

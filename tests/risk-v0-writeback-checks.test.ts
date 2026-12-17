import { expect, it } from "vitest";
import type { SheetBinding } from "@/lib/risk-v0/sheet-binding";
import { planWriteback, type WritebackRow } from "@/lib/risk-v0/writeback";

// 점검 결과가 두 열 이상(「적정 | 미흡」 √)으로 나뉜 서식의 되쓰기
const binding = {
  sheet: "평가표", headerRows: [1], dataStartRow: 2, dataEndRow: 2, idColumn: null,
  columns: [
    { col: "A", target: "field:hazard", header: "위험요인" },
    { col: "B", target: "check", header: "적정" },
    { col: "C", target: "check", header: "미흡" }
  ]
} as unknown as SheetBinding;

function plan(riskLevel: string) {
  const row = {
    hazardId: null, anchorRow: 2, fields: { hazard: "추락" }, scale: { riskLevel },
    cells: { A: { raw: "추락" }, B: { raw: "√" }, C: { raw: null } }
  } as unknown as WritebackRow;
  return planWriteback({ binding, sheet: { name: "평가표", dims: "A1:C2" }, rows: [row], adoptedRows: [2] });
}
const checkCells = (p: ReturnType<typeof plan>) => p.cells.filter((c) => /^[BC]2$/u.test(c.cell)).map((c) => [c.cell, c.value]);

it("결과에 맞는 점검 열이 있으면 √ 를 옮긴다", () => {
  const moved = plan("미흡");
  expect(checkCells(moved).sort()).toEqual([["B2", null], ["C2", "√"]]);
  expect(moved.conflicts).toEqual([]);
});

it("결과에 맞는 점검 열이 없으면(적정/미흡 열에 O·X) 기존 √ 를 지우지 않고 충돌로 알린다", () => {
  for (const result of ["O", "X", "보완"]) {
    const kept = plan(result);
    expect(checkCells(kept), result).toEqual([]);
    expect(kept.conflicts, result).toEqual([expect.objectContaining({ row: 2, col: "B", reason: expect.stringContaining(result) })]);
  }
});

it("결과를 비우면 √ 를 지운다(종전 동작)", () => {
  expect(checkCells(plan(""))).toEqual([["B2", null]]);
});

import { describe, expect, it } from "vitest";
import { HAZARD_ID_MARKER, buildRowDrafts, proposeSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { MISSING_ROW_MARK, planWriteback, writebackIntendedCells, type WritebackRow } from "@/lib/risk-v0/writeback";
import { matchHazardIds } from "@/lib/risk-v0/id-match";
import { FILE_SHA, TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function ledgerRows(): { binding: ReturnType<typeof proposeSheetBinding>; rows: WritebackRow[] } {
  const extract = twoTierExtract();
  const binding = proposeSheetBinding(TWO_TIER_SHEET, extract);
  const drafts = buildRowDrafts(extract, binding, { fileSha256: FILE_SHA, adoptedRows: [6, 7, 9, 11] });
  const rows = drafts.map((d, i) => ({
    hazardId: ID(i + 1),
    anchorRow: d.anchor.row,
    cells: d.cells,
    fields: { ...d.fields },
    scale: { ...d.scale }
  }));
  return { binding, rows };
}

describe("되쓰기 계획 — 바뀐 바인딩 칸만 제자리, ID 는 인쇄영역 밖 열", () => {
  it("아무것도 안 바꾸면 ID 머리·ID 칸만 쓴다", () => {
    const { binding, rows } = ledgerRows();
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(plan.idColumn).toBe("Q"); // 사용 범위 P, 인쇄영역 N → Q
    expect(plan.cells).toEqual([
      { sheet: "합성 작업", cell: "Q5", value: HAZARD_ID_MARKER },
      { sheet: "합성 작업", cell: "Q6", value: ID(1) },
      { sheet: "합성 작업", cell: "Q7", value: ID(2) },
      { sheet: "합성 작업", cell: "Q9", value: ID(3) },
      { sheet: "합성 작업", cell: "Q11", value: ID(4) }
    ]);
    expect(plan.rows).toBeNull();
    expect(plan.conflicts).toEqual([]);
  });

  it("바뀐 칸만 원래 자료형으로 쓰고, 수식·병합 종속 칸은 쓰지 않고 충돌로 돌린다", () => {
    const { binding, rows } = ledgerRows();
    rows[0].scale.severity = "4"; // H6: 빈 칸 → 4(숫자 글자는 숫자로)
    rows[0].scale.likelihood = "5"; // G6: 원값 3(숫자) → 5(숫자)
    rows[0].fields.owner = "합성 담당 이";
    rows[1].scale.riskLevel = "9"; // I7 = 수식
    rows[1].fields.task = "바뀐 작업"; // A7 = A6 병합 종속
    rows[2].fields.owner = "합성 담당"; // 그대로
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    const data = plan.cells.filter((c) => !c.cell.startsWith("Q"));
    expect(data).toEqual([
      { sheet: "합성 작업", cell: "G6", value: 5 },
      { sheet: "합성 작업", cell: "H6", value: 4 },
      { sheet: "합성 작업", cell: "N6", value: "합성 담당 이" }
    ]);
    expect(plan.conflicts).toEqual([
      { row: 7, col: "A", reason: "병합 칸(A6)의 일부라 쓰지 않음" },
      { row: 7, col: "I", reason: "수식 칸이라 쓰지 않음" }
    ]);
  });

  it("원장에서 빠진 행은 지우지 않고 ID 열에 표시, 새 행은 자료 끝 아래에 행을 넣어 추가", () => {
    const { binding, rows } = ledgerRows();
    const kept = rows.filter((r) => r.anchorRow !== 9);
    kept.push({ hazardId: ID(9), anchorRow: null, cells: {}, fields: { hazard: "사람이 더한 위험요인", owner: "새 담당" }, scale: { likelihood: 2 } });
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows: kept, adoptedRows: [6, 7, 9, 11] });
    expect(plan.cells).toContainEqual({ sheet: "합성 작업", cell: "Q9", value: MISSING_ROW_MARK });
    expect(plan.rows).toEqual({
      sheet: "합성 작업",
      startRow: 13,
      overflow: "insertRows",
      columns: expect.objectContaining({ D: "field:hazard", N: "field:owner", G: "scale:likelihood", Q: "hazard_id" }),
      data: [expect.objectContaining({ "field:hazard": "사람이 더한 위험요인", "field:owner": "새 담당", "scale:likelihood": 2, hazard_id: ID(9) })]
    });
    expect(plan.counts).toMatchObject({ newRows: 1, missingMarked: 1 });
  });

  it("의도한 칸 목록 = 제자리 칸 + 덧붙이는 행의 칸(비교기가 새 행을 「예상 밖 변경」으로 보지 않게)", () => {
    const { binding, rows } = ledgerRows();
    rows.push({ hazardId: ID(9), anchorRow: null, cells: {}, fields: { hazard: "사람이 더한 위험요인" }, scale: {} });
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    const intended = writebackIntendedCells(plan);
    expect(intended).toEqual(expect.arrayContaining(["Q5", "Q6", "Q11", "D13", "Q13"]));
    expect(intended).not.toContain("N13"); // 값이 없는 열은 쓰지 않는다
  });

  it("ID 가 없는 행(확정 전)은 ID 칸을 쓰지 않는다", () => {
    const { binding, rows } = ledgerRows();
    rows[3].hazardId = null;
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(plan.cells.find((c) => c.cell === "Q11")).toBeUndefined();
  });
});

describe("허용 여부 되쓰기 — 묶인 열에만, 원본 표기 그대로", () => {
  // 표본에는 허용 여부 열이 없다 — 빈 열 P 를 허용 여부로 묶고 원값을 넣는다
  function withAcceptable(raws: (string | null)[]) {
    const { binding, rows } = ledgerRows();
    const bound = { ...binding, columns: binding.columns.map((c) => (c.col === "P" ? { ...c, target: "acceptable" as const } : c)) };
    rows.forEach((r, i) => {
      r.cells = { ...r.cells, P: { raw: raws[i] ?? null } };
    });
    return { binding: bound, rows };
  }
  const written = (plan: ReturnType<typeof planWriteback>) => plan.cells.filter((c) => c.cell.startsWith("P"));

  it("낱말 표기(허용/불가)는 낱말로, 같으면 쓰지 않는다", () => {
    const { binding, rows } = withAcceptable(["불가", "허용", "허용 불가", null]);
    rows[0].acceptable = "acceptable"; // 불가 → 허용
    rows[1].acceptable = "acceptable"; // 그대로
    rows[2].acceptable = "acceptable"; // 「허용 불가」 계열 → 「허용 가능」
    rows[3].acceptable = "unacceptable"; // 빈 칸 → 열의 다른 칸 표기(낱말)
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(written(plan)).toEqual([
      { sheet: "합성 작업", cell: "P6", value: "허용" },
      { sheet: "합성 작업", cell: "P9", value: "허용 가능" },
      { sheet: "합성 작업", cell: "P11", value: "불가" }
    ]);
    expect(plan.conflicts).toEqual([]);
  });

  it("기호 표기(O/X)는 기호로, 체크 칸(☐허용 ☑불가)은 체크만 옮긴다", () => {
    const { binding, rows } = withAcceptable(["O", "X", "☐허용 ☑불가", "○"]);
    rows[0].acceptable = "unacceptable";
    rows[1].acceptable = "acceptable";
    rows[2].acceptable = "acceptable";
    rows[3].acceptable = "conditional"; // 기호에는 조건부가 없다 → 충돌
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(written(plan)).toEqual([
      { sheet: "합성 작업", cell: "P6", value: "X" },
      { sheet: "합성 작업", cell: "P7", value: "O" },
      { sheet: "합성 작업", cell: "P9", value: "☑허용 ☐불가" }
    ]);
    expect(plan.conflicts).toEqual([{ row: 11, col: "P", reason: expect.stringContaining("조건부 허용") }]);
  });

  it("허용 여부 열이 묶이지 않았으면 아무것도 쓰지 않는다", () => {
    const { rows } = withAcceptable(["불가", "불가", "불가", "불가"]);
    const { binding } = ledgerRows();
    rows.forEach((r) => (r.acceptable = "acceptable"));
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(written(plan)).toEqual([]);
  });

  it("사람이 더한 행에도 열 표기대로 허용 여부를 싣는다", () => {
    const { binding, rows } = withAcceptable(["허용", "불가", null, null]);
    rows.push({ hazardId: ID(9), anchorRow: null, cells: {}, fields: { hazard: "사람이 더한 위험요인" }, scale: {}, acceptable: "unacceptable" });
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6, 7, 9, 11] });
    expect(plan.rows?.columns).toMatchObject({ P: "acceptable" });
    expect(plan.rows?.data[0]).toMatchObject({ acceptable: "불가" });
  });
});

describe("재업로드 ID 매칭 — 결정적, 같은 사업장 ID 만", () => {
  it("아는 ID 는 연결, 모르는 ID·ID 없음·겹친 ID 는 사람 연결로", () => {
    const known = new Set([ID(1), ID(2), ID(3)]);
    const result = matchHazardIds(
      [{ hazardIdInFile: ID(1) }, { hazardIdInFile: ID(2) }, { hazardIdInFile: ID(7) }, { hazardIdInFile: null }, { hazardIdInFile: ID(3) }, { hazardIdInFile: ID(3) }],
      known
    );
    expect(result.rows.map((r) => r.status)).toEqual(["matched", "matched", "unknown_id", "no_id", "duplicate_id", "duplicate_id"]);
    expect(result.rows.map((r) => r.hazardId)).toEqual([ID(1), ID(2), null, null, null, null]);
    expect(result.summary).toEqual({ rows: 6, withId: 5, matched: 2, unknownId: 1, noId: 1, duplicateId: 2 });
  });
});

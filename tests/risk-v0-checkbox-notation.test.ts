import { describe, expect, it } from "vitest";
import { parseCheckbox, readCheckbox, writeCheckbox } from "@/lib/risk-v0/checkbox-notation";
import { buildRowDrafts, proposeSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { planWriteback, type WritebackRow } from "@/lib/risk-v0/writeback";
import { threeLevelGrade } from "@/lib/risk-v0/scale-registry";
import { FILE_SHA, TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

const sameGrade = (a: string, b: string) => a === b || (threeLevelGrade(a) !== null && threeLevelGrade(a) === threeLevelGrade(b));

describe("체크 칸 표기(KOSHA 3단계 기록 양식 「☑□□ 상 중 하」)", () => {
  it("칸 먼저·칸마다 두 모양을 읽고, 칸 수와 낱말 수가 다르면 표기로 보지 않는다", () => {
    expect(parseCheckbox("☑□□ 상 중 하")).toEqual({ labels: ["상", "중", "하"], checked: [0], on: "☑" });
    expect(parseCheckbox("□상 ☑중 □하")?.checked).toEqual([1]);
    expect(parseCheckbox("상")).toBeNull();
    expect(parseCheckbox("☑□ 상 중 하")).toBeNull();
    expect(parseCheckbox(3)).toBeNull();
  });

  it("읽기: 체크된 낱말, 아무것도 안 됐으면 빈 칸, 둘 이상이면 원문 그대로", () => {
    expect(readCheckbox("□□☑ 상 중 하")).toBe("하");
    expect(readCheckbox("□□□ 상 중 하")).toBeNull();
    expect(readCheckbox("☑☑□ 상 중 하")).toBe("☑☑□ 상 중 하");
    expect(readCheckbox("중")).toBe("중");
  });

  it("쓰기: 원래 모양을 지킨 채 체크만 옮기고, 같은 등급 별칭(상↔고)도 맞추며, 없는 낱말은 null", () => {
    expect(writeCheckbox("☑□□ 상 중 하", "하")).toBe("□□☑ 상 중 하");
    expect(writeCheckbox("□상 □중 □하", "중")).toBe("□상 ☑중 □하");
    expect(writeCheckbox("☐☐☐ 고 중 저", "상", sameGrade)).toBe("☑☐☐ 고 중 저");
    expect(writeCheckbox("☑□□ 상 중 하", null)).toBe("□□□ 상 중 하");
    expect(writeCheckbox("☑□□ 상 중 하", "매우 높음")).toBeNull();
  });
});

describe("체크 칸 표기 — 바인딩 읽기와 내려받기 쓰기", () => {
  function rowsWithCheckbox(text: string): { binding: ReturnType<typeof proposeSheetBinding>; rows: WritebackRow[] } {
    const extract = twoTierExtract();
    const binding = proposeSheetBinding(TWO_TIER_SHEET, extract);
    const column = binding.columns.find((c) => c.target === "scale:riskLevel")!.col;
    extract.rows.find((r) => r.rowNumber === 6)!.cells[column].raw = text;
    const drafts = buildRowDrafts(extract, binding, { fileSha256: FILE_SHA, adoptedRows: [6] });
    return { binding, rows: drafts.map((d) => ({ hazardId: null, anchorRow: d.anchor.row, cells: d.cells, fields: { ...d.fields }, scale: { ...d.scale } })) };
  }

  it("빈 체크 칸은 위험성 공란으로 읽고, 고른 값은 ☑/□ 모양 그대로 쓴다(글자 「상」으로 덮지 않는다)", () => {
    const { binding, rows } = rowsWithCheckbox("□□□ 상 중 하");
    expect(rows[0].scale.riskLevel).toBeNull();
    const column = binding.columns.find((c) => c.target === "scale:riskLevel")!.col;
    rows[0].scale.riskLevel = "상";
    const plan = planWriteback({ binding, sheet: TWO_TIER_SHEET, rows, adoptedRows: [6] });
    expect(plan.cells.find((c) => c.cell === `${column}6`)?.value).toBe("☑□□ 상 중 하");
    expect(plan.conflicts).toEqual([]);
  });

  it("체크가 그대로면 쓰지 않고, 양식에 없는 낱말이면 충돌로 돌린다", () => {
    const same = rowsWithCheckbox("□☑□ 상 중 하");
    expect(same.rows[0].scale.riskLevel).toBe("중");
    const column = same.binding.columns.find((c) => c.target === "scale:riskLevel")!.col;
    expect(planWriteback({ binding: same.binding, sheet: TWO_TIER_SHEET, rows: same.rows, adoptedRows: [6] }).cells.some((c) => c.cell === `${column}6`)).toBe(false);
    same.rows[0].scale.riskLevel = "보통";
    const plan = planWriteback({ binding: same.binding, sheet: TWO_TIER_SHEET, rows: same.rows, adoptedRows: [6] });
    expect(plan.conflicts).toEqual([{ row: 6, col: column, reason: "체크 칸 표기에 「보통」 칸이 없어 쓰지 않음" }]);
  });
});

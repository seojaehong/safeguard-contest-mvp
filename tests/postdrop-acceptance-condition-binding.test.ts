import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { buildRowDrafts, classifyRows, proposeSheetBinding, suggestTarget, validateSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { planWriteback } from "@/lib/risk-v0/writeback";
import { FILE_SHA } from "./fixtures/risk-v0/two-tier-extract";

// 기본 서식으로 내려받은 엑셀에는 「허용 여부」 옆에 「허용 조건」 열이 실린다(ledger-service exportStandardWorkbook).
// 그 파일을 다시 올렸을 때 조건 문구가 원장 칸(acceptanceCondition)으로 돌아와야 한다. 합성 값만 쓴다.
function flatExtract(headers: string[], rows: (string | number | null)[][]): { info: { name: string; dims: string; merges: string[] }; extract: ExtractXlsxRowsResult } {
  const cols = headers.map((_, i) => String.fromCharCode(65 + i));
  return {
    info: { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges: [] },
    extract: {
      ok: true,
      sheet: "합성",
      headers,
      warnings: [],
      rows: rows.map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, { cell: `${cols[j]}${i + 2}`, raw: r[j] }])) }))
    }
  };
}

describe("「허용 조건」 열 다시 올리기", () => {
  it.each([
    { headerRow: 3, headers: ["위험요인", "감소대책"], row: ["발판 추락", "안전대 착용"] },
    { headerRow: 4, headers: ["위험요인", "허용 여부"], row: ["용접 비산", "조건부 허용"] }
  ])("위쪽 기준표에 허용 조건이 있어도 $headerRow 행을 본표 머리로 고른다", ({ headerRow, headers, row }) => {
    const { info, extract } = flatExtract(["위험도", "허용 여부", "허용 조건"], [
      ["상", "불가", "작업중지"],
      ...(headerRow === 4 ? [[null, null, null]] : []),
      [...headers, null],
      [...row, null]
    ]);
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([headerRow]);
    expect(validateSheetBinding(binding)).toEqual([]);
    expect(classifyRows(extract, binding, headerRow + 1).adopted).toEqual([headerRow + 1]);
    const [draft] = buildRowDrafts(extract, binding, { fileSha256: FILE_SHA, adoptedRows: [headerRow + 1] });
    expect(draft.fields.hazard).toBe(row[0]);
  });

  it.each([
    ["위험한 상황과 결과", "등급", "발판 추락", "작업 중지"],
    ["위험요인", "위험도", "용접 비산", "기준표 예시 조건"]
  ])("빈 열 너머 %s 옆 기준표의 허용 조건은 읽거나 덮어쓰지 않는다", (hazard, grade, task, example) => {
    const { info, extract } = flatExtract(
      [hazard, "허용 여부", "", grade, "허용 조건"],
      [[task, "조건부 허용", null, 1, example]]
    );
    const binding = proposeSheetBinding(info, extract);
    const [draft] = buildRowDrafts(extract, binding, { fileSha256: FILE_SHA, adoptedRows: [2] });
    expect(draft.acceptable).toBe("conditional");
    expect.soft(binding.columns.find((c) => c.col === "E")?.target).toBe("unbound");
    expect.soft(draft.fields.acceptanceCondition ?? "").toBe("");
    const plan = planWriteback({
      binding, sheet: info, adoptedRows: [2],
      rows: [{
        hazardId: null, anchorRow: draft.anchor.row, cells: draft.cells, scale: draft.scale,
        fields: { ...draft.fields, acceptanceCondition: "난간 설치" }, acceptable: draft.acceptable
      }]
    });
    expect(plan.cells.filter((c) => !c.cell.startsWith(plan.idColumn))).toEqual([]);
    expect(plan.counts.updatedCells).toBe(0);
  });

  it("머리글 「허용 조건」을 허용 조건 칸으로 제안한다(띄어쓰기 무관)", () => {
    expect(suggestTarget("허용 조건")).toBe("field:acceptanceCondition");
    expect(suggestTarget("허용조건")).toBe("field:acceptanceCondition");
    expect(suggestTarget("위험성 결정 / 허용 조건")).toBe("field:acceptanceCondition");
  });

  it("「허용 여부」 제안은 그대로다", () => {
    expect(suggestTarget("허용 여부")).toBe("acceptable");
    expect(suggestTarget("허용성")).toBe("acceptable");
  });

  it("개선 후 문맥의 허용 조건은 현재 허용 조건으로 묶지 않는다", () => {
    expect(suggestTarget("개선 후 / 허용 조건")).toBe("unbound");
  });

  it("내려받은 서식 모양을 다시 읽으면 조건부 허용 행의 조건 문구가 행 초안에 실린다", () => {
    const { info, extract } = flatExtract(
      ["위험한 상황과 결과", "허용 여부", "허용 조건"],
      [
        ["합성 위험 문장 일", "조건부 허용", "작업 전 난간 확인 뒤 작업"],
        ["합성 위험 문장 이", "허용 가능", null]
      ]
    );
    const proposal = proposeSheetBinding(info, extract);
    expect(Object.fromEntries(proposal.columns.map((c) => [c.header, c.target]))).toMatchObject({
      "허용 여부": "acceptable",
      "허용 조건": "field:acceptanceCondition"
    });
    const drafts = buildRowDrafts(extract, proposal, { fileSha256: FILE_SHA, adoptedRows: [2, 3] });
    expect(drafts.map((d) => d.acceptable)).toEqual(["conditional", "acceptable"]);
    expect(drafts.map((d) => d.fields.acceptanceCondition)).toEqual(["작업 전 난간 확인 뒤 작업", ""]);
  });
});

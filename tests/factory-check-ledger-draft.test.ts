import { expect, it } from "vitest";
import type { CellValue } from "exceljs";

import { COLD_CHECK_AREAS } from "@/lib/cold-check/content";
import { FACTORY_CHECK_AREAS } from "@/lib/factory-check/content";
import { CHECK_HAZARDS, HAZARD_TASKS } from "@/lib/factory-check/hazards";
import { buildLedgerDraftWorkbook, ledgerDraftRows } from "@/lib/factory-check/ledger-draft";
import type { Answer, CheckArea } from "@/lib/factory-check/result";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { proposeFromExtract } from "@/lib/risk-v0/proposal";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";
import { runTrialCore } from "@/lib/risk-v0/trial-core";

const everyArea: readonly CheckArea[] = [...FACTORY_CHECK_AREAS, ...COLD_CHECK_AREAS];
const all = (areas: readonly CheckArea[], answer: Answer) => ({
  areas: areas.map(({ id }) => id),
  answers: Object.fromEntries(areas.flatMap(({ items }) => items.map(({ id }) => [id, answer]))),
});

it("모든 문항에 위험요인·재해형태·지금 하는 조치가 있고 남는 것이 없다", () => {
  const ids = everyArea.flatMap(({ items }) => items.map(({ id }) => id));
  expect(Object.keys(CHECK_HAZARDS).sort()).toEqual([...ids].sort());
  expect(Object.keys(HAZARD_TASKS).sort()).toEqual(everyArea.map(({ id }) => id).sort());
  for (const [id, { hazard, harm, control }] of Object.entries(CHECK_HAZARDS)) {
    for (const text of [hazard, harm, control]) expect(text.trim(), id).not.toBe("");
    // 질문이나 지시가 아니라 일어날 수 있는 일을 적는다
    expect(hazard, id).not.toMatch(/[?]|나요|세요|해요/u);
  }
  const words = JSON.stringify(CHECK_HAZARDS).replace(/\s/gu, "");
  expect(words).not.toMatch(/감독통과|면제|적법|이행됨|확률|적중률/u);
});

it("답에 따라 채울 것과 비울 것을 나누고, 해당 없음·답하지 않음·고르지 않은 위험은 넣지 않는다", () => {
  const rows = ledgerDraftRows({ areas: ["crane"], answers: { C1: "yes", C2: "no", C3: "unsure", C5: "skip", F1: "no" } }, FACTORY_CHECK_AREAS);
  expect(rows.map(({ hazard }) => hazard)).toEqual(["C1", "C2", "C3"].map((id) => CHECK_HAZARDS[id].hazard));
  expect(rows.map(({ control, measure, note }) => [Boolean(control), Boolean(measure), note])).toEqual([
    [true, false, "사전점검 적정"],
    [false, true, "사전점검 개선 필요"],
    [false, false, "현장에서 먼저 확인"],
  ]);
  expect(rows[1].laws).toBe("안전보건규칙 제137조");
});

/** 만든 시트를 「가진 평가표 올리기」가 받는 꼴로 바꾼다 */
async function upload(answer: Answer, areas = everyArea) {
  const rows = ledgerDraftRows(all(areas, answer), areas);
  const sheet = (await buildLedgerDraftWorkbook(rows)).worksheets[0];
  const width = sheet.columnCount;
  const raw = (value: CellValue) => (typeof value === "string" || typeof value === "number" ? value : null);
  let head = 1;
  while (sheet.getCell(head, 1).value !== "번호") head += 1;
  const headers = Array.from({ length: width }, (_, index) => String(sheet.getCell(head, index + 1).value));
  const extract = {
    ok: true, sheet: sheet.name, headers, warnings: [],
    rows: Array.from({ length: sheet.rowCount - head }, (_, offset) => {
      const rowNumber = head + 1 + offset;
      return {
        rowNumber,
        cells: Object.fromEntries(headers.map((header, index) => [header, {
          cell: `${numberToCol(index + 1)}${rowNumber}`,
          // 병합한 안내문은 첫 칸에만 값이 있다
          raw: sheet.getCell(rowNumber, index + 1).isMerged && index > 0 ? null : raw(sheet.getCell(rowNumber, index + 1).value),
        }])),
      };
    }),
  } as ExtractXlsxRowsResult;
  const info = { name: sheet.name, dims: `A1:${numberToCol(width)}${sheet.rowCount}`, merges: [] };
  return { rows, extract, info, sheet, proposal: proposeFromExtract(info, extract) };
}

it.each(["yes", "no", "unsure"] as const)("초안을 올리면 %s 답이 평가표 줄 그대로 읽힌다", async (answer) => {
  const { rows, extract, info, proposal } = await upload(answer);
  const target = Object.fromEntries(proposal.binding.columns.map(({ header, target: bound }) => [header, bound]));
  expect(target).toMatchObject({
    "작업": expect.stringMatching(/^field:(?:process|task)$/u),
    "유해·위험요인": "field:hazard",
    "현재 안전조치": "field:currentControls",
    "위험성": "scale:riskLevel",
    "허용 가능 여부": "acceptable",
    "개선대책": "field:controlMeasure",
    "개선 후 위험성": "scale:residualRiskLevel",
    "담당자": "field:owner",
    "개선 예정일": "field:due",
    "개선 완료일": "field:completedDate",
  });
  const result = runTrialCore(extract, info, proposal, "2027-01-04");
  expect(result.rowCount).toBe(rows.length);
});

it("위험성과 허용 가능 여부는 비워 두고 사람이 고르게 한다", async () => {
  const { sheet, rows } = await upload("no", FACTORY_CHECK_AREAS);
  const head = 7;
  expect(sheet.getCell(head, 1).value).toBe("번호");
  for (let row = head + 1; row <= head + rows.length; row += 1) {
    expect([7, 8, 10].map((column) => sheet.getCell(row, column).value), `${row}행`).toEqual(["", "", ""]);
    expect(sheet.getCell(row, 7).dataValidation?.formulae).toEqual(['"상,중,하"']);
  }
  expect(sheet.getCell(1, 1).value).toBe("위험성평가표 (초안)");
});

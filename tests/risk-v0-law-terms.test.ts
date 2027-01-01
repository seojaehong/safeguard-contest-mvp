// @vitest-environment node
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { isStandardWorkbook, proposeFromExtract } from "@/lib/risk-v0/proposal";
import { proposeSheetDecisions } from "@/lib/risk-v0/result-view";
import { shiftedTableRow } from "@/lib/risk-v0/sheet-binding";
import { blank, lean, ours, parts, read, rewrite, sheetName, stack, type Table } from "./acceptance/helpers/delta21-own-book";

// 산업안전보건법 제36조(2027-01-01 시행)는 「감소대책」을 「개선대책」으로 쓴다.
// 예전 용어로 받은 우리 엑셀과 새 용어로 받은 우리 엑셀을 같은 표로 읽어야 한다.
const PAIRS = [["감소대책", "개선대책"], ["허용 여부", "허용 가능 여부"]] as const;
const turn = (text: string, to: 0 | 1) => PAIRS.reduce((now, pair) => now.replaceAll(pair[to === 1 ? 0 : 1], pair[to]), text);
const head = (table: Table, to: 0 | 1): Table => ({ ...table, rows: table.rows.map((row, i) => i < 2 ? row.map(cell => typeof cell === "string" ? turn(cell, to) : cell) : row) });
const books = ["three_level_v1", "kosha_3x3_v1", "kosha_3x3_v1" + lean, "checklist_v1"];

async function readAs(book: string, to: 0 | 1) {
  const { table, info } = await parts(book);
  const sheet = await read(await rewrite(book, stack([info, head(table, to)])));
  const names = (await sheetNames(await ours(book))).map(name => turn(name, to));
  return { sheet, names, proposal: proposeFromExtract(sheet.info, sheet.data) };
}
async function sheetNames(bytes: Buffer) {
  const file = new ExcelJS.Workbook();
  await file.xlsx.load(bytes as unknown as ArrayBuffer);
  return file.worksheets.map(sheet => sheet.name);
}

describe.each(books)("%s: 예전 용어와 새 용어를 같은 표로 읽는다", book => {
  it("열 연결, 자료 범위, 표준 서식 판정이 같다", async () => {
    const [before, after] = [await readAs(book, 0), await readAs(book, 1)];
    const seen = ({ names, proposal }: typeof before) => ({
      columns: proposal.binding.columns.map(({ col, target }) => [col, target]), headerRows: proposal.binding.headerRows, rows: proposal.rows,
      standard: isStandardWorkbook(names, proposal.binding),
      decisions: proposeSheetDecisions(names, [{ sheet: sheetName, score: 9, adopted: 4 }]).map(({ status }) => status)
    });
    expect(seen(before).standard).toBe(true);
    expect(seen(before).columns.map(([, target]) => target)).toContain("field:controlMeasure");
    expect(seen(after)).toEqual(seen(before));
  });

  it("한 시트에 두 용어의 표를 이어 붙여도 같은 표로 보고, 열이 빠진 표는 찾아낸다", async () => {
    const { table, info } = await parts(book);
    const data = async (up: Table, down: Table) => (await read(await rewrite(book, stack([info, up, blank, down])))).data;
    const [old, now] = [head(table, 0), head(table, 1)];
    expect(shiftedTableRow(await data(old, old))).toBeNull();
    for (const [up, down] of [[old, now], [now, old], [now, now]]) expect(shiftedTableRow(await data(up, down))).toBeNull();
    const cut = (t: Table): Table => {
      const at = t.rows[0].findIndex(cell => cell === "감소대책" || cell === "개선대책");
      return { rows: t.rows.map(row => row.filter((_, i) => i !== at)), merges: t.merges.filter(([a, , b]) => b < at + 1 || a > at + 1).map(([a, r, b, s]) => a > at + 1 ? [a - 1, r, b - 1, s] : [a, r, b, s]) };
    };
    const found = shiftedTableRow(await data(old, cut(old)));
    expect(found).toBeGreaterThan(0);
    expect(shiftedTableRow(await data(now, cut(now)))).toBe(found);
  });
});

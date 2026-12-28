// @vitest-environment node
import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { fixture } from "./helpers/delta11";
import { draftCycle } from "./helpers/delta13-upload";

type Text = string | null;
const sheetName = "QA 평가표";
/** 위쪽 참고표(1~2행) 아래 두 줄 머리글 본표(4~5행)가 있는 시트를 올리고, 제안된 연결 그대로 저장한다. */
async function upload({ condition, reference = true, extra = 1 }: { condition: Text; reference?: boolean; extra?: number }) {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(sheetName);
  if (reference) [["위험요인", "공정", "감소대책"], ["참고용 위험", "운반", "참고용 대책"], []].forEach(row => sheet.addRow(row));
  const top = sheet.rowCount ? 4 : 1;
  sheet.getRow(top).values = ["작업 정보", null, "대책 및 확인 사항", null, "사내 메모"];
  sheet.getRow(top + 1).values = ["공정", "위험요인", "감소대책", condition ?? "사내 확인", null];
  sheet.mergeCells(`A${top}:B${top}`);
  sheet.mergeCells(`C${top}:D${top}`);
  sheet.mergeCells(`E${top}:E${top + 1}`);
  for (let n = 0; n < extra; n++) sheet.getRow(top + 2 + n).values = ["배선 " + (n + 1), "실제 감전 위험 " + (n + 1), "차단기 점검", "분기마다 점검", "메모"];
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 서식");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, Buffer.from(await book.xlsx.writeBuffer()));
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { headerRows: number[]; dataStartRow: number; columns: { col: string; target: string }[] } }[]).find(item => item.sheet === sheetName)!;
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, scaleChoice: { kind: "none" } });
  const rows = (await f.rows(cycleId)).map(row => [row.fields.process, row.fields.hazard, row.fields.controlMeasure, row.fields.acceptanceCondition ?? "", row.scale.residualRiskLevel ?? ""]);
  return { top, binding, rows, target: (col: string) => binding.columns.find(column => column.col === col)?.target ?? "unbound" };
}
const wanted = (count: number) => Array.from({ length: count }, (_, n) => ["배선 " + (n + 1), "실제 감전 위험 " + (n + 1), "차단기 점검", "", ""]);

// 솔 15차 1번. 허용 조건 열을 점수에서 빼면 참고표와 동점이 되어 먼저 나온 참고표를 본표로 골랐다.
it.each(["개선 후 허용 조건", "잔류 위험 허용 조건", "잔여위험 허용조건"].flatMap(condition => [1, 3].map(extra => ({ condition, extra }))))(
  "delta 21 §40 · 위쪽에 참고표가 있어도 본표의 머리행과 자료 행을 고르고, 「$condition」은 연결하지 않는다 (자료 $extra줄)", async ({ condition, extra }) => {
    const { top, binding, rows, target } = await upload({ condition, extra });
    expect([binding.headerRows, binding.dataStartRow]).toEqual([[top, top + 1], top + 2]);
    expect(["A", "B", "C", "D"].map(target)).toEqual(["field:process", "field:hazard", "field:controlMeasure", "unbound"]);
    expect(rows).toEqual(wanted(extra));
  });

it.each(["개선 후 허용 조건", "허용 조건", "조건부 허용 조건"])("delta 21 §40 · 참고표가 없으면 본표를 그대로 읽고 「%s」은 연결하지 않는다", async condition => {
  const { binding, rows, target } = await upload({ condition, reference: false });
  expect(binding.headerRows).toEqual([1, 2]);
  expect(target("D")).toBe("unbound");
  expect(rows).toEqual(wanted(1));
});

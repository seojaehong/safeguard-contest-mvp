import type { Cell, Worksheet } from "exceljs";

import { LAW_NAME, NO_PLAN, type CheckRecord } from "./record";

// 브라우저 안에서만 만든다. 서버로 아무것도 보내지 않는다.

const INK = { argb: "FF1B1C1E" };
const FONT = { name: "맑은 고딕", size: 10, color: INK };
const HEAD = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE2E6EA" } };
const WARN = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFDF6D2" } };
const LINE = { style: "thin" as const, color: { argb: "FFB9C0C7" } };
const BOX = { top: LINE, left: LINE, bottom: LINE, right: LINE };

const CHECK_COLUMNS = [["번호", 6], ["위험", 25], ["점검 내용", 60], ["답", 14], ["메모", 14], ["", 14]] as const;
const PLAN_COLUMNS = [
  ["번호", 5], ["위험", 11], ["점검 내용", 23], ["답", 8], ["오늘 할 일", 31], ["개선 대책", 31], ["남길 기록", 17], ["관련 조문", 13],
  ["담당자", 9], ["끝낼 날", 11], ["끝낸 날", 11], ["확인자", 9],
] as const;

/** 병합한 칸은 엑셀이 높이를 맞춰 주지 않아, 한글을 두 칸 폭으로 세어 줄 수를 어림한다 */
function lines(text: string, width: number) {
  const units = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0xff ? 2 : 1), 0);
  return Math.max(1, Math.ceil((units * 1.12) / width));
}

function put(cell: Cell, value: string | number, head = false, center = head) {
  cell.value = value;
  cell.font = { ...FONT, bold: head };
  cell.border = BOX;
  cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", wrapText: true };
  if (head) cell.fill = HEAD;
}

function note(sheet: Worksheet, row: number, text: string, width: number, columns: number) {
  sheet.mergeCells(row, 1, row, columns);
  const cell = sheet.getCell(row, 1);
  cell.value = text;
  cell.font = FONT;
  cell.alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(row).height = lines(text, width) * 15 + 4;
}

function table(sheet: Worksheet, start: number, columns: readonly (readonly [string, number])[], rows: (string | number)[][]) {
  columns.forEach(([label], index) => put(sheet.getCell(start, index + 1), label, true));
  sheet.getRow(start).height = 24;
  rows.forEach((values, offset) => {
    const row = sheet.getRow(start + 1 + offset);
    columns.forEach(([label], index) => {
      const cell = row.getCell(index + 1);
      put(cell, values[index] ?? "", false, label === "번호" || label === "답");
      if (label === "답" && (values[index] === "고칠 것" || values[index] === "모름")) cell.fill = WARN;
      if (label === "끝낼 날" || label === "끝낸 날") cell.numFmt = "yyyy-mm-dd";
    });
    row.height = Math.max(...columns.map(([, width], index) => lines(String(values[index] ?? ""), width))) * 14 + 8;
  });
  return start + 1 + rows.length;
}

export async function buildRecordWorkbook(record: CheckRecord) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  book.creator = "SafeClaw";

  const open = (name: string, title: string, columns: readonly (readonly [string, number])[], headRow: number, orientation: "portrait" | "landscape") => {
    const sheet = book.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: headRow, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation, fitToPage: true, fitToWidth: 1, fitToHeight: orientation === "portrait" ? 1 : 0, horizontalCentered: true, printTitlesRow: `${headRow}:${headRow}`, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
      headerFooter: { oddFooter: "&C&P / &N" },
    });
    columns.forEach(([, width], index) => { sheet.getColumn(index + 1).width = width; });
    sheet.getCell(1, 1).value = title;
    sheet.getCell(1, 1).font = { ...FONT, size: 18, bold: true };
    sheet.getCell(1, 1).alignment = { vertical: "middle" };
    return { sheet, width: columns.reduce((sum, [, width]) => sum + width, 0) };
  };

  // 1장: 사업장·결재 칸과 모든 문항의 답
  // 세로 한 장. 메모를 두 열로 나눠 결재 세 칸의 폭을 맞췄다
  const { sheet, width } = open("점검 기록", record.title, CHECK_COLUMNS, 7, "portrait");
  sheet.mergeCells("A1:C2");
  ["담당", "검토", "승인"].forEach((label, index) => {
    put(sheet.getCell(1, 4 + index), label, true);
    put(sheet.getCell(2, 4 + index), "");
  });
  sheet.getRow(1).height = 20;
  sheet.getRow(2).height = 40;
  const pair = (row: number, left: [string, string], right: [string, string]) => {
    sheet.mergeCells(row, 1, row, 2);
    sheet.mergeCells(row, 5, row, 6);
    put(sheet.getCell(row, 1), left[0], true);
    put(sheet.getCell(row, 3), left[1]);
    put(sheet.getCell(row, 4), right[0], true);
    put(sheet.getCell(row, 5), right[1]);
    for (const column of [2, 6]) sheet.getCell(row, column).border = BOX;
    sheet.getRow(row).height = 32;
  };
  pair(3, ["사업장", ""], ["점검한 사람", ""]);
  pair(4, ["마지막으로 답한 날", record.answeredOn], ["참여 근로자", ""]);
  note(sheet, 5, `문항 ${record.rows.length}개: ${record.counts.map(([label, count]) => `${label} ${count}`).join(", ")}`, width, 6);
  sheet.getCell(5, 1).font = { ...FONT, bold: true };
  sheet.getRow(6).height = 6;
  let next = table(sheet, 7, CHECK_COLUMNS, record.rows.map((row) => [row.no, row.area, row.question, row.answer]));
  for (let row = 7; row < next; row += 1) sheet.mergeCells(row, 5, row, 6);
  for (const text of [...record.notes, record.source]) note(sheet, ++next, text, width, 6);

  // 2장: 고칠 일과 끝낸 기록
  const plan = open("개선 계획", "개선 계획", PLAN_COLUMNS, 3, "landscape");
  plan.sheet.getRow(1).height = 32;
  plan.sheet.getRow(2).height = 6;
  let end = table(plan.sheet, 3, PLAN_COLUMNS, record.plans.map((row) => [row.no, row.area, row.question, row.answer, row.today, row.fix, row.proof, row.laws]));
  for (const text of record.plans.length > 0 ? [record.lawNote, LAW_NAME] : [NO_PLAN]) note(plan.sheet, ++end, text, plan.width, PLAN_COLUMNS.length);
  return book;
}

export const recordFileName = (record: CheckRecord) => `${[record.fileName, record.answeredOn].filter(Boolean).join("_")}.xlsx`;

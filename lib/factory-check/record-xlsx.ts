import type { Cell, Worksheet } from "exceljs";

import { LAW_NAME, NO_PLAN, type CheckRecord, type RecordPlan } from "./record";

// 브라우저 안에서만 만든다. 서버로 아무것도 보내지 않는다.

const INK = { argb: "FF1B1C1E" };
const FONT = { name: "맑은 고딕", size: 10, color: INK };
const HEAD = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE2E6EA" } };
const WARN = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFDF6D2" } };
const LINE = { style: "thin" as const, color: { argb: "FFB9C0C7" } };
const BOX = { top: LINE, left: LINE, bottom: LINE, right: LINE };

const CHECK_COLUMNS = [["번호", 6], ["위험", 25], ["점검 내용", 60], ["점검 결과", 14], ["메모", 14], ["", 14]] as const;
/** 개선 계획은 한 건이 한 묶음이고, 왼쪽 두 칸 아래가 고치기 전 사진, 오른쪽 두 칸 아래가 고친 뒤 사진이다 */
const PLAN_WIDTHS = [11, 32, 11, 32];
const PHOTO_HEIGHT = 132;
const PLAN_ROW = 20;
/** A4 세로에서 여백을 뺀 높이(pt). 한 묶음이 두 쪽으로 갈라지지 않게 여기서 쪽을 나눈다 */
const PAGE_HEIGHT = 740;
const GAP = 12;
const MARGINS = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };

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

const noteHeight = (text: string, width: number) => lines(text, width) * 16 + 4;

function note(sheet: Worksheet, row: number, text: string, width: number, columns: number) {
  sheet.mergeCells(row, 1, row, columns);
  const cell = sheet.getCell(row, 1);
  cell.value = text;
  cell.font = FONT;
  cell.alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(row).height = noteHeight(text, width);
}

function table(sheet: Worksheet, start: number, columns: readonly (readonly [string, number])[], rows: (string | number)[][]) {
  columns.forEach(([label], index) => put(sheet.getCell(start, index + 1), label, true));
  sheet.getRow(start).height = 24;
  rows.forEach((values, offset) => {
    const row = sheet.getRow(start + 1 + offset);
    columns.forEach(([label], index) => {
      const cell = row.getCell(index + 1);
      put(cell, values[index] ?? "", false, label === "번호" || label === "점검 결과");
      if (label === "점검 결과" && (values[index] === "개선 필요" || values[index] === "확인 필요")) cell.fill = WARN;
    });
    row.height = Math.max(...columns.map(([, width], index) => lines(String(values[index] ?? ""), width))) * 16 + 6;
  });
  return start + 1 + rows.length;
}

/** 한 건을 표 한 묶음으로 적고 다음 행과 묶음 높이를 돌려준다 */
function planCard(sheet: Worksheet, start: number, plan: RecordPlan) {
  let row = start;
  let total = 0;
  const finish = (height: number) => {
    sheet.getRow(row).height = height;
    total += height;
    row += 1;
  };
  const merge = (from: number, to: number) => {
    for (let column = from; column <= to; column += 1) sheet.getCell(row, column).border = BOX;
    sheet.mergeCells(row, from, row, to);
  };
  const wide = (label: string, text: string) => {
    put(sheet.getCell(row, 1), label, true);
    merge(2, 4);
    put(sheet.getCell(row, 2), text);
    finish(Math.max(PLAN_ROW, lines(text, PLAN_WIDTHS[1] + PLAN_WIDTHS[2] + PLAN_WIDTHS[3]) * 16 + 4));
  };
  const half = (left: string, right: string) => {
    [left, right].forEach((label, index) => {
      put(sheet.getCell(row, index * 2 + 1), label, true);
      const cell = sheet.getCell(row, index * 2 + 2);
      put(cell, "");
      if (label === "끝낼 날" || label === "끝낸 날") cell.numFmt = "yyyy-mm-dd";
    });
    finish(PLAN_ROW);
  };

  put(sheet.getCell(row, 1), `${plan.no}번`, true);
  merge(2, 3);
  put(sheet.getCell(row, 2), plan.area, true);
  put(sheet.getCell(row, 4), plan.answer, false, true);
  sheet.getCell(row, 4).fill = WARN;
  finish(PLAN_ROW);
  wide("점검 내용", plan.question);
  wide("오늘 할 일", plan.today);
  wide("개선 대책", plan.fix);
  wide("남길 기록", plan.proof);
  wide("관련 조문", plan.laws);
  half("담당자", "끝낼 날");
  merge(1, 2);
  put(sheet.getCell(row, 1), "고치기 전 사진", true);
  merge(3, 4);
  put(sheet.getCell(row, 3), "고친 뒤 사진", true);
  finish(PLAN_ROW);
  merge(1, 2);
  merge(3, 4);
  finish(PHOTO_HEIGHT);
  half("끝낸 날", "확인자");
  return { next: row, height: total };
}

export async function buildRecordWorkbook(record: CheckRecord) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  book.creator = "SafeClaw";

  const open = (name: string, title: string, columns: readonly (readonly [string, number])[], headRow: number) => {
    const sheet = book.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: headRow, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, printTitlesRow: `${headRow}:${headRow}`, margins: MARGINS },
      headerFooter: { oddFooter: "&C&P / &N" },
    });
    columns.forEach(([, width], index) => { sheet.getColumn(index + 1).width = width; });
    sheet.getCell(1, 1).value = title;
    sheet.getCell(1, 1).font = { ...FONT, size: 18, bold: true };
    sheet.getCell(1, 1).alignment = { vertical: "middle" };
    return { sheet, width: columns.reduce((sum, [, width]) => sum + width, 0) };
  };

  // 1장: 사업장·결재 칸과 모든 문항의 답
  // 세로. 글씨가 너무 작아지지 않게 폭만 맞추고 길면 다음 쪽으로 넘긴다. 메모를 두 열로 나눠 결재 세 칸의 폭을 맞췄다
  const { sheet, width } = open("점검 기록", record.title, CHECK_COLUMNS, 7);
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
  const plan = book.addWorksheet("개선 계획", {
    views: [{ showGridLines: false }],
    // 폭만 맞춘다. 세로까지 맞추면 엑셀이 쪽 나눔을 무시한다
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: MARGINS },
    headerFooter: { oddFooter: "&C&P / &N" },
  });
  PLAN_WIDTHS.forEach((value, index) => { plan.getColumn(index + 1).width = value; });
  const planWidth = PLAN_WIDTHS.reduce((sum, value) => sum + value, 0);
  plan.mergeCells("A1:D1");
  plan.getCell(1, 1).alignment = { vertical: "middle" };
  plan.getCell(1, 1).value = "개선 계획";
  plan.getCell(1, 1).font = { ...FONT, size: 18, bold: true };
  plan.getRow(1).height = 32;
  if (record.plans.length === 0) {
    note(plan, 2, NO_PLAN, planWidth, 4);
    return book;
  }
  note(plan, 2, "사진은 빈칸을 누르고 「삽입」의 「그림」으로 넣은 뒤 칸에 맞게 줄이세요.", planWidth, 4);
  let end = 3;
  let used = 32 + (plan.getRow(2).height ?? 0);
  const notes = [record.lawNote, LAW_NAME];
  const notesHeight = notes.reduce((sum, text) => sum + noteHeight(text, planWidth), 0);
  for (const entry of record.plans) {
    const card = planCard(plan, end, entry);
    const after = card.next;
    // 마지막 안내문만 다음 쪽으로 넘어가지 않게 마지막 묶음에 붙여 센다
    const height = card.height + (entry === record.plans.at(-1) ? GAP + notesHeight : 0);
    if (used + height > PAGE_HEIGHT) {
      plan.getRow(end - 1).addPageBreak();
      used = 0;
    }
    used += height + GAP;
    plan.getRow(after).height = GAP;
    end = after + 1;
  }
  for (const text of notes) note(plan, end++, text, planWidth, 4);
  return book;
}

export const recordFileName = (record: CheckRecord) => `${[record.fileName, record.answeredOn].filter(Boolean).join("_")}.xlsx`;

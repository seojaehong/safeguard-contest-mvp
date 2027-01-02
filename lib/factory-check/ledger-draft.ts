import type { DataValidation, Worksheet } from "exceljs";

import { CHECK_HAZARDS, HAZARD_TASKS } from "./hazards";
import { LAW_NAME, lawCell } from "./record";
import type { CheckArea, FactoryCheckState } from "./result";
import { FONT, MARGINS, noteHeight, lines, put, WARN } from "./xlsx-cells";

// 점검 답을 위험성평가표 초안으로 옮긴다. 브라우저 안에서만 만들고 서버로 아무것도 보내지 않는다.
// 위험성의 크기와 허용 가능 여부, 근로자 참여는 사업장이 정하는 것이라 비워 둔다(산업안전보건법 제36조).
// 머리글은 「가진 평가표 올리기」가 읽는 이름을 쓴다. tests/factory-check-ledger-draft.test.ts 가 실제로 읽혀 본다.

export type LedgerDraftRow = { task: string; hazard: string; harm: string; laws: string; control: string; measure: string; note: string };

const NOTE = { yes: "사전점검 적정", no: "사전점검 개선 필요", unsure: "현장에서 먼저 확인" } as const;

/** 고른 위험의 답한 문항만. 「해당 없음」과 답하지 않은 문항은 넣지 않는다 */
export function ledgerDraftRows(state: FactoryCheckState, areas: readonly CheckArea[]): LedgerDraftRow[] {
  return areas
    .filter((area) => state.areas.includes(area.id))
    .flatMap((area) => area.items.flatMap((item) => {
      const answer = state.answers[item.id];
      const entry = CHECK_HAZARDS[item.id];
      if (!entry || !answer || answer === "skip") return [];
      return [{
        task: HAZARD_TASKS[area.id],
        hazard: entry.hazard,
        harm: entry.harm,
        laws: lawCell(item),
        control: answer === "yes" ? entry.control : "",
        measure: answer === "no" ? item.fix : "",
        note: NOTE[answer],
      }];
    }));
}

const COLUMNS = [
  ["번호", 5], ["작업", 14], ["유해·위험요인", 32], ["재해형태", 10], ["관련 근거", 18], ["현재 안전조치", 22], ["위험성", 8], ["허용 가능 여부", 10],
  ["개선대책", 34], ["개선 후 위험성", 9], ["담당자", 9], ["개선 예정일", 11], ["개선 완료일", 11], ["비고", 12],
] as const;
const WIDTH = COLUMNS.reduce((sum, [, width]) => sum + width, 0);
/** 사업장이 채울 칸. 비어 있으면 눈에 띄게 둔다 */
const TO_FILL = new Set(["작업", "현재 안전조치", "위험성", "허용 가능 여부", "개선대책"]);
const DATES = new Set(["개선 예정일", "개선 완료일"]);
const CHOICES: Record<string, string> = { "위험성": "상,중,하", "개선 후 위험성": "상,중,하", "허용 가능 여부": "허용,불가" };
const HEAD_ROW = 7;
/** 점검하지 않은 작업을 적을 빈 줄 */
const SPARE_ROWS = 5;

const GUIDE = [
  "사전점검에서 옮긴 초안입니다. 노란 칸(작업, 현재 안전조치, 위험성, 허용 가능 여부, 개선대책)은 현장을 본 뒤 작업하는 사람과 함께 정해 적으세요.",
  "사전점검은 주요 위험만 다룹니다. 점검하지 않은 기계와 작업의 위험도 아래 빈 줄에 더해 적어야 합니다.",
];

function line(sheet: Worksheet, row: number, text: string) {
  sheet.mergeCells(row, 1, row, COLUMNS.length);
  const cell = sheet.getCell(row, 1);
  cell.value = text;
  cell.font = FONT;
  cell.alignment = { vertical: "middle", wrapText: true };
  sheet.getRow(row).height = noteHeight(text, WIDTH);
}

export async function buildLedgerDraftWorkbook(rows: readonly LedgerDraftRow[]) {
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  book.creator = "SafeClaw";
  const sheet = book.addWorksheet("위험성평가표", {
    views: [{ state: "frozen", ySplit: HEAD_ROW, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, printTitlesRow: `${HEAD_ROW}:${HEAD_ROW}`, margins: MARGINS },
    headerFooter: { oddFooter: "&C&P / &N" },
  });
  COLUMNS.forEach(([, width], index) => { sheet.getColumn(index + 1).width = width; });
  sheet.mergeCells(1, 1, 1, COLUMNS.length);
  sheet.getCell(1, 1).value = "위험성평가표 (초안)";
  sheet.getCell(1, 1).font = { ...FONT, size: 18, bold: true };
  sheet.getCell(1, 1).alignment = { vertical: "middle" };
  sheet.getRow(1).height = 34;
  GUIDE.forEach((text, index) => line(sheet, 2 + index, text));

  // 시행규칙 제37조의4제1항의 기록사항: 실시 시기와 담당자, 참여한 근로자와 근로자대표
  const info = [
    [4, "사업장", 1, 2, 3, 4], [4, "위험성평가 실시일", 5, 5, 6, 8], [4, "위험성평가 담당자", 9, 9, 10, 14],
    [5, "참여 근로자", 1, 2, 3, 8], [5, "참여 근로자대표", 9, 9, 10, 14],
  ] as const;
  for (const [row, label, headFrom, headTo, from, to] of info) {
    for (let column = headFrom; column <= to; column += 1) put(sheet.getCell(row, column), "");
    if (headTo > headFrom) sheet.mergeCells(row, headFrom, row, headTo);
    sheet.mergeCells(row, from, row, to);
    put(sheet.getCell(row, headFrom), label, true);
  }
  sheet.getRow(4).height = 28;
  sheet.getRow(5).height = 28;
  sheet.getRow(6).height = 6;

  COLUMNS.forEach(([label], index) => put(sheet.getCell(HEAD_ROW, index + 1), label, true));
  sheet.getRow(HEAD_ROW).height = 34;
  const blank: LedgerDraftRow = { task: "", hazard: "", harm: "", laws: "", control: "", measure: "", note: "" };
  [...rows, ...Array.from({ length: SPARE_ROWS }, () => blank)].forEach((entry, offset) => {
    const row = sheet.getRow(HEAD_ROW + 1 + offset);
    const values = [entry.hazard ? offset + 1 : "", entry.task, entry.hazard, entry.harm, entry.laws, entry.control, "", "", entry.measure, "", "", "", "", entry.note];
    COLUMNS.forEach(([label, width], index) => {
      const cell = row.getCell(index + 1);
      put(cell, values[index], false, width < 10);
      // 이미 적정하다고 답한 줄은 개선대책이 없어도 된다
      if (entry.hazard && !values[index] && TO_FILL.has(label) && !(label === "개선대책" && entry.control)) cell.fill = WARN;
      if (DATES.has(label)) cell.numFmt = "yyyy-mm-dd";
      if (CHOICES[label]) cell.dataValidation = { type: "list", allowBlank: true, formulae: [`"${CHOICES[label]}"`] } satisfies DataValidation;
    });
    row.height = Math.max(...COLUMNS.map(([, width], index) => lines(String(values[index]), width)), entry.hazard ? 1 : 2) * 15 + 6;
  });
  const end = HEAD_ROW + 1 + rows.length + SPARE_ROWS;
  line(sheet, end + 1, `${LAW_NAME} 관련 근거는 참고이며 정확한 기준은 조문에서 확인하세요.`);
  return book;
}

export const ledgerDraftFileName = (answeredOn?: string) => `${["위험성평가표_초안", answeredOn].filter(Boolean).join("_")}.xlsx`;

import type { Cell } from "exceljs";

// 점검 기록과 위험성평가표 초안이 함께 쓰는 칸 모양

const INK = { argb: "FF1B1C1E" };
export const FONT = { name: "맑은 고딕", size: 10, color: INK };
export const HEAD = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE2E6EA" } };
export const WARN = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFDF6D2" } };
export const LINE = { style: "thin" as const, color: { argb: "FFB9C0C7" } };
export const BOX = { top: LINE, left: LINE, bottom: LINE, right: LINE };
export const MARGINS = { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };

/** 병합한 칸은 엑셀이 높이를 맞춰 주지 않아, 한글을 두 칸 폭으로 세어 줄 수를 어림한다 */
export function lines(text: string, width: number) {
  const units = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0xff ? 2 : 1), 0);
  return Math.max(1, Math.ceil((units * 1.12) / width));
}

export function put(cell: Cell, value: string | number, head = false, center = head) {
  cell.value = value;
  cell.font = { ...FONT, bold: head };
  cell.border = BOX;
  cell.alignment = { vertical: "middle", horizontal: center ? "center" : "left", wrapText: true };
  if (head) cell.fill = HEAD;
}

export const noteHeight = (text: string, width: number) => lines(text, width) * 16 + 4;

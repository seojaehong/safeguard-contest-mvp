// 역방향 매핑 — 원장 → 원본 서식 사본(FR-08, G4 판정표 Act on 1).
// 결과는 작업자 xlsx.fill 인자(cells·rows)다. 파일은 작업자가 채운다.
//   · 제자리 갱신: 바인딩 칸 중 원값과 달라진 칸만 쓴다(원래 자료형 유지). 그대로인 칸은 건드리지 않는다.
//   · 수식 칸·병합 종속 칸은 쓰지 않고 충돌로 돌린다(엔진도 병합 종속 칸은 건너뛴다).
//   · 위험요인 ID 는 같은 행, 사용 범위·인쇄영역 밖 열에 머리 표지와 함께 싣는다(인쇄되지 않는다).
//   · 원장에서 빠진 행은 지우지 않고 ID 열에 표시한다. 사람이 더한 행은 자료 끝 아래에 행을 넣어 추가한다.
import type { FillCell, FillRows, FillValue, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { parseCheckbox, readCheckbox, writeCheckbox } from "@/lib/risk-v0/checkbox-notation";
import { threeLevelGrade } from "@/lib/risk-v0/scale-registry";
import {
  HAZARD_ID_MARKER,
  colToNumber,
  numberToCol,
  rangeEnd,
  type CellOriginal,
  type LedgerField,
  type ScaleAxis,
  type SheetBinding,
  type SheetInfoLite
} from "@/lib/risk-v0/sheet-binding";

export const MISSING_ROW_MARK = "SAFECLAW: 원장에 없음";

/** 체크 칸 낱말 맞추기 — 같은 글이거나 3단계 표기 별칭(상·고·빨강 등)이 같은 등급이면 같은 칸 */
function sameGrade(label: string, next: string): boolean {
  if (label === next) return true;
  const a = threeLevelGrade(label);
  return a !== null && a === threeLevelGrade(next);
}

export type WritebackRow = {
  hazardId: string | null;
  /** 원본 행 번호. 사람이 더한 행은 null */
  anchorRow: number | null;
  /** 바인딩 때의 원값(raw_values.cells) */
  cells: Record<string, CellOriginal>;
  /** 원장의 지금 값 */
  fields: Partial<Record<LedgerField, string>>;
  scale: Partial<Record<ScaleAxis, XlsxRaw>>;
};

export type WritebackConflict = { row: number; col: string; reason: string };

export type WritebackPlan = {
  idColumn: string;
  cells: FillCell[];
  rows: FillRows | null;
  conflicts: WritebackConflict[];
  counts: { updatedCells: number; idCells: number; newRows: number; missingMarked: number };
};

function text(value: XlsxRaw | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

const NUMERIC = /^-?\d+(?:\.\d+)?$/u;

/** 원래 칸이 숫자였거나 비어 있었으면 숫자 글자를 숫자로 쓴다. 빈 글자는 빈 칸(null). */
function toCellValue(next: XlsxRaw, before: XlsxRaw): FillValue {
  if (next === null || next === "") return null;
  if (typeof next === "string" && NUMERIC.test(next.trim()) && (typeof before === "number" || before === null)) return Number(next.trim());
  return next;
}

/** ID 열 = 이미 실린 ID 열, 없으면 사용 범위·인쇄영역·바인딩 열 중 가장 오른쪽 다음 열 */
export function chooseIdColumn(binding: SheetBinding, sheet: SheetInfoLite): string {
  if (binding.idColumn) return binding.idColumn;
  const ends = [rangeEnd(sheet.dims)?.col, sheet.printArea ? rangeEnd(sheet.printArea)?.col : undefined, ...binding.columns.map((c) => c.col)]
    .filter((c): c is string => typeof c === "string")
    .map(colToNumber);
  return numberToCol(Math.max(1, ...ends) + 1);
}

function currentValue(row: WritebackRow, target: string): XlsxRaw | undefined {
  if (target.startsWith("field:")) return row.fields[target.slice("field:".length) as LedgerField];
  if (target.startsWith("scale:")) return row.scale[target.slice("scale:".length) as ScaleAxis];
  return undefined;
}

export function planWriteback(input: {
  binding: SheetBinding;
  sheet: SheetInfoLite;
  rows: readonly WritebackRow[];
  /** 바인딩 때 채택한 원본 행(빠진 행 표시용) */
  adoptedRows: readonly number[];
}): WritebackPlan {
  const { binding } = input;
  const sheetName = binding.sheet;
  const idColumn = chooseIdColumn(binding, input.sheet);
  const bound = binding.columns.filter((c) => c.target.startsWith("field:") || c.target.startsWith("scale:"));
  const cells: FillCell[] = [];
  const conflicts: WritebackConflict[] = [];
  const counts = { updatedCells: 0, idCells: 0, newRows: 0, missingMarked: 0 };

  if (!binding.idColumn) {
    cells.push({ sheet: sheetName, cell: `${idColumn}${binding.headerRows[binding.headerRows.length - 1]}`, value: HAZARD_ID_MARKER });
  }

  const anchored = new Set<number>();
  const added: WritebackRow[] = [];
  for (const row of input.rows) {
    if (row.anchorRow === null) {
      added.push(row);
      continue;
    }
    anchored.add(row.anchorRow);
    for (const column of bound) {
      const next = currentValue(row, column.target);
      if (next === undefined) continue;
      const before = row.cells[column.col] ?? { raw: null };
      if (text(next) === text(before.raw)) continue;
      // 체크 칸 표기(☑□□ 상 중 하) — 체크된 낱말이 같으면 그대로, 다르면 원래 모양에서 체크만 옮긴다. 낱말을 못 찾으면 충돌
      const checkbox = column.target.startsWith("scale:") && typeof before.raw === "string" && parseCheckbox(before.raw) ? before.raw : null;
      if (checkbox !== null) {
        if (text(next) === text(readCheckbox(checkbox))) continue;
        const toggled = before.formula === undefined && !before.mergedFrom ? writeCheckbox(checkbox, next, sameGrade) : null;
        if (toggled === null) {
          conflicts.push({ row: row.anchorRow, col: column.col, reason: before.formula !== undefined ? "수식 칸이라 쓰지 않음" : before.mergedFrom ? `병합 칸(${before.mergedFrom})의 일부라 쓰지 않음` : `체크 칸 표기에 「${text(next)}」 칸이 없어 쓰지 않음` });
          continue;
        }
        cells.push({ sheet: sheetName, cell: `${column.col}${row.anchorRow}`, value: toggled });
        counts.updatedCells++;
        continue;
      }
      if (before.mergedFrom) {
        conflicts.push({ row: row.anchorRow, col: column.col, reason: `병합 칸(${before.mergedFrom})의 일부라 쓰지 않음` });
        continue;
      }
      if (before.formula !== undefined) {
        conflicts.push({ row: row.anchorRow, col: column.col, reason: "수식 칸이라 쓰지 않음" });
        continue;
      }
      cells.push({ sheet: sheetName, cell: `${column.col}${row.anchorRow}`, value: toCellValue(next, before.raw) });
      counts.updatedCells++;
    }
    if (row.hazardId) {
      cells.push({ sheet: sheetName, cell: `${idColumn}${row.anchorRow}`, value: row.hazardId });
      counts.idCells++;
    }
  }

  for (const row of input.adoptedRows) {
    if (anchored.has(row)) continue;
    cells.push({ sheet: sheetName, cell: `${idColumn}${row}`, value: MISSING_ROW_MARK });
    counts.missingMarked++;
  }

  let rows: FillRows | null = null;
  if (added.length > 0) {
    const columns: Record<string, string> = {};
    for (const column of bound) columns[column.col] = column.target;
    columns[idColumn] = "hazard_id";
    rows = {
      sheet: sheetName,
      startRow: binding.dataEndRow + 1,
      overflow: "insertRows",
      columns,
      data: added.map((row) => {
        const record: Record<string, FillValue | undefined> = { hazard_id: row.hazardId ?? undefined };
        for (const column of bound) {
          const next = currentValue(row, column.target);
          if (next !== undefined) record[column.target] = toCellValue(next, null);
        }
        return record;
      })
    };
    counts.newRows = added.length;
    counts.idCells += added.filter((r) => r.hazardId).length;
  }

  return { idColumn, cells, rows, conflicts, counts };
}

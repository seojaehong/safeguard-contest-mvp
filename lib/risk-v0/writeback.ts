// 역방향 매핑 — 원장 → 원본 서식 사본(FR-08, G4 판정표 Act on 1).
// 결과는 작업자 xlsx.fill 인자(cells·rows)다. 파일은 작업자가 채운다.
//   · 제자리 갱신: 바인딩 칸 중 원값과 달라진 칸만 쓴다(원래 자료형 유지). 그대로인 칸은 건드리지 않는다.
//   · 수식 칸·병합 종속 칸은 쓰지 않고 충돌로 돌린다(엔진도 병합 종속 칸은 건너뛴다).
//   · 위험요인 ID 는 같은 행, 사용 범위·인쇄영역 밖 열에 머리 표지와 함께 싣는다(인쇄되지 않는다).
//   · 원장에서 빠진 행은 지우지 않고 ID 열에 표시한다. 사람이 더한 행은 자료 끝 아래에 행을 넣어 추가한다.
import type { FillCell, FillRows, FillValue, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { parseCheckbox, readCheckbox, writeCheckbox } from "@/lib/risk-v0/checkbox-notation";
import { threeLevelGrade } from "@/lib/risk-v0/scale-registry";
import { isCheckMark, joinOwnerDue, mergeCheckColumns, splitOwnerDue, splitPhaseCell, splitPhaseTriple, splitScoreGrade, writtenScore } from "@/lib/risk-v0/multi-value";
import {
  HAZARD_ID_MARKER,
  checkLabel,
  colToNumber,
  numberToCol,
  parseAcceptable,
  rangeEnd,
  type CellOriginal,
  type LedgerField,
  type ScaleAxis,
  type SheetBinding,
  type SheetInfoLite
} from "@/lib/risk-v0/sheet-binding";
import type { RiskV0Acceptable } from "@/lib/risk-v0/row";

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
  /** 원장 허용 여부. 없으면 허용 여부 열을 쓰지 않는다 */
  acceptable?: RiskV0Acceptable;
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

const GRADE_CONFLICT = "점수와 등급을 한 칸에 적은 칸이라 등급을 다시 적어야 해 쓰지 않음 — 확인 필요";
const PHASE_OF: Partial<Record<string, { likelihood: ScaleAxis; severity: ScaleAxis }>> = {
  "scale:riskLevel": { likelihood: "likelihood", severity: "severity" },
  "scale:residualRiskLevel": { likelihood: "residualLikelihood", severity: "residualSeverity" }
};

/**
 * 한 칸에 여러 값을 적었던 칸의 되쓰기 값. null = 합친 칸이 아님(보통 규칙대로), "same" = 나눈 값이 그대로라 쓰지 않음.
 *   · 「1 · 4 · 4」·「1 × 4 = 4」 → 원래 구분 기호로 다시 합친다. 등급까지 적은 식(「… = 10\n높은 위험」)·「9\n(Ⅲ)」은 등급을 모르므로 충돌.
 *   · 「담당\n기한」(담당·기한 중 하나만 묶임) → 「담당\n기한…」으로 다시 합친다.
 */
function combinedNext(row: WritebackRow, target: string, beforeRaw: XlsxRaw, targets: ReadonlySet<string>): "same" | { value: string } | { conflict: string } | null {
  if (typeof beforeRaw !== "string") return null;
  const phase = PHASE_OF[target];
  if (phase) {
    const next = currentValue(row, target);
    const l = row.scale[phase.likelihood];
    const s = row.scale[phase.severity];
    const parsed = splitPhaseCell(beforeRaw);
    if (parsed) {
      if (text(l) === String(parsed.likelihood) && text(s) === String(parsed.severity) && writtenScore(next) === parsed.riskLevel) return "same";
      if (parsed.grade !== null) return { conflict: GRADE_CONFLICT };
      if (!text(l).trim() || !text(s).trim() || !text(next).trim()) return { conflict: "가능성·중대성·위험성을 한 칸에 적은 칸인데 값이 비어 다시 합치지 않음 — 확인 필요" };
      const dot = /\s*[·•ㆍ]\s*/u.exec(beforeRaw);
      if (splitPhaseTriple(beforeRaw) && dot) return { value: [l, s, next].map((v) => text(v).trim()).join(dot[0]) };
      const op = /\s*[×xX*]\s*/u.exec(beforeRaw)?.[0] ?? " × ";
      const eq = /\s*=\s*/u.exec(beforeRaw)?.[0] ?? " = ";
      return { value: `${text(l).trim()}${op}${text(s).trim()}${eq}${text(next).trim()}` };
    }
    const scoreGrade = splitScoreGrade(beforeRaw);
    if (scoreGrade) return writtenScore(next) === scoreGrade.score ? "same" : { conflict: GRADE_CONFLICT };
    return null;
  }
  if ((target === "field:owner" || target === "field:due") && targets.has("field:owner") !== targets.has("field:due")) {
    const parsed = splitOwnerDue(beforeRaw);
    if (!parsed) return null;
    const owner = text(row.fields.owner);
    const due = text(row.fields.due);
    if (owner.trim() === parsed.owner && due.trim() === parsed.due) return "same";
    return { value: joinOwnerDue(owner, due) };
  }
  return null;
}

const SYMBOL = /^[O○◯X×✕✗]$/u;
const ACCEPTABLE_NAME: Record<RiskV0Acceptable, string> = { acceptable: "허용", unacceptable: "불가", conditional: "조건부 허용", unknown: "미정" };

/**
 * 허용 여부 칸에 쓸 값 — 원래 칸(비었으면 같은 열의 다른 칸)의 표기를 따른다.
 *   · 체크 칸(☐허용 ☑불가) → 체크만 옮긴다 · 기호(O/X·○/×) → 기호 · 낱말 → 「허용/불가」·「허용 가능/허용 불가」·「가능/불가」 계열
 *   · 미정 → 빈 칸(체크 칸은 모두 끔). 표기로 나타낼 수 없으면(기호에 조건부) 충돌
 */
function acceptableCell(next: RiskV0Acceptable, notation: string): { value: FillValue } | { conflict: string } {
  if (parseCheckbox(notation)) {
    const toggled = writeCheckbox(notation, next === "unknown" ? null : next, (label, want) => parseAcceptable(label) === want);
    return toggled === null ? { conflict: `체크 칸 표기에 「${ACCEPTABLE_NAME[next]}」 칸이 없어 쓰지 않음 — 확인 필요` } : { value: toggled };
  }
  if (next === "unknown") return { value: null };
  const trimmed = notation.trim();
  if (SYMBOL.test(trimmed)) {
    if (next === "conditional") return { conflict: "O/X 기호로 적는 칸이라 「조건부 허용」을 적지 않음 — 확인 필요" };
    const round = /[○◯×]/u.test(trimmed);
    return { value: next === "acceptable" ? (round ? "○" : "O") : round ? "×" : "X" };
  }
  if (/허용\s*(가능|불가)/u.test(trimmed)) return { value: { acceptable: "허용 가능", unacceptable: "허용 불가", conditional: "조건부 허용" }[next] };
  // 「불가」 하나만으로는 짝(허용/가능)을 모른다 — 흔한 「허용/불가」로 쓴다
  if (trimmed === "가능") return { value: { acceptable: "가능", unacceptable: "불가", conditional: "조건부 가능" }[next] };
  return { value: ACCEPTABLE_NAME[next] };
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
  const checks = binding.columns.filter((c) => c.target === "check");
  const targets = new Set(binding.columns.map((c) => c.target));
  // 허용 여부 열(묶였을 때만) — 빈 칸·새 행은 같은 열에서 처음 글자가 있는 칸의 표기를 따른다
  const acceptableCol = binding.columns.find((c) => c.target === "acceptable")?.col ?? null;
  const columnNotation = acceptableCol ? (input.rows.map((r) => text(r.cells[acceptableCol]?.raw).trim()).find((t) => t) ?? "") : "";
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
      let next = currentValue(row, column.target);
      if (next === undefined) continue;
      const before = row.cells[column.col] ?? { raw: null };
      if (text(next) === text(before.raw)) continue;
      // 한 칸에 여러 값을 적은 칸(세 값·식·점수+등급·담당+기한) — 나눈 값이 그대로면 쓰지 않고, 바뀌면 같은 모양으로 다시 합친다
      const combined = combinedNext(row, column.target, before.raw, targets);
      if (combined === "same") continue;
      if (combined !== null && "conflict" in combined) {
        conflicts.push({ row: row.anchorRow, col: column.col, reason: combined.conflict });
        continue;
      }
      if (combined !== null) next = combined.value;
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
    // 허용 여부 — 원래 칸을 읽은 값과 같으면 그대로(못 읽는 글자를 미정으로 지우지 않는다), 다르면 원래 표기로 쓴다
    if (acceptableCol && row.acceptable !== undefined) {
      const before = row.cells[acceptableCol] ?? { raw: null };
      if (parseAcceptable(before.raw) !== row.acceptable) {
        const written = acceptableCell(row.acceptable, text(before.raw).trim() || columnNotation);
        const blocked = before.formula !== undefined ? "수식 칸이라 쓰지 않음" : before.mergedFrom ? `병합 칸(${before.mergedFrom})의 일부라 쓰지 않음` : "conflict" in written ? written.conflict : null;
        if (blocked !== null) conflicts.push({ row: row.anchorRow, col: acceptableCol, reason: blocked });
        else if ("value" in written) {
          cells.push({ sheet: sheetName, cell: `${acceptableCol}${row.anchorRow}`, value: written.value });
          counts.updatedCells++;
        }
      }
    }
    // 체크 열(「적정 | 보완 | 해당없음」 √) — 결과가 바인딩 때 모은 값과 같으면 그대로, 다르면 √ 를 옮긴다
    if (checks.length >= 2 && !targets.has("scale:riskLevel")) {
      const original = mergeCheckColumns(checks.map((c) => ({ label: checkLabel(c.header), raw: row.cells[c.col]?.raw ?? null })));
      const result = text(row.scale.riskLevel).trim();
      // 결과에 맞는 점검 열이 없으면(적정/미흡 열에 O·X 등) 기존 √ 를 지우지 않고 알린다(261217 재홍님 허가)
      if (result && result !== text(original).trim() && !checks.some((c) => checkLabel(c.header) === result)) {
        conflicts.push({ row: row.anchorRow, col: checks[0].col, reason: `결과 「${result}」에 맞는 점검 열이 없어 그대로 둠` });
      } else if (result !== text(original).trim()) {
        const mark = checks.map((c) => row.cells[c.col]?.raw).find((raw) => isCheckMark(raw));
        for (const column of checks) {
          const before = row.cells[column.col] ?? { raw: null };
          const want = checkLabel(column.header) === result;
          if (isCheckMark(before.raw) === want) continue;
          if (before.mergedFrom || before.formula !== undefined) {
            conflicts.push({ row: row.anchorRow, col: column.col, reason: before.formula !== undefined ? "수식 칸이라 쓰지 않음" : `병합 칸(${before.mergedFrom})의 일부라 쓰지 않음` });
            continue;
          }
          cells.push({ sheet: sheetName, cell: `${column.col}${row.anchorRow}`, value: want ? (typeof mark === "string" ? mark.trim() : "√") : null });
          counts.updatedCells++;
        }
      }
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
    for (const column of checks) columns[column.col] = `check:${column.col}`;
    if (acceptableCol) columns[acceptableCol] = "acceptable";
    columns[idColumn] = "hazard_id";
    // 담당·기한 중 하나만 묶였으면(한 칸에 둘을 적는 서식) 새 행도 「담당\n기한」으로 적는다
    const ownerDueTarget = targets.has("field:owner") !== targets.has("field:due") ? (targets.has("field:due") ? "field:due" : "field:owner") : null;
    rows = {
      sheet: sheetName,
      startRow: binding.dataEndRow + 1,
      overflow: "insertRows",
      columns,
      data: added.map((row) => {
        const record: Record<string, FillValue | undefined> = { hazard_id: row.hazardId ?? undefined };
        for (const column of bound) {
          const next = column.target === ownerDueTarget && text(row.fields.owner).trim() && text(row.fields.due).trim() ? joinOwnerDue(text(row.fields.owner), text(row.fields.due)) : currentValue(row, column.target);
          if (next !== undefined) record[column.target] = toCellValue(next, null);
        }
        if (checks.length >= 2 && !targets.has("scale:riskLevel")) {
          for (const column of checks) record[`check:${column.col}`] = checkLabel(column.header) === text(row.scale.riskLevel).trim() ? "√" : null;
        }
        if (acceptableCol && row.acceptable !== undefined && row.acceptable !== "unknown") {
          const written = acceptableCell(row.acceptable, columnNotation);
          if ("value" in written && written.value !== null) record.acceptable = written.value;
        }
        return record;
      })
    };
    counts.newRows = added.length;
    counts.idCells += added.filter((r) => r.hazardId).length;
  }

  return { idColumn, cells, rows, conflicts, counts };
}

/** 되쓰기가 바꾸려는 칸 주소 전부 — 제자리 칸 + 덧붙이는 행에서 값이 있는 칸(비교기 intended 용) */
export function writebackIntendedCells(plan: Pick<WritebackPlan, "cells" | "rows">): string[] {
  const out = plan.cells.map((c) => c.cell);
  if (plan.rows) {
    const { startRow, columns, data } = plan.rows;
    data.forEach((record, i) => {
      for (const [col, key] of Object.entries(columns)) if (record[key] !== undefined) out.push(`${col}${startRow + i}`);
    });
  }
  return out;
}

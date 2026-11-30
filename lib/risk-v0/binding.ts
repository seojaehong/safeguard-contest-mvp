// 엔진 추출 결과(extract_xlsx_rows_bytes) → v0 행. 열 바인딩으로 옮기고 못 옮긴 행은 따로 돌린다.
// 불변식: 입력 행 수 = adopted + excluded + unresolved(조용히 빠지는 행이 없다).
// 원값은 글자 그대로 raw 에 둔다. 'clear' 열(서명·도장)의 값은 결과 어디에도 옮기지 않는다.
import type { ExtractXlsxRowsResult, ExtractedXlsxRow, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { isSha256, type RiskV0Row } from "@/lib/risk-v0/row";
import type { ScaleId } from "@/lib/risk-v0/scale-registry";

/** 바인딩으로 채울 수 있는 글자 칸. */
export const BINDABLE_TEXT_FIELDS = [
  "location",
  "process",
  "task",
  "equipment",
  "hazardCategory",
  "cause",
  "accidentType",
  "hazard",
  "identificationMethod",
  "currentControls",
  "controlMeasure",
  "legalRequirement",
  "interimMeasure",
  "owner",
  "due",
  "completedDate",
  "verificationChecker",
  "verificationDate"
] as const satisfies readonly (keyof RiskV0Row)[];

export type BindableTextField = (typeof BINDABLE_TEXT_FIELDS)[number];

/** 머리 이름 → v0 글자 칸 | 'raw:<키>'(원값 그대로) | 'clear'(옮기지 않음). 바인딩에 없는 열은 버린다. */
export type BindingTarget = BindableTextField | `raw:${string}` | "clear";

export type RiskV0Binding = {
  columns: Readonly<Record<string, BindingTarget>>;
  scaleId: ScaleId;
  method: string;
};

/** 원본 파일 sha256(64자 소문자 16진수)·시트. 위험요인 id 는 여기서 만들지 않는다(확정 때 원장이 발급). */
export type BindingMeta = { fileSha256: string; sheet: string };

export type RowIssue = { rowNumber: number; reason: string };

export type MappedRows = {
  adopted: RiskV0Row[];
  excluded: RowIssue[];
  unresolved: RowIssue[];
};

function isBlank(value: XlsxRaw | undefined): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

function asText(value: XlsxRaw | undefined): string {
  return isBlank(value) ? "" : String(value);
}

function isEmptyRow(row: ExtractedXlsxRow, binding: RiskV0Binding): boolean {
  return Object.entries(row.cells).every(([header, cell]) => binding.columns[header] === "clear" || isBlank(cell.raw));
}

function emptyRow(binding: RiskV0Binding): RiskV0Row {
  return {
    location: "",
    process: "",
    task: "",
    equipment: "",
    hazardCategory: "",
    cause: "",
    accidentType: "",
    hazard: "",
    identificationMethod: "",
    workerReported: null,
    currentControls: "",
    method: binding.method,
    scaleId: binding.scaleId,
    acceptable: "unknown",
    raw: {},
    controlMeasure: "",
    controlStage: null,
    legalRequirement: "",
    interimMeasure: "",
    owner: "",
    due: "",
    completedDate: "",
    verificationChecker: "",
    verificationDate: "",
    workerRepConfirmed: null
  };
}

export function mapExtractedRows(extract: ExtractXlsxRowsResult, binding: RiskV0Binding, meta: BindingMeta): MappedRows {
  if (!isSha256(meta.fileSha256)) throw new Error("fileSha256 은 64자 소문자 16진수여야 한다");
  const result: MappedRows = { adopted: [], excluded: [], unresolved: [] };
  const hazardHeader = Object.keys(binding.columns).find((header) => binding.columns[header] === "hazard");

  for (const row of extract.rows) {
    if (isEmptyRow(row, binding)) {
      result.excluded.push({ rowNumber: row.rowNumber, reason: "빈 행" });
      continue;
    }
    const hazardCell = hazardHeader === undefined ? undefined : row.cells[hazardHeader];
    if (hazardCell === undefined || isBlank(hazardCell.raw)) {
      result.unresolved.push({ rowNumber: row.rowNumber, reason: "위험요인 문장 없음" });
      continue;
    }

    const converted = emptyRow(binding);
    const raw: Record<string, XlsxRaw> = {};
    for (const [header, target] of Object.entries(binding.columns)) {
      const cell = row.cells[header];
      if (target === "clear" || cell === undefined) continue;
      if (target.startsWith("raw:")) {
        raw[target.slice("raw:".length)] = cell.raw;
      } else {
        converted[target as BindableTextField] = asText(cell.raw);
      }
    }
    converted.raw = raw;
    converted.sourceAnchor = { fileSha256: meta.fileSha256, sheet: meta.sheet, row: row.rowNumber, cell: hazardCell.cell };
    result.adopted.push(converted);
  }
  return result;
}

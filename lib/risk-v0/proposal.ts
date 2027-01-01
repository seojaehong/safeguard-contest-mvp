// 시트 제안·시트 결정 조합 — 추출 결과 한 시트분으로 바인딩 후보·행 분류·검수용 견본 값을 만들고, 시트들 가운데 채택·제외를 제안한다.
// 로그인 경로(ledger-service registerSource·previewSheet)와 익명 경로(브라우저 Worker 결과)가 함께 쓴다.
// ★ 순수 모듈 — 서버 전용 모듈(ledger-service·office-worker-client·file-store)을 import 하지 않는다.
import type { ExtractXlsxRowsResult, XlsxRaw, XlsxSheetInfo } from "@/lib/risk-v0/office-contract";
import { ASSESSMENT_TYPES, ASSESSMENT_TYPE_LABEL, proposeSheetDecisions, type AssessmentType } from "@/lib/risk-v0/result-view";
import { V0_SHEET_NAMES, classifyRows, lastRowOf, proposeSheetBinding, sameTerm, type RowClassification, type SheetBinding } from "@/lib/risk-v0/sheet-binding";

export type SheetProposal = {
  sheet: string;
  dims: string;
  printArea: string | null;
  merges: number;
  binding: SheetBinding & { score: number };
  rows: RowClassification & { lastRow: number };
  /** 열마다 앞 자료 3행의 원값(검수 화면용) */
  samples: Record<string, XlsxRaw[]>;
  warnings: string[];
  sourceCriteria: { row: number; text: string }[];
  sourceAssessmentType: AssessmentType | null;
  cover?: StandardCover;
};

export type SheetDecision = { name: string; status: "adopted" | "excluded" | "unknown"; reason?: string };

export type ProposalSheetInfo = Pick<XlsxSheetInfo, "name" | "dims" | "merges" | "printArea">;

/**
 * 한 시트의 제안. binding 을 주지 않으면 머리글 사전으로 제안한다(proposeSheetBinding).
 * 로그인 경로는 이전 회차 바인딩 재사용·사람이 고른 머리행으로 만든 binding 을 넘긴다.
 */
export function proposeFromExtract(
  info: ProposalSheetInfo,
  data: ExtractXlsxRowsResult,
  options: { binding?: SheetBinding & { score: number }; warnings?: string[]; excludedRows?: number[] } = {}
): SheetProposal {
  const binding = options.binding ?? proposeSheetBinding(info, data);
  const warnings = options.warnings ?? [];
  const lastRow = lastRowOf(info, data);
  const rows = classifyRows(data, binding, lastRow, info.merges ?? [], options.excludedRows);
  const nonData = new Set([...rows.aboveHeader, ...rows.outside.map((r) => r.row), ...rows.excluded.map((r) => r.row)]);
  const sourceCriteria: SheetProposal["sourceCriteria"] = [];
  const types = { 최초: "initial", 정기: "regular", 수시: "ad_hoc", 상시: "continuous" } as const;
  const foundTypes = new Set<NonNullable<SheetProposal["sourceAssessmentType"]>>();
  function readCriteria(rowNumber: number, values: string[]) {
    if (!nonData.has(rowNumber)) return;
    const heading = values.join(" ");
    if (rowNumber < binding.headerRows[0]) {
      for (const [label, type] of Object.entries(types)) {
        if (heading.includes(`(${label})`) || heading.includes(`${label}평가`) || heading.includes(`${label} 평가`)) foundTypes.add(type);
      }
    }
    const note = values.find((value) => /판정\s*기준|허용\s*(?:경계|기준)|낮은 등급이 위험|높은 등급이 위험/u.test(value));
    const band = values.some((value) => /^\d+\s*[~～–-]\s*\d+$/u.test(value)) && values.some((value) => /^(?:조건부\s*)?허용(?:\s*(?:가능|불가))?$|^불가$/u.test(value));
    if (note || band) sourceCriteria.push({ row: rowNumber, text: note || values.slice(0, 4).join(" · ") });
  }
  // xlsx.extract returns the first physical row as headers.
  readCriteria(1, data.headers);
  for (const row of data.rows) {
    if (!nonData.has(row.rowNumber) || row.rowNumber === 1) continue;
    const values = Object.values(row.cells).filter((cell) => !cell.mergedFrom).map((cell) => String(cell.raw ?? "").trim()).filter(Boolean);
    readCriteria(row.rowNumber, values);
  }
  const samples: Record<string, XlsxRaw[]> = {};
  const sampleRows = data.rows.filter((r) => rows.adopted.includes(r.rowNumber)).slice(0, 3);
  for (const column of binding.columns) {
    samples[column.col] = sampleRows.map((r) => Object.values(r.cells).find((c) => c.cell === `${column.col}${r.rowNumber}`)?.raw ?? null);
  }
  const cover = info.name === V0_SHEET_NAMES[0] ? readStandardCover(data) : undefined;
  return { ...(cover && { cover }), sheet: info.name, dims: info.dims, printArea: info.printArea ?? null, merges: info.merges.length, binding, rows: { ...rows, lastRow }, samples, warnings, sourceCriteria, sourceAssessmentType: foundTypes.size === 1 ? [...foundTypes][0] : null };
}

/** 가장 맞는 시트 채택 · 평가 행이 없는 시트(척도표·결재·표지 등) 자동 제외(사유) · 나머지만 사람이 고른다 */
export function decideSheets(sheetNames: readonly string[], proposals: readonly SheetProposal[]): SheetDecision[] {
  const main = proposals.find(p => p.sheet === V0_SHEET_NAMES[3]);
  if (main && isStandardWorkbook(sheetNames, main.binding) && proposals.some(p => p.cover) && main.rows.adopted.length) {
    return sheetNames.map(name => name === main.sheet ? { name, status: "adopted" }
      : { name, status: "excluded", reason: "표준 서식의 참고 시트" });
  }
  return proposeSheetDecisions(
    sheetNames,
    proposals.map((p) => ({ sheet: p.sheet, score: p.binding.score, adopted: p.rows.adopted.length }))
  );
}

type StandardCover = {
  from?: string;
  to?: string;
  person?: string;
  type?: AssessmentType;
};

function coverDate(value: string) {
  value = value.replace(/[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/u, "");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return;
  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)) return value;
}

export function readStandardCover(data: ExtractXlsxRowsResult): StandardCover | undefined {
  if (data.sheet !== V0_SHEET_NAMES[0]) return;
  const fields = new Map<string, string>();
  for (const { cells, rowNumber } of data.rows.slice(0, 12)) {
    const raw = (column: string) => Object.values(cells).find(c => c.cell === column + rowNumber)?.raw;
    fields.set(String(raw("A") ?? "").trim(), String(raw("B") ?? "").trim());
  }
  if (!["사업장", "평가 이름", "실시 기간", "평가 담당자", "작성 기준일", "상태", "위험 수"].every(label => fields.has(label))) return;
  const period = fields.get("실시 기간")!.split(/[~～]/u).map(v => v.trim());
  const person = fields.get("평가 담당자")!;
  const type = ASSESSMENT_TYPES.find(t => ASSESSMENT_TYPE_LABEL[t] === fields.get("평가 종류"));
  return { type, person: person.length <= 100 ? person : undefined,
    from: period.length <= 2 ? coverDate(period[0]) : undefined,
    to: period.length <= 2 ? coverDate(period[1] ?? period[0]) : undefined };
}

export function isStandardWorkbook(names: readonly string[], binding: SheetBinding) {
  return names.length === V0_SHEET_NAMES.length && V0_SHEET_NAMES.every(name => names.some(n => sameTerm(n) === sameTerm(name)))
    && binding.sheet === V0_SHEET_NAMES[3]
    && ["위험한 상황과 결과", "감소대책", "허용 여부"].every(label => binding.columns.some(c => sameTerm(c.header).includes(label)));
}

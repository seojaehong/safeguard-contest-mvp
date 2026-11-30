// 시트 제안·시트 결정 조합 — 추출 결과 한 시트분으로 바인딩 후보·행 분류·검수용 견본 값을 만들고, 시트들 가운데 채택·제외를 제안한다.
// 로그인 경로(ledger-service registerSource·previewSheet)와 익명 경로(브라우저 Worker 결과)가 함께 쓴다.
// ★ 순수 모듈 — 서버 전용 모듈(ledger-service·office-worker-client·file-store)을 import 하지 않는다.
import type { ExtractXlsxRowsResult, XlsxRaw, XlsxSheetInfo } from "@/lib/risk-v0/office-contract";
import { proposeSheetDecisions, type AssessmentType } from "@/lib/risk-v0/result-view";
import { classifyRows, lastRowOf, proposeSheetBinding, type RowClassification, type SheetBinding } from "@/lib/risk-v0/sheet-binding";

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
  return { sheet: info.name, dims: info.dims, printArea: info.printArea ?? null, merges: info.merges.length, binding, rows: { ...rows, lastRow }, samples, warnings, sourceCriteria, sourceAssessmentType: foundTypes.size === 1 ? [...foundTypes][0] : null };
}

/** 가장 맞는 시트 채택 · 평가 행이 없는 시트(척도표·결재·표지 등) 자동 제외(사유) · 나머지만 사람이 고른다 */
export function decideSheets(sheetNames: readonly string[], proposals: readonly SheetProposal[]): SheetDecision[] {
  return proposeSheetDecisions(
    sheetNames,
    proposals.map((p) => ({ sheet: p.sheet, score: p.binding.score, adopted: p.rows.adopted.length }))
  );
}

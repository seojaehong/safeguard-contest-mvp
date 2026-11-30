// 엔진(k-labor) 행 추출 결과 → 계약 모양(ExtractXlsxRowsResult). 서버(작업자 응답)와 브라우저 Worker(엔진 직접 호출)가 함께 쓴다.
// ★ 순수 모듈 — 서버 전용 모듈(ledger-service·office-worker-client·file-store)을 import 하지 않는다.
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";

/** 엔진 Result 중 매핑에 쓰는 부분(작업자 응답 OfficeJobSuccess 와 엔진 {ok,data,warnings,meta} 가 모두 맞는 모양) */
export type EngineExtractResult = {
  data: { sheet: string; headers: string[]; rows: ExtractXlsxRowsResult["rows"] };
  warnings: readonly { message: string }[];
};

export function toExtractResult(result: EngineExtractResult): { data: ExtractXlsxRowsResult; warnings: string[] } {
  const data: ExtractXlsxRowsResult = { ok: true, sheet: result.data.sheet, headers: result.data.headers, rows: result.data.rows, warnings: result.warnings.map((w) => w.message) };
  return { data, warnings: result.warnings.map((w) => w.message) };
}

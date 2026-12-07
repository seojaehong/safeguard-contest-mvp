export class LedgerServiceError extends Error {
  readonly status: number;
  readonly code: string;
  /** 응답에 함께 싣는 값(예: 확정을 막은 품질 점검 결과) */
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "LedgerServiceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

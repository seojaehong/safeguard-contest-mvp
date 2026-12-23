// Kinds of worker report. The page, the inbox and the server share these labels.
export const REPORT_KINDS = { hazard: "위험요인", near_miss: "아차사고", suggestion: "개선 제안" } as const;
export type ReportKind = keyof typeof REPORT_KINDS;

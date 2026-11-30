// 서식 판독 실패 이유 코드와 다음 할 일 문구 — 화면·서버가 같이 쓴다(node 모듈 없음).
// 이유는 오류 코드·상태로만 정한다. 오류 메시지(셀 값·파일 이름이 섞일 수 있다)는 보지 않는다.
export const READ_FAIL_REASONS = ["not_xlsx", "upload_failed", "unreadable", "no_table", "too_large", "login", "server", "other"] as const;
export type ReadFailReason = (typeof READ_FAIL_REASONS)[number];

export function readFailReason(code: string | undefined, status?: number): ReadFailReason {
  if (code === "XLSX_ONLY" || status === 415) return "not_xlsx";
  if (code === "PUT_FAILED") return "upload_failed";
  if (code === "LOGIN_REQUIRED" || status === 401) return "login";
  if (code === "BODY_TOO_LARGE" || code === "TOO_LARGE" || status === 413) return "too_large";
  if (code === "NO_TABLE" || code === "NO_SHEET") return "no_table";
  if (code === "WORKER_FAILED" || code === "PARSE_FAILED" || code === "BAD_WORKBOOK" || status === 422) return "unreadable";
  if (status !== undefined && status >= 500) return "server";
  return "other";
}

/** 판독 실패 뒤 사람이 할 일 한 줄 */
export const READ_FAIL_NEXT: Readonly<Record<ReadFailReason, string>> = {
  not_xlsx: "엑셀에서 「다른 이름으로 저장 → Excel 통합 문서(.xlsx)」로 저장해 다시 올려 주십시오. 한글·파워포인트 표는 엑셀에 붙여 넣어 저장하면 됩니다.",
  upload_failed: "인터넷 연결을 확인하고 같은 파일을 다시 올려 주십시오.",
  unreadable: "암호가 걸렸거나 손상된 파일일 수 있습니다. 엑셀에서 열어 암호를 풀고 다시 저장한 뒤 올려 주십시오.",
  no_table: "유해·위험요인 머리글이 있는 시트가 있는지 확인해 주십시오. 머리글 줄이 그림으로 붙어 있으면 글자로 바꿔 저장해 주십시오.",
  too_large: "50MB 이하로 줄여 주십시오. 사진·도면 시트를 지우고 저장하면 대개 줄어듭니다.",
  login: "로그인이 풀렸습니다. 다시 로그인한 뒤 올려 주십시오.",
  server: "잠시 뒤 같은 파일을 다시 올려 주십시오. 계속되면 파일은 그대로 두고 문의해 주십시오.",
  other: "같은 파일을 한 번 더 올려 보시고, 계속되면 파일은 그대로 두고 문의해 주십시오."
};

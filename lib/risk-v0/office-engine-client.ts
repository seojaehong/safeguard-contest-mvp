// k-labor 원격 오피스 도구 호출 어댑터(사양 §4). SafeClaw 는 문서를 직접 만들지 않고 엔진에 맡긴다.
// url 은 인자로만 받는다 — 환경변수 읽기는 호출하는 쪽이 한다.
// 실패는 예외가 아니라 {ok:false, code} 로 돌려준다.

export const OFFICE_TOOL_NAMES = [
  "inspect_xlsx_bytes",
  "extract_xlsx_rows_bytes",
  "fill_xlsx_template_bytes",
  "make_xlsx_from_spec_bytes",
  "make_meeting_pptx_bytes",
  "extract_pptx_bytes",
] as const;

export type OfficeToolName = (typeof OFFICE_TOOL_NAMES)[number];

/** 공개 원격 주소는 요청 본문 64KB 에서 막는다(사양 §4 교정 261123). 여유를 두고 60,000바이트. */
export const MAX_REQUEST_BODY_BYTES = 60_000;

export const DEFAULT_TIMEOUT_MS = 30_000;

export type OfficeClientErrorCode =
  | "UNKNOWN_TOOL"
  | "RRN_REFUSED"
  | "REQUEST_TOO_LARGE"
  | "OUTPUT_CORRUPTED"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "HTTP_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "RPC_ERROR"
  | "BAD_RESPONSE";

export interface OfficeClientFailure {
  ok: false;
  code: OfficeClientErrorCode;
  error: string;
  status?: number;
}

/** 엔진이 content[0].text 에 실어 보낸 JSON 그대로(needsReview·INPUT_TOO_LARGE 등 포함) */
export type OfficeEngineResult = { ok: boolean } & Record<string, unknown>;

export type OfficeCallResult = OfficeEngineResult | OfficeClientFailure;

export interface OfficeCallOptions {
  url: string;
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

// 6자리-[1-4]6자리. 하이픈을 요구한다 — base64 에는 하이픈이 없어 우연한 숫자열을 거르지 않는다.
const RRN_SHAPE = /(?<!\d)\d{6}-[1-4]\d{6}(?!\d)/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function fail(code: OfficeClientErrorCode, error: string, status?: number): OfficeClientFailure {
  return status === undefined ? { ok: false, code, error } : { ok: false, code, error, status };
}

function hasRrnShape(value: unknown): boolean {
  if (typeof value === "string") return RRN_SHAPE.test(value);
  if (Array.isArray(value)) return value.some(hasRrnShape);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => RRN_SHAPE.test(k) || hasRrnShape(v));
  }
  return false;
}

function isOfficeToolName(name: string): name is OfficeToolName {
  return (OFFICE_TOOL_NAMES as readonly string[]).includes(name);
}

/** SSE 본문에서 data: 줄의 JSON-RPC 메시지를 고른다(result·error 가 있는 것). */
function parseSse(text: string): unknown {
  let last: unknown;
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      const msg = JSON.parse(data) as Record<string, unknown>;
      if (msg && typeof msg === "object" && ("result" in msg || "error" in msg)) last = msg;
    } catch {
      // 다른 이벤트는 건너뛴다
    }
  }
  return last;
}

function decodedLength(b64: string): number | null {
  if (b64.length % 4 !== 0 || !B64_RE.test(b64)) return null;
  return Buffer.from(b64, "base64").length;
}

function readEngineResult(rpc: unknown): OfficeCallResult {
  if (!rpc || typeof rpc !== "object") return fail("BAD_RESPONSE", "JSON-RPC 응답을 읽지 못했습니다.");
  const msg = rpc as { error?: { message?: unknown }; result?: { content?: unknown } };
  if (msg.error) return fail("RPC_ERROR", String(msg.error.message ?? "JSON-RPC 오류"));
  const content = msg.result?.content;
  const first = Array.isArray(content) ? (content[0] as { type?: unknown; text?: unknown } | undefined) : undefined;
  if (!first || typeof first.text !== "string") return fail("BAD_RESPONSE", "content[0].text 가 없습니다.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(first.text);
  } catch {
    return fail("BAD_RESPONSE", "엔진 결과가 JSON 이 아닙니다.");
  }
  if (!parsed || typeof parsed !== "object" || typeof (parsed as { ok?: unknown }).ok !== "boolean") {
    return fail("BAD_RESPONSE", "엔진 결과에 ok 가 없습니다.");
  }
  const result = parsed as OfficeEngineResult;
  if (result.ok && "base64" in result) {
    const len = typeof result.base64 === "string" ? decodedLength(result.base64) : null;
    if (len === null || typeof result.outputBytes !== "number" || len !== result.outputBytes) {
      return fail("OUTPUT_CORRUPTED", "결과 base64 의 길이가 outputBytes 와 다릅니다.");
    }
  }
  return result;
}

let nextId = 1;

export async function callOfficeTool(
  name: OfficeToolName,
  args: Record<string, unknown>,
  options: OfficeCallOptions,
): Promise<OfficeCallResult> {
  if (!isOfficeToolName(name)) return fail("UNKNOWN_TOOL", `허용하지 않은 도구입니다: ${String(name)}`);
  if (hasRrnShape(args)) return fail("RRN_REFUSED", "인자에 주민등록번호 모양의 값이 있어 보내지 않았습니다.");

  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: nextId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > MAX_REQUEST_BODY_BYTES) {
    return fail("REQUEST_TOO_LARGE", `요청 본문 ${bytes}바이트가 상한 ${MAX_REQUEST_BODY_BYTES}바이트를 넘어 보내지 않았습니다.`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await options.fetchImpl(options.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body,
      signal: controller.signal,
    });
    if (res.status === 429) return fail("RATE_LIMITED", "요청이 너무 많습니다.", 429);
    if (res.status >= 500) return fail("SERVER_ERROR", `엔진 서버 오류(${res.status})`, res.status);
    if (!res.ok) return fail("HTTP_ERROR", `HTTP ${res.status}`, res.status);
    const text = await res.text();
    const type = res.headers.get("content-type") ?? "";
    let rpc: unknown;
    if (type.includes("text/event-stream")) {
      rpc = parseSse(text);
    } else {
      try {
        rpc = JSON.parse(text);
      } catch {
        return fail("BAD_RESPONSE", "응답이 JSON 이 아닙니다.");
      }
    }
    return readEngineResult(rpc);
  } catch (err) {
    if (controller.signal.aborted) return fail("TIMEOUT", "엔진 응답 시간이 지났습니다.");
    return fail("NETWORK_ERROR", err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}

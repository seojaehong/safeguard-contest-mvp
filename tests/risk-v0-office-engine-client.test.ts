import { describe, expect, it, vi } from "vitest";
import {
  MAX_REQUEST_BODY_BYTES,
  OFFICE_TOOL_NAMES,
  callOfficeTool,
} from "@/lib/risk-v0/office-engine-client";

// 모든 fetch 는 모의다. 실제 네트워크 호출 없음. 주소도 합성값.
const URL_ = "https://engine.invalid/mcp";

type FetchArgs = [string, RequestInit];

function mcpBody(payload: unknown, id = 1, isError = false) {
  return {
    jsonrpc: "2.0",
    id,
    result: { content: [{ type: "text", text: JSON.stringify(payload) }], ...(isError ? { isError: true } : {}) },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function sseResponse(body: unknown) {
  const text = `event: message\ndata: ${JSON.stringify(body)}\n\n`;
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function mockFetch(respond: (init: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (_url: string, init: RequestInit) => respond(init));
}

function sentBody(fetchImpl: ReturnType<typeof mockFetch>) {
  const [, init] = fetchImpl.mock.calls[0] as unknown as FetchArgs;
  return JSON.parse(String(init.body));
}

const okB64 = Buffer.from("합성 결과 바이트").toString("base64");
const okBytes = Buffer.from("합성 결과 바이트").length;

describe("callOfficeTool — 도구 이름", () => {
  it("사양 §4 의 6개만 허용한다", () => {
    expect([...OFFICE_TOOL_NAMES].sort()).toEqual(
      [
        "extract_pptx_bytes",
        "extract_xlsx_rows_bytes",
        "fill_xlsx_template_bytes",
        "inspect_xlsx_bytes",
        "make_meeting_pptx_bytes",
        "make_xlsx_from_spec_bytes",
      ].sort(),
    );
  });

  it("그 밖의 이름은 보내지 않고 UNKNOWN_TOOL", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const r = await callOfficeTool("make_xlsx_from_spec" as never, {}, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "UNKNOWN_TOOL" });
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });
});

describe("callOfficeTool — 요청 형식", () => {
  it("JSON-RPC 2.0 tools/call POST, accept 에 json·event-stream", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true, headers: [], rows: [], warnings: [] })));
    const r = await callOfficeTool("extract_xlsx_rows_bytes", { base64: "UEsDBA==", sheet: "합성" }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: true, headers: [], rows: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as FetchArgs;
    expect(url).toBe(URL_);
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("accept")).toBe("application/json, text/event-stream");
    expect(headers.get("content-type")).toBe("application/json");
    const body = sentBody(fetchImpl);
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "extract_xlsx_rows_bytes", arguments: { base64: "UEsDBA==", sheet: "합성" } },
    });
    expect(body.id).toBeDefined();
  });

  it("SSE 응답이면 data: 줄의 JSON 을 읽는다", async () => {
    const fetchImpl = mockFetch(() => sseResponse(mcpBody({ ok: true, base64: okB64, outputBytes: okBytes })));
    const r = await callOfficeTool("make_xlsx_from_spec_bytes", { spec: { sheets: [] } }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: true, base64: okB64, outputBytes: okBytes });
  });
});

describe("callOfficeTool — 보내기 전 거름", () => {
  it("주민등록번호 모양이 args 어디에든 있으면 fetch 0회, RRN_REFUSED", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const args = { spec: { sheets: [{ name: "합성", rows: [{ 비고: "합성값 900101-1234567 포함" }] }] } };
    const r = await callOfficeTool("make_xlsx_from_spec_bytes", args, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "RRN_REFUSED" });
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });

  it("객체 키에 있어도 거른다", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const r = await callOfficeTool(
      "fill_xlsx_template_bytes",
      { base64: "UEsDBA==", rows: { sheet: "합성", startRow: 2, columns: { A: "900101-2234567" }, data: [] } },
      { url: URL_, fetchImpl },
    );
    expect(r).toMatchObject({ ok: false, code: "RRN_REFUSED" });
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });

  it("주민번호 모양이 아닌 숫자(뒷자리 첫 숫자 5 이상·하이픈 없음)는 보낸다", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const r = await callOfficeTool(
      "make_xlsx_from_spec_bytes",
      { spec: { a: "900101-5234567", b: "9001011234567", c: 9001011234567 } },
      { url: URL_, fetchImpl },
    );
    expect(r.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("직렬화 본문이 상한(60,000바이트)을 넘으면 보내지 않고 REQUEST_TOO_LARGE", async () => {
    expect(MAX_REQUEST_BODY_BYTES).toBe(60_000);
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "A".repeat(60_000) }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "REQUEST_TOO_LARGE" });
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });

  it("한글은 바이트로 센다(글자 수 2만·바이트 6만 초과)", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true })));
    const r = await callOfficeTool("make_xlsx_from_spec_bytes", { spec: { t: "가".repeat(20_000) } }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "REQUEST_TOO_LARGE" });
    expect(fetchImpl).toHaveBeenCalledTimes(0);
  });
});

describe("callOfficeTool — 엔진 결과 넘기기", () => {
  it.each([
    [{ ok: false, needsReview: true, reason: "합성 — 이 엔진이 열지 않은 파일" }],
    [{ ok: false, code: "INPUT_TOO_LARGE", error: "합성 입력 초과" }],
    [{ ok: false, code: "OUTPUT_TOO_LARGE", error: "합성 결과 초과", bytes: 6_000_000 }],
  ])("엔진 결과 %j 는 그대로", async (engine) => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody(engine)));
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl });
    expect(r).toEqual(engine);
  });

  it("base64 디코드 길이가 outputBytes 와 다르면 OUTPUT_CORRUPTED", async () => {
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true, base64: okB64, outputBytes: okBytes + 3 })));
    const r = await callOfficeTool("make_xlsx_from_spec_bytes", { spec: {} }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "OUTPUT_CORRUPTED" });
  });

  it("가림 문자(*)가 섞인 base64 도 OUTPUT_CORRUPTED", async () => {
    const masked = `${okB64.slice(0, 4)}******-*******${okB64.slice(18)}`;
    const fetchImpl = mockFetch(() => jsonResponse(mcpBody({ ok: true, base64: masked, outputBytes: okBytes })));
    const r = await callOfficeTool("make_meeting_pptx_bytes", { snapshot: {} }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "OUTPUT_CORRUPTED" });
  });
});

describe("callOfficeTool — 전송 실패는 예외가 아니라 코드", () => {
  it("HTTP 429", async () => {
    const fetchImpl = mockFetch(() => new Response("too many", { status: 429 }));
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED", status: 429 });
  });

  it("HTTP 5xx", async () => {
    const fetchImpl = mockFetch(() => new Response("boom", { status: 503 }));
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "SERVER_ERROR", status: 503 });
  });

  it("시간 초과(AbortController)", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, code: "TIMEOUT" });
  });

  it("fetch 가 던져도 예외가 아니라 코드", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("합성 네트워크 오류");
    });
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "NETWORK_ERROR" });
  });

  it("JSON-RPC error 는 RPC_ERROR", async () => {
    const fetchImpl = mockFetch(() => jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "합성 인자 오류" } }));
    const r = await callOfficeTool("inspect_xlsx_bytes", { base64: "UEsDBA==" }, { url: URL_, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "RPC_ERROR" });
  });
});

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import receipt from "@/evaluation/sif-embedding-gate/runtime-vector-verification.json";
import * as admin from "@/lib/supabase-admin";
import { GET } from "@/app/api/safety-reference/search/route";
import {
  resetSafetyReferenceCacheForTests,
  resetSafetyReferenceRankedRpcStateForTests,
} from "@/lib/safety-reference-catalog";

// 공개 검색 경로는 로그인 없이 열려 있다. 벡터 검색이 켜진 운영에서 비로그인 요청이 유료 임베딩 호출까지
// 가지 않아야 한다(요청 제한은 IP 기준 분당 상한뿐이다). 합성 값만 쓴다.
const MEMBER_TOKEN = "synthetic-member-token";
const GUEST_TOKEN = "synthetic-guest-session-token";

type Calls = { embedding: number; vectorRpc: number; auth: number; catalog: number };

function stubNetwork(onAuth?: (signal: AbortSignal | null) => Response | void | Promise<Response | void>, vectorRows: object[] = []): Calls {
  const calls: Calls = { embedding: 0, vectorRpc: 0, auth: 0, catalog: 0 };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (url.hostname === "api.openai.com") {
      calls.embedding++;
      return Response.json({ data: [{ embedding: Array(receipt.dimensions).fill(0.01) }] });
    }
    if (url.hostname !== "catalog.invalid") throw new Error(`예상 밖 외부 호출: ${url.hostname}`);
    if (url.pathname === "/auth/v1/user") {
      calls.auth++;
      const response = await onAuth?.(init?.signal ?? (input instanceof Request ? input.signal : null));
      if (response) return response;
      const token = (headers.get("authorization") ?? "").replace(/^Bearer /u, "");
      if (token !== MEMBER_TOKEN && token !== GUEST_TOKEN) return Response.json({ code: 401, msg: "invalid JWT" }, { status: 401 });
      return Response.json({
        id: "00000000-0000-4000-8000-0000000000aa", aud: "authenticated", role: "authenticated",
        email: token === MEMBER_TOKEN ? "member@example.test" : null, is_anonymous: token === GUEST_TOKEN,
        app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z",
      });
    }
    if (url.pathname.endsWith("/match_safety_reference_embeddings")) {
      calls.vectorRpc++;
      return Response.json(vectorRows);
    }
    calls.catalog++;
    if (url.pathname.endsWith("/search_safety_references_ranked")) return Response.json({ code: "PGRST202" }, { status: 404 });
    if (url.searchParams.get("item_type") === "eq.sif-case") {
      return Response.json([{
        id: "keyword-result", source_id: "fixture", item_type: "sif-case", review_status: "published",
        title: "합성 지연", summary: "합성 지연", category: null, subcategory: null,
        keywords: ["합성", "지연"], risk_tags: [], primary_documents: [], controls: [], source_url: null,
      }]);
    }
    return Response.json([]);
  });
  return calls;
}

function errorLogs() {
  return JSON.stringify(vi.mocked(console.error).mock.calls, (_key, value: unknown) =>
    value instanceof Error ? value.message : value);
}

let ip = 0;
function search(query: string, token?: string, options: { scheme?: string; filter?: string; signal?: AbortSignal } = {}) {
  ip += 1;
  return GET(new NextRequest(`https://safeclaw.test/api/safety-reference/search?q=${encodeURIComponent(query)}${options.filter ?? ""}`, {
    signal: options.signal,
    headers: { "x-forwarded-for": `198.51.100.${ip}`, ...(token ? { authorization: `${options.scheme ?? "Bearer"} ${token}` } : {}) },
  }));
}

type Body = { vectorSearch: { enabled: boolean; attempted: boolean; reason: string; message: string } };

beforeEach(() => {
  resetSafetyReferenceCacheForTests();
  resetSafetyReferenceRankedRpcStateForTests();
  vi.stubEnv("SUPABASE_URL", "https://catalog.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("KOSHA_GUIDE_CORPUS_DIR", "");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_TOKEN", "");
  vi.stubEnv("VERCEL_ENV", "");
  // 벡터 검색이 켜진 운영 구성(검증 지문·모델·키가 모두 맞음)
  vi.stubEnv("SAFETY_REFERENCE_VECTOR_SEARCH", "1");
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  vi.stubEnv("SAFETY_REFERENCE_VECTOR_VERIFICATION_SHA256", receipt.verificationReceipt.fingerprint);
  vi.stubEnv("SAFETY_REFERENCE_EMBEDDING_MODEL", receipt.model);
  vi.stubEnv("SAFETY_REFERENCE_EMBEDDING_DIMENSIONS", String(receipt.dimensions));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("안전 지식 검색 — 임베딩 호출은 로그인한 요청만", () => {
  it("인증이 1.5초 안에 끝나지 않으면 인증만 중단하고 글자 검색으로 답한다", async () => {
    vi.useFakeTimers();
    const signals: (AbortSignal | null)[] = [];
    const auth = Promise.withResolvers<Response>();
    const calls = stubNetwork(signal => {
      signals.push(signal);
      return auth.promise; // Simulate a transport that ignores cancellation.
    });
    const responses: Response[] = [];
    const pending = search("합성 지연", MEMBER_TOKEN, { filter: "&itemType=sif-case" })
      .then(response => responses.push(response));
    try {
      await vi.advanceTimersByTimeAsync(1499);
      expect(calls).toMatchObject({ auth: 1, catalog: 0 });
      expect(responses).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(signals.map(signal => signal?.aborted)).toEqual([true]);
      await vi.advanceTimersByTimeAsync(100);
      expect(responses[0]?.status).toBe(200);
      expect(await responses[0].json()).toMatchObject({
        items: [{ id: "keyword-result", retrieval_source: "rest" }],
        vectorSearch: { attempted: false },
      });
      expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/safety.reference.*auth/i));
      expect(errorLogs()).not.toContain(MEMBER_TOKEN);
    } finally {
      auth.resolve(Response.json({ id: "late-member", is_anonymous: false }));
      await vi.advanceTimersByTimeAsync(100);
      await pending;
    }
    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0 });
  });

  it.each([500, 502, 503, 504])("인증 SDK가 HTTP %i 오류를 반환하면 토큰 없이 기록한다", async status => {
    const calls = stubNetwork(() => Response.json({ msg: "failure " + MEMBER_TOKEN }, { status }));
    const response = await search("합성 인증 서버 오류", MEMBER_TOKEN);
    expect(response.status).toBe(200);
    expect(calls.catalog).toBeGreaterThan(0);
    expect(calls).toMatchObject({ auth: 1, embedding: 0, vectorRpc: 0 });
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/safety.reference.*auth/i));
    expect(errorLogs()).not.toContain(MEMBER_TOKEN);
  });

  it("회원 확인 예외는 토큰 없이 기록하고 글자 검색으로 답한다", async () => {
    const calls = stubNetwork();
    vi.spyOn(admin, "getWorkspaceUser").mockRejectedValueOnce(new Error("failure " + MEMBER_TOKEN));
    const response = await search("합성 인증 장애", MEMBER_TOKEN);
    expect(response.status).toBe(200);
    expect(calls.catalog).toBeGreaterThan(0);
    expect(calls.embedding).toBe(0);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/safety.reference.*auth/i));
    expect(errorLogs()).not.toContain(MEMBER_TOKEN);
  });

  it("인증 fetch 예외에 토큰이 포함돼도 로그에 남지 않는다", async () => {
    const calls = stubNetwork(() => { throw new Error("failure " + MEMBER_TOKEN); });
    const response = await search("합성 통신 장애", MEMBER_TOKEN);
    expect(response.status).toBe(200);
    expect(calls.catalog).toBeGreaterThan(0);
    expect(calls.embedding).toBe(0);
    expect(console.error).toHaveBeenCalled();
    expect(errorLogs()).not.toContain(MEMBER_TOKEN);
  });

  it.each(["bearer", "bEaReR"])("인증 방식 %s도 회원을 확인한다", async scheme => {
    const calls = stubNetwork();
    await search("합성 표기 확인", MEMBER_TOKEN, { scheme });
    expect(calls).toMatchObject({ auth: 1, embedding: 1 });
  });

  it.each([["   ", ""], ["용접", "&sourceId=fixture"], ["도장", "&riskTag=fixture"]])(
    "글자 검색만 하는 요청은 회원 확인을 거치지 않는다 (%s %s)", async (query, filter) => {
      const calls = stubNetwork();
      const response = await search(query, MEMBER_TOKEN, { filter });
      expect(response.status).toBe(200);
      expect(calls).toMatchObject({ auth: 0, embedding: 0, vectorRpc: 0 });
      expect(calls.catalog).toBeGreaterThan(0);
      const { vectorSearch } = await response.json() as Body;
      expect(vectorSearch).toMatchObject({ enabled: true, attempted: false, reason: "no-results" });
      expect(vectorSearch.message).not.toContain("로그인하지 않은 요청");
    }
  );

  it("요청을 취소하면 회원 확인에 쓰인 fetch도 취소하고 임베딩을 시작하지 않는다", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | null)[] = [];
    const calls = stubNetwork(signal => {
      signals.push(signal);
      controller.abort(new Error("cancelled fixture"));
    });
    await expect(search("합성 인증 중단", MEMBER_TOKEN, { signal: controller.signal })).rejects.toThrow("cancelled fixture");
    expect(signals.map(signal => signal?.aborted)).toEqual([true]);
    expect(calls).toMatchObject({ auth: 1, embedding: 0, vectorRpc: 0 });
  });

  it("로그인한 회원 요청은 벡터 검색까지 간다(재현 전제 — 이 구성에서 임베딩이 실제로 불린다)", async () => {
    const calls = stubNetwork();
    const response = await search("합성 질의 회원 외벽 도장", MEMBER_TOKEN);
    const body = await response.json() as Body;

    expect(calls).toMatchObject({ embedding: 1, auth: 1 });
    expect(calls.vectorRpc).toBeGreaterThan(0);
    expect(body.vectorSearch.attempted).toBe(true);
  });

  it("비로그인 요청은 임베딩을 부르지 않고 글자 검색 결과로 답한다", async () => {
    const calls = stubNetwork();
    const response = await search("합성 질의 비로그인 외벽 도장");
    const body = await response.json() as Body;

    expect(response.status).toBe(200);
    expect(calls.catalog).toBeGreaterThan(0);
    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 0 });
    expect(body.vectorSearch).toMatchObject({ enabled: false, attempted: false, reason: "disabled" });
  });

  it("틀린 토큰·비회원(익명 세션) 토큰은 비로그인과 같이 다룬다", async () => {
    const calls = stubNetwork();
    const wrong = await search("합성 질의 틀린 토큰", "synthetic-wrong-token");
    const guest = await search("합성 질의 익명 세션", GUEST_TOKEN);

    expect([wrong.status, guest.status]).toEqual([200, 200]);
    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 2 });
  });

  it.each([{}, { user: null }])("인증 서버가 회원 번호 없이 200 %o 을 주면 회원으로 보지 않는다", async body => {
    const calls = stubNetwork(() => Response.json(body));
    expect((await search("합성 빈 회원 " + JSON.stringify(body), MEMBER_TOKEN)).status).toBe(200);
    expect(calls).toMatchObject({ auth: 1, embedding: 0, vectorRpc: 0 });
  });

  it("같은 질의에 틀린 토큰이 여럿 겹쳐도 비로그인 검색이 막히지 않는다", async () => {
    const calls = stubNetwork();
    const responses = await Promise.all([..."abcdef"].map(id => search("합성 토큰 겹침", "wrong-" + id)).concat(search("합성 토큰 겹침")));
    expect(responses.map(r => r.status)).toEqual(Array(7).fill(200));
    expect(calls).toMatchObject({ auth: 6, embedding: 0 });
  });

  it("겹친 요청도 회원 확인을 각자 거친다", async () => {
    let checks = 0;
    const calls = stubNetwork(() => ++checks === 1 ? undefined : Response.json({ msg: "expired" }, { status: 401 }));
    const bodies = await Promise.all([1, 2].map(async () => await (await search("합성 만료 겹침", MEMBER_TOKEN)).json() as Body));
    expect(bodies.map(b => b.vectorSearch.attempted).sort()).toEqual([false, true]);
    expect(calls).toMatchObject({ auth: 2, embedding: 1 });
  });

  it.each([{ id: " " }, { id: 7 }, { id: {} }])("회원 번호 모양이 아니면 회원으로 보지 않는다: %j", async user => {
    const calls = stubNetwork(() => Response.json({ ...user, is_anonymous: false }));
    expect((await search("합성 번호 " + JSON.stringify(user.id), MEMBER_TOKEN)).status).toBe(200);
    expect(calls).toMatchObject({ auth: 1, embedding: 0 });
  });

  it("앞 요청이 취소돼도 같은 질의의 다음 요청은 새로 검색한다", async () => {
    stubNetwork();
    const network = globalThis.fetch;
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let hold = true;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (hold) {
        started.resolve();
        await gate.promise;
      }
      return network(input, init);
    });
    const first = new AbortController();
    const cancelled = search("합성 취소 뒤", undefined, { signal: first.signal }).catch(() => undefined);
    await started.promise;
    hold = false;
    first.abort();
    await cancelled;
    const next = search("합성 취소 뒤").then(response => response.status, (error: unknown) => error);
    await new Promise(resolve => setTimeout(resolve, 30)); // The cancelled search is still winding down.
    gate.resolve();
    expect(await next).toBe(200);
  });

  it("글자 검색이 예외로 끝난 뒤에 임베딩을 시작하지 않는다", async () => {
    const calls = stubNetwork();
    const network = globalThis.fetch;
    let failed = false;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input).includes("search_safety_references_ranked")) {
        failed = true;
        return new Response("{", { headers: { "content-type": "application/json" } });
      }
      return network(input, init);
    });
    await search("합성 깨진 응답", MEMBER_TOKEN).catch(() => undefined);
    expect(failed).toBe(true);
    const embedded = calls.embedding;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(calls.embedding).toBe(embedded);
  });

  it("같은 질의가 겹쳐도 비로그인 요청이 회원 요청의 벡터 검색에 묻어가지 않는다", async () => {
    const calls = stubNetwork(undefined, [{
        id: "vector-only", source_id: "fixture", item_type: "sif-case", review_status: "published",
        title: "합성 지연", summary: "합성 지연", category: null, subcategory: null,
        keywords: ["합성", "지연"], risk_tags: [], primary_documents: [], controls: [], source_url: null,
      }]);
    const [member, anonymous, guest] = await Promise.all([
      search("합성 질의 겹침 외벽 도장", MEMBER_TOKEN),
      search("합성 질의 겹침 외벽 도장"),
      search("합성 질의 겹침 외벽 도장", GUEST_TOKEN),
    ]);

    expect(calls.embedding).toBe(1);
    const bodies = await Promise.all([member, anonymous, guest].map(async r => await r.json() as Body & { items: { id: string }[] }));
    expect(bodies.map(b => b.vectorSearch.attempted)).toEqual([true, false, false]);
    expect(bodies.map(b => b.items.some(item => item.id === "vector-only"))).toEqual([true, false, false]);
  });

  it("벡터 검색이 꺼진 구성에서는 로그인 확인도 하지 않는다", async () => {
    vi.stubEnv("SAFETY_REFERENCE_VECTOR_SEARCH", "0");
    const calls = stubNetwork();
    await search("합성 질의 꺼진 구성", MEMBER_TOKEN);

    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 0 });
  });
});

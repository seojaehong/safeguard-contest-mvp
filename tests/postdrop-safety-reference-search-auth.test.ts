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

function stubNetwork(onAuth?: (signal: AbortSignal | null) => void): Calls {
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
      onAuth?.(init?.signal ?? (input instanceof Request ? input.signal : null));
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
      return Response.json([]);
    }
    calls.catalog++;
    if (url.pathname.endsWith("/search_safety_references_ranked")) return Response.json({ code: "PGRST202" }, { status: 404 });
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

type Body = { vectorSearch: { enabled: boolean; attempted: boolean; reason: string } };

beforeEach(() => {
  resetSafetyReferenceCacheForTests();
  resetSafetyReferenceRankedRpcStateForTests();
  vi.stubEnv("SUPABASE_URL", "https://catalog.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("KOSHA_GUIDE_CORPUS_DIR", "");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("안전 지식 검색 — 임베딩 호출은 로그인한 요청만", () => {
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
    }
  );

  it("요청을 취소하면 회원 확인에 쓰인 fetch도 취소하고 검색을 시작하지 않는다", async () => {
    const controller = new AbortController();
    const signals: (AbortSignal | null)[] = [];
    const calls = stubNetwork(signal => {
      signals.push(signal);
      controller.abort(new Error("cancelled fixture"));
    });
    await expect(search("합성 인증 중단", MEMBER_TOKEN, { signal: controller.signal })).rejects.toThrow("cancelled fixture");
    expect(signals.map(signal => signal?.aborted)).toEqual([true]);
    expect(calls).toMatchObject({ auth: 1, embedding: 0, catalog: 0 });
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

    expect(response.status).not.toBe(401);
    expect(calls.catalog).toBeGreaterThan(0);
    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 0 });
    expect(body.vectorSearch).toMatchObject({ enabled: false, attempted: false, reason: "disabled" });
  });

  it("틀린 토큰·비회원(익명 세션) 토큰은 비로그인과 같이 다룬다", async () => {
    const calls = stubNetwork();
    const wrong = await search("합성 질의 틀린 토큰", "synthetic-wrong-token");
    const guest = await search("합성 질의 익명 세션", GUEST_TOKEN);

    expect([wrong.status, guest.status]).not.toContain(401);
    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 2 });
  });

  it("같은 질의가 겹쳐도 비로그인 요청이 회원 요청의 벡터 검색에 묻어가지 않는다", async () => {
    const calls = stubNetwork();
    const [member, anonymous] = await Promise.all([
      search("합성 질의 겹침 외벽 도장", MEMBER_TOKEN),
      search("합성 질의 겹침 외벽 도장"),
    ]);

    expect(calls.embedding).toBe(1);
    expect((await member.json() as Body).vectorSearch.attempted).toBe(true);
    expect((await anonymous.json() as Body).vectorSearch.attempted).toBe(false);
  });

  it("벡터 검색이 꺼진 구성에서는 로그인 확인도 하지 않는다", async () => {
    vi.stubEnv("SAFETY_REFERENCE_VECTOR_SEARCH", "0");
    const calls = stubNetwork();
    await search("합성 질의 꺼진 구성", MEMBER_TOKEN);

    expect(calls).toMatchObject({ embedding: 0, vectorRpc: 0, auth: 0 });
  });
});

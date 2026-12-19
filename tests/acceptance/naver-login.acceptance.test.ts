// @vitest-environment node
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as route from "../../app/api/auth/naver/userinfo/route";
import { readLastMethod, rememberLoginMethod } from "../../lib/auth-callback";
import { NextRequest } from "next/server";

const endpoint = "https://www.safeclaw.kr/api/auth/naver/userinfo";
const profileUrl = "https://openapi.naver.com/v1/nid/me";
const token = "synthetic_naver_access_7c013b";
const bearer = `Bearer ${token}`;
const id = "naver-subject-014";
const profile = { id, email: "tester@example.org", name: "테스트" };
const fetchMock = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return mock;
});

beforeEach(() => {
  fetchMock.mockReset().mockRejectedValue(new Error("Unexpected fetch"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function request(auth: string | null = bearer, method = "GET") {
  return new NextRequest(endpoint, {
    method,
    headers: auth === null ? {} : { Authorization: auth },
  });
}

function success(response: Record<string, unknown>) {
  return Response.json({ resultcode: "00", message: "success", response });
}

async function readProfile(fields: Record<string, unknown>) {
  fetchMock.mockResolvedValueOnce(success(fields));
  const response = await route.GET(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toMatch(/^application\/json\b/i);
  const claims: unknown = await response.json();
  return claims;
}

function expectNoStore(response: Response) {
  expect(response.headers.get("cache-control")).toMatch(/(?:^|,)\s*no-store\s*(?:,|$)/i);
}

async function expectFailure(response: Response, status: 401 | 502) {
  expect(response.status).toBe(status);
  expectNoStore(response);
  expect(await response.json()).toStrictEqual({
    error: status === 401 ? "invalid_token" : "upstream_error",
  });
}

describe("GET /api/auth/naver/userinfo", () => {
  it("같은 토큰으로 네이버 프로필을 캐시 없이 GET하고 최상위 클레임을 반환한다", async () => {
    expect(await readProfile(profile)).toStrictEqual({
      sub: id, email: profile.email, name: profile.name, email_verified: false,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [input, init] = fetchMock.mock.calls[0];
    const outgoing = new Request(input, init);
    expect(outgoing.url).toBe(profileUrl);
    expect(outgoing.method).toBe("GET");
    expect(outgoing.headers.get("authorization")).toBe(bearer);
    expect(outgoing.cache).toBe("no-store");
  });

  it("이메일 제공에 동의하지 않아도 식별값만으로 성공한다", async () => {
    expect(await readProfile({ id })).toStrictEqual({ sub: id, email_verified: false });
  });

  it("이메일 앞뒤 공백을 제거하고 소문자로 바꾼다", async () => {
    expect(await readProfile({ id, email: "  TeSTer@EXAMPLE.ORG  " }))
      .toStrictEqual({ sub: id, email: profile.email, email_verified: false });
  });

  it.each([
    { email: "", name: "" },
    { email: "   ", name: null },
    { email: 123, name: ["test"] },
  ])("비었거나 문자열이 아닌 선택 항목은 생략한다 (%#)", async (fields) => {
    expect(await readProfile({ id, ...fields })).toStrictEqual({ sub: id, email_verified: false });
  });

  it("추가 개인정보와 네이버 응답 구조를 그대로 내보내지 않는다", async () => {
    const claims = await readProfile({
      ...profile, mobile: "private", birthday: "01-01", gender: "U",
      profile_image: "https://example.org/image", nickname: "private", extra: "private",
    });
    expect(claims).toStrictEqual({
      sub: id, email: profile.email, name: profile.name, email_verified: false,
    });
  });

  it("네이버 응답에 인증 표시가 들어와도 email_verified는 항상 false다", async () => {
    const claims = await readProfile({ ...profile, email_verified: true });
    expect(claims).toHaveProperty("email_verified", false);
  });

  it.each([null, "Basic abc", "Bearer   ", "Bearer abc def"])(
    "잘못된 Authorization (%s)은 네이버 호출 없이 401을 반환한다",
    async (auth) => {
      await expectFailure(await route.GET(request(auth)), 401);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("줄바꿈이 섞인 토큰은 네이버에 전달하지 않는다", async () => {
    const req = request();
    // Native Headers rejects CRLF before a handler can inspect it.
    const original = req.headers.get.bind(req.headers);
    vi.spyOn(req.headers, "get").mockImplementation((key) =>
      key.toLowerCase() === "authorization" ? "Bearer abc\r\ndef" : original(key),
    );
    await expectFailure(await route.GET(req), 401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 403])("네이버 HTTP %i는 본문 없이도 401로 변환한다", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await expectFailure(await route.GET(request()), 401);
  });

  it("HTTP 200이어도 resultcode가 00이 아니면 401을 반환한다", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ resultcode: "024", response: profile }));
    await expectFailure(await route.GET(request()), 401);
  });

  it("네이버 5xx는 본문의 오류 코드와 관계없이 502로 변환한다", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ resultcode: "999" }, { status: 503 }));
    await expectFailure(await route.GET(request()), 502);
  });

  it("네이버 연결 실패는 502로 변환한다", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Connection failed"));
    await expectFailure(await route.GET(request()), 502);
  });

  it("응답이 없으면 8초에 시간 초과로 502를 반환한다", async () => {
    vi.useFakeTimers();
    // Node's native AbortSignal.timeout uses a timer outside Vitest's fake clock.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    fetchMock.mockImplementationOnce((input, init) => new Promise<Response>((_, reject) => {
      const { signal } = new Request(input, init);
      const abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    }));
    const finished = vi.fn((response: Response) => response);
    const pending = Promise.resolve(route.GET(request())).then(finished);
    await vi.advanceTimersByTimeAsync(7999);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toHaveBeenCalledOnce();
    await expectFailure(await pending, 502);
  });

  it("JSON이 아닌 HTML은 502로 변환한다", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>Unavailable</html>", {
      headers: { "Content-Type": "text/html" },
    }));
    await expectFailure(await route.GET(request()), 502);
  });

  it.each([{ id: 42 }, { id: "" }, {}])(
    "숫자·빈 값·누락된 id는 502로 변환한다 (%#)",
    async (fields) => {
      fetchMock.mockResolvedValueOnce(success(fields));
      await expectFailure(await route.GET(request()), 502);
    },
  );

  it("성공 응답은 Cache-Control에 no-store를 포함한다", async () => {
    fetchMock.mockResolvedValueOnce(success(profile));
    const response = await route.GET(request());
    expect(response.status).toBe(200);
    expectNoStore(response);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const)(
    "Next.js가 %s 요청에 405를 반환한다",
    async (method) => {
      // Include framework-generated handlers for methods missing from the route.
      const { autoImplementMethods } = await import(
        "next/dist/server/route-modules/app-route/helpers/auto-implement-methods"
      );
      const handler = autoImplementMethods(route)[method];
      const response = await handler(request(bearer, method), {});
      expect(response).toHaveProperty("status", 405);
    },
  );

  it("성공·거절·장애 시 토큰과 네이버 본문을 console에 남기지 않는다", async () => {
    const output: string[] = [];
    const capture = (...args: unknown[]) => {
      output.push(inspect(args, { depth: null, maxStringLength: null, showHidden: true }));
    };
    for (const method of [
      "log", "info", "warn", "error", "debug", "trace", "dir", "table", "dirxml",
      "group", "groupCollapsed", "assert",
    ] as const) {
      vi.spyOn(console, method).mockImplementation(capture);
    }
    const marker = "private_payload_803bc";
    fetchMock
      .mockResolvedValueOnce(success({ ...profile, nickname: marker }))
      .mockResolvedValueOnce(Response.json({ resultcode: "024", message: marker }))
      .mockResolvedValueOnce(new Response(marker, { status: 503 }))
      .mockRejectedValueOnce(new Error(`Failed: ${bearer}`));
    for (const status of [200, 401, 502, 502]) {
      const response = await route.GET(request());
      expect(response.status).toBe(status);
      await response.text();
    }
    for (const secret of [token, marker, id, profile.email, profile.name]) {
      expect(output.join("\n")).not.toContain(secret);
    }
  });
});

describe("LoginMethod", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => Array.from(values.keys())[index] ?? null,
      removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, String(value)); },
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("window", { localStorage: storage });
  });

  it("naver를 마지막 로그인 방법으로 저장하고 읽는다", () => {
    rememberLoginMethod("naver");
    expect(readLastMethod()).toBe("naver");
  });

  it("저장된 값이 지원하지 않는 방법이면 null을 반환한다", () => {
    rememberLoginMethod("naver");
    expect(readLastMethod()).toBe("naver");
    vi.spyOn(localStorage, "getItem").mockReturnValue("unknown-provider");
    expect(readLastMethod()).toBeNull();
  });
});

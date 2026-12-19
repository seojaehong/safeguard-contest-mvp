import { createRateLimiter } from "@/lib/rate-limit";
import { checkPublicRateLimit, publicRateLimitResponse } from "@/lib/public-distributed-rate-limit";

// Supabase Auth 의 사용자 정의 OAuth2 제공자(custom:naver)가 부르는 userinfo 주소.
// 네이버 프로필 API 는 { resultcode, response: { id, email, name } } 로 감싸 주는데
// Supabase 는 최상위 sub·email 만 읽으므로 여기서 평탄화한다.
// 네이버는 이메일 인증 여부를 알려 주지 않으므로 email_verified 는 항상 false — 기존 계정과 자동으로 묶지 않는다.

export const dynamic = "force-dynamic";

const NAVER_PROFILE_URL = "https://openapi.naver.com/v1/nid/me";
const NAVER_TIMEOUT_MS = 8_000;
// 요청은 Supabase 서버 한 곳에서 오므로 IP 기준 한도를 넉넉히 둔다(로그인 1회 = 호출 1회).
const LIMIT = 120;
const WINDOW_MS = 60_000;
const instanceLimiter = createRateLimiter({ limit: LIMIT, windowMs: WINDOW_MS });

const HEADERS = { "Cache-Control": "no-store" };

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: HEADERS });
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (\S+)$/u.exec(header.trim());
  return match ? match[1] : null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export async function GET(request: Request) {
  const token = bearer(request);
  if (!token) return json({ error: "invalid_token" }, 401);

  const limited = publicRateLimitResponse(await checkPublicRateLimit({
    request, namespace: "naver-userinfo", limit: LIMIT, windowMs: WINDOW_MS, instanceLimiter
  }));
  if (limited) return limited;

  let upstream: Response;
  try {
    upstream = await fetch(NAVER_PROFILE_URL, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(NAVER_TIMEOUT_MS)
    });
  } catch {
    console.warn("naver userinfo: upstream request failed");
    return json({ error: "upstream_error" }, 502);
  }
  if (upstream.status === 401 || upstream.status === 403) return json({ error: "invalid_token" }, 401);
  if (!upstream.ok) {
    console.warn("naver userinfo: upstream status", upstream.status);
    return json({ error: "upstream_error" }, 502);
  }

  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    console.warn("naver userinfo: upstream body was not JSON");
    return json({ error: "upstream_error" }, 502);
  }
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  if (record.resultcode !== undefined && record.resultcode !== "00") return json({ error: "invalid_token" }, 401);
  const profile = record.response && typeof record.response === "object" ? record.response as Record<string, unknown> : {};
  const sub = text(profile.id);
  if (!sub) {
    console.warn("naver userinfo: profile id missing");
    return json({ error: "upstream_error" }, 502);
  }
  const email = text(profile.email)?.toLowerCase();
  const name = text(profile.name);
  return json({ sub, ...(email && { email }), email_verified: false, ...(name && { name }) }, 200);
}

function methodNotAllowed() {
  return json({ error: "method_not_allowed" }, 405);
}

export {
  methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE,
  methodNotAllowed as HEAD, methodNotAllowed as OPTIONS
};

import { getBrowserSupabaseClient } from "@/lib/public-home-account";

export type Org = { id: string; name: string; sites: { id: string; name: string }[] };

export async function memberSession() {
  const client = getBrowserSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session?.user.is_anonymous ? null : data.session;
}

export const LEDGER_REQUEST_ERROR = "요청을 마치지 못했어요. 잠시 뒤 다시 눌러 주세요.";

/** 서버에 닿지 못했다. 브라우저의 영어 문구(Failed to fetch)를 그대로 보이지 않는다 */
export class ConnectionError extends Error {
  constructor(cause: unknown) {
    super("인터넷 연결이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.", { cause });
  }
}
/** fetch 와 같고, 연결이 끊기면 우리말로 알린다 */
export const reach: typeof fetch = (input, init) => fetch(input, init).catch(cause => { throw new ConnectionError(cause); });

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: number) {
    super(message);
  }
}
export async function call<T>(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
  const token = (await memberSession())?.access_token;
  if (!token) throw new ApiError(401, "LOGIN_REQUIRED", "로그인이 필요합니다.");
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  const res = await reach(`/api/risk-v0/ledger/${path}${qs}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  // 성공 응답을 끝까지 못 읽었으면 성공으로 다루지 않는다
  const json = (await res.json().catch(cause => { if (res.ok) throw new ConnectionError(cause); return {}; })) as { code?: string; message?: string } & T;
  if (!res.ok) {
    const hint = res.headers.get("retry-after");
    const delay = hint ? (/^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()) : NaN;
    throw new ApiError(res.status, json.code ?? "ERROR", json.message?.trim() || LEDGER_REQUEST_ERROR, Number.isFinite(delay) ? Math.max(0, delay) : undefined);
  }
  return json;
}

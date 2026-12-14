import { getBrowserSupabaseClient } from "@/lib/public-home-account";

export type Org = { id: string; name: string; sites: { id: string; name: string }[] };

export async function memberSession() {
  const client = getBrowserSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session?.user.is_anonymous ? null : data.session;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
export async function call<T>(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
  const token = (await memberSession())?.access_token;
  if (!token) throw new ApiError(401, "LOGIN_REQUIRED", "로그인이 필요합니다.");
  const qs = query ? `?${new URLSearchParams(query).toString()}` : "";
  const res = await fetch(`/api/risk-v0/ledger/${path}${qs}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  const json = (await res.json().catch(() => ({}))) as { code?: string; message?: string } & T;
  if (!res.ok) throw new ApiError(res.status, json.code ?? "ERROR", json.message ?? `요청이 실패했습니다(${res.status}).`);
  return json;
}

import { LAUNCH_HOME } from "./launch-home";

export type AuthHashSession = {
  accessToken: string;
  refreshToken: string;
};

export const AUTH_TRANSACTION_STORAGE_KEY = "safeclaw.auth.callback.transaction";
const AUTH_TRANSACTION_MAX_AGE_MS = 15 * 60_000;
const LAST_LOGIN_METHOD = "safeclaw:last-login-method";

export type LoginMethod = "kakao" | "naver" | "google" | "claude" | "email";

function isLoginMethod(value: unknown): value is LoginMethod {
  return value === "kakao" || value === "naver" || value === "google" || value === "claude" || value === "email";
}

export function readLastMethod(): LoginMethod | null {
  try {
    const value = window.localStorage.getItem(LAST_LOGIN_METHOD);
    return isLoginMethod(value) ? value : null;
  } catch {
    console.warn("Could not read the last login method");
    return null;
  }
}

export function rememberLoginMethod(method: LoginMethod) {
  try {
    window.localStorage.setItem(LAST_LOGIN_METHOD, method);
  } catch {
    console.warn("Could not save the last login method");
  }
}

export type AuthTransaction = {
  state: string;
  createdAt: number;
  // Keep pending methods separate across tabs, including email links opened in a new tab.
  method?: LoginMethod;
  // 로그인이 아니라 내 계정에서 시작한 「다른 로그인 방법 연결」
  link?: true;
};

type AuthTransactionStorage = Pick<Storage, "getItem" | "removeItem">;

export function createAuthTransaction(
  createdAt = Date.now(),
  state: string = crypto.randomUUID()
): AuthTransaction {
  return { state, createdAt };
}

export function transactionKey(state: string) {
  return AUTH_TRANSACTION_STORAGE_KEY + ":" + state;
}

export function storeAuthTransaction(storage: Storage, transaction: AuthTransaction) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (!key?.startsWith(AUTH_TRANSACTION_STORAGE_KEY + ":")) continue;
    try {
      const saved = JSON.parse(storage.getItem(key) ?? "null") as AuthTransaction | null;
      if (saved && transaction.createdAt - saved.createdAt <= AUTH_TRANSACTION_MAX_AGE_MS) continue;
    } catch (error) {
      console.warn("Invalid pending sign-in", error);
    }
    storage.removeItem(key);
  }
  storage.setItem(transactionKey(transaction.state), JSON.stringify(transaction));
}

export function consumeAuthTransaction(
  storage: AuthTransactionStorage,
  receivedState: string | null | undefined,
  now = Date.now()
): AuthTransaction | null {
  if (!receivedState) return null;
  const key = transactionKey(receivedState);
  const pending = storage.getItem(key);
  // Accept links sent before the rollout until their original expiry.
  const serialized = pending ?? storage.getItem(AUTH_TRANSACTION_STORAGE_KEY);
  if (!serialized) return null;

  try {
    const parsed = JSON.parse(serialized) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.state !== receivedState || typeof record.createdAt !== "number") return null;
    storage.removeItem(pending === null ? AUTH_TRANSACTION_STORAGE_KEY : key);
    if (!Number.isSafeInteger(record.createdAt) || record.createdAt > now || now - record.createdAt > AUTH_TRANSACTION_MAX_AGE_MS) return null;
    const transaction: AuthTransaction = { state: receivedState, createdAt: record.createdAt };
    if (isLoginMethod(record.method)) transaction.method = record.method;
    if (record.link === true) transaction.link = true;
    return transaction;
  } catch {
    console.warn("Could not consume pending sign-in");
    return null;
  }
}

export function parseAuthHashSession(hash: string): AuthHashSession | null {
  const normalizedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!normalizedHash) return null;

  const params = new URLSearchParams(normalizedHash);
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const tokenType = params.get("token_type");

  if (!accessToken || !refreshToken) return null;
  if (tokenType && tokenType.toLowerCase() !== "bearer") return null;

  return { accessToken, refreshToken };
}

// 소셜 로그인이 중간에 끊기거나 시간이 지나면(bad_oauth_state 등) 수파베이스가 error 를 붙여 돌려보낸다.
export function hasAuthErrorParams(search: string, hash: string): boolean {
  const query = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const fragment = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return [query, fragment].some(params => params.has("error") || params.has("error_code"));
}

// 계정 연결이 실패해 돌아오면 내 계정 화면에서 알린다. 주소에 실린 값은 그대로 넘기지 않고 아는 이유만 옮긴다.
export function linkErrorPath(method: LoginMethod | undefined, search: string, hash: string): string {
  const received = [search.replace(/^\?/, ""), hash.replace(/^#/, "")].map(part => new URLSearchParams(part));
  // 오류 코드 없이 422 와 설명만 주는 서버 판도 있다
  const taken = received.some(params => params.get("error_code") === "identity_already_exists"
    || /already linked/i.test(params.get("error_description") ?? ""));
  const params = new URLSearchParams();
  if (method) params.set("link", method);
  params.set("link_error", taken ? "identity_already_exists" : "failed");
  return "/account?" + params.toString();
}

export function resolveSafeNextPath(nextPath: string | null | undefined, fallback = LAUNCH_HOME): string {
  if (!nextPath) return fallback;
  if (!nextPath.startsWith("/")) return fallback;
  if (nextPath.startsWith("//")) return fallback;
  if (nextPath.includes("\\") || Array.from(nextPath).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return fallback;
  return nextPath;
}

export function buildAuthCallbackUrl(
  origin: string,
  nextPath: string | null | undefined,
  transactionState?: string
): string {
  const safeNextPath = resolveSafeNextPath(nextPath);
  const params = new URLSearchParams({ next: safeNextPath });
  if (transactionState) params.set("auth_tx", transactionState);
  return `${origin}/auth/callback?${params.toString()}`;
}

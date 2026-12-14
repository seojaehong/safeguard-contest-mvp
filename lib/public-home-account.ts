import type { User } from "@supabase/supabase-js";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";
import { clearStoredSafeClawUserContent } from "@/lib/current-workpack";

let browserClient: ReturnType<typeof createSafeClawBrowserSupabaseClient> | undefined;

export function getBrowserSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return browserClient ??= createSafeClawBrowserSupabaseClient(url, key);
}

let signingOut = false;
export function isSigningOut() { return signingOut; }

let pendingSync = Promise.resolve();
let lastToken: string | null | undefined;
let retryLogout: (() => Promise<void>) | undefined;

async function updateOperatorCookie(token?: string) {
  const response = await fetch("/api/operator-session", {
    method: token ? "POST" : "DELETE",
    headers: token ? { authorization: "Bearer " + token } : {},
    signal: AbortSignal.timeout(8000),
    keepalive: true
  });
  if (!response.ok) throw new Error("Operator session update failed");
}

export function syncOperatorSession(token?: string) {
  if ((token ?? null) === lastToken) return pendingSync;
  const switching = token && lastToken && token !== lastToken;
  lastToken = token ?? null;
  // Serialize changes, including sign-out while a previous POST is in flight.
  pendingSync = pendingSync.catch(error => {
    console.warn("Retrying operator session update", error);
  }).then(async () => {
    if (switching) await updateOperatorCookie();
    await updateOperatorCookie(token);
  }).catch(async error => {
    if (lastToken === (token ?? null)) lastToken = undefined;
    if (token) await updateOperatorCookie();
    throw error;
  });
  return pendingSync;
}

export function clearAccountData() {
  for (const clear of [
    () => clearStoredSafeClawUserContent(window.localStorage),
    () => clearStoredSafeClawUserContent(window.sessionStorage)
  ]) {
    try {
      if (clear().failedKeys.length) console.warn("Could not clear all work data");
    } catch (error) { console.warn("Could not access browser storage", error); }
  }
}

export function subscribeToPublicHomeAccount(onChange: (user: User | null) => void) {
  const client = getBrowserSupabaseClient();
  if (!client) {
    onChange(null);
    return;
  }
  let previous: string | undefined;
  const { data } = client.auth.onAuthStateChange((event, session) => {
    const user = session && !session.user.is_anonymous ? session.user : null;
    if (typeof window !== "undefined") {
      if (event === "SIGNED_OUT" || (previous && previous !== user?.id)) clearAccountData();
      if (user) retryLogout = undefined;
      if (!signingOut && (session?.access_token || event === "SIGNED_OUT" || event === "INITIAL_SESSION")) {
        // Auth callbacks must not wait for a nested Supabase request.
        void syncOperatorSession(user ? session?.access_token : undefined).catch(error => {
          console.warn("Could not update operator session", error);
        });
      }
    }
    previous = user?.id;
    onChange(user);
  });
  return () => data.subscription.unsubscribe();
}

export async function signOutAccount() {
  const client = getBrowserSupabaseClient();
  if (!client || signingOut) return;
  signingOut = true;
  clearAccountData();
  try {
    // Supabase removes the local session even when revocation fails. Retry only
    // that same user-scoped logout request, never restore the removed session.
    const revoke = async () => {
      const { data, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (!data.session && retryLogout) return retryLogout();
      const token = data.session?.access_token;
      const { error } = await client.auth.signOut();
      if (error) {
        if (token) retryLogout = async () => {
          const result = await client.auth.admin.signOut(token, "global");
          // 이미 폐기·만료된 세션이면 서버에서 끝난 것이다. 재시도 고리에 가두지 않는다.
          const status = (result.error as { status?: number } | null)?.status;
          if (result.error && result.error.name !== "AuthSessionMissingError" && ![401, 403, 404].includes(status ?? 0)) throw result.error;
        };
        throw error;
      }
    };
    const [cookie, auth] = await Promise.allSettled([syncOperatorSession(), revoke()]);
    if (auth.status === "rejected") throw auth.reason;
    retryLogout = undefined;
    if (cookie.status === "rejected") throw cookie.reason;
    window.location.replace("/");
  } finally {
    signingOut = false;
    clearAccountData();
  }
}

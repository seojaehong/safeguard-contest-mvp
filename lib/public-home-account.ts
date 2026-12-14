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
let lastToken: string | undefined;

export function syncOperatorSession(token?: string) {
  if (token && token === lastToken) return pendingSync;
  lastToken = token;
  pendingSync = pendingSync.then(async () => {
    const response = await fetch("/api/operator-session", {
      method: token ? "POST" : "DELETE",
      headers: token ? { authorization: "Bearer " + token } : {},
      signal: AbortSignal.timeout(8000),
      keepalive: true
    });
    if (!response.ok) throw new Error("Operator session update failed");
  }).catch(error => {
    lastToken = undefined;
    console.warn("Could not update operator session", error);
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
      if (!signingOut && (session?.access_token || event === "SIGNED_OUT")) {
        // Auth callbacks must not wait for a nested Supabase request.
        void syncOperatorSession(user ? session?.access_token : undefined);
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
  const cleared = syncOperatorSession();
  try {
    const { error } = await client.auth.signOut();
    if (error) throw error;
    await cleared;
    window.location.replace("/");
  } catch (error) {
    await cleared;
    signingOut = false;
    throw error;
  } finally {
    clearAccountData();
  }
}

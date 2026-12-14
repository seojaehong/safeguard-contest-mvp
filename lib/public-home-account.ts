import type { User } from "@supabase/supabase-js";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";
import { clearStoredSafeClawUserContent } from "@/lib/current-workpack";
import { clearCarry } from "@/lib/risk-v0/first-time/carry";

let browserClient: ReturnType<typeof createSafeClawBrowserSupabaseClient> | undefined;

export function getBrowserSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return browserClient ??= createSafeClawBrowserSupabaseClient(url, key);
}

export function subscribeToPublicHomeAccount(onChange: (user: User | null) => void) {
  const client = getBrowserSupabaseClient();
  if (!client) {
    onChange(null);
    return;
  }
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    onChange(session && !session.user.is_anonymous ? session.user : null);
  });
  return () => data.subscription.unsubscribe();
}

export async function signOutAccount() {
  const client = getBrowserSupabaseClient();
  if (!client) throw new Error("로그인 연결을 확인해 주세요.");
  try { clearCarry(sessionStorage); } catch (error) { console.warn("Cannot clear carry", error); }
  try {
    const { error } = await client.auth.signOut();
    if (error) throw error;
  } finally {
    const cleanup = clearStoredSafeClawUserContent(window.localStorage);
    if (cleanup.failedKeys.length) console.warn("Could not clear all local work data");
  }
  window.location.replace("/");
}

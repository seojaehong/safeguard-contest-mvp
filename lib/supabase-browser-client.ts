import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { clearCarry } from "./auth-session-cleanup";

let browser: { url: string; anonKey: string; client: SupabaseClient } | undefined;

export function createSafeClawBrowserSupabaseClient(url: string, anonKey: string): SupabaseClient {
  if (typeof window !== "undefined" && browser?.url === url && browser.anonKey === anonKey) return browser.client;
  const client = createClient(url, anonKey, {
    auth: { detectSessionInUrl: false }
  });
  if (typeof window !== "undefined") {
    let previousUser: string | undefined;
    client.auth.onAuthStateChange((event, session) => {
      if (previousUser && (event === "SIGNED_OUT" || (session && session.user.id !== previousUser))) clearCarry();
      previousUser = session?.user.id;
    });
    browser = { url, anonKey, client };
  }
  return client;
}

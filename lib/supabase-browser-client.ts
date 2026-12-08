import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { clearCarry } from "./risk-v0/first-time/carry";

export function createSafeClawBrowserSupabaseClient(url: string, anonKey: string): SupabaseClient {
  const client = createClient(url, anonKey, {
    auth: { detectSessionInUrl: false }
  });
  client.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") clearCarry();
  });
  return client;
}

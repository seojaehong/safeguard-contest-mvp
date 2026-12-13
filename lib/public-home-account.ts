import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";

let browserClient: ReturnType<typeof createSafeClawBrowserSupabaseClient> | undefined;

export function subscribeToPublicHomeAccount(onChange: (signedIn: boolean) => void) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return;

  browserClient ??= createSafeClawBrowserSupabaseClient(url, key);
  const { data } = browserClient.auth.onAuthStateChange((_event, session) => {
    onChange(Boolean(session && !session.user.is_anonymous));
  });
  return () => data.subscription.unsubscribe();
}

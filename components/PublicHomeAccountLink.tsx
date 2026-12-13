"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";

export function PublicHomeAccountLink({ assessmentHref }: { assessmentHref: typeof LAUNCH_HOME | "/?composer=1" }) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;

    const client = createSafeClawBrowserSupabaseClient(url, key);
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session && !session.user.is_anonymous));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (signedIn) {
    return <Link className="nav-link nav-link-login nav-link-account" href={assessmentHref}>내 평가표 열기</Link>;
  }

  const loginHref = assessmentHref === LAUNCH_HOME ? "/login" : `/login?next=${encodeURIComponent(assessmentHref)}` as const;
  return <Link className="nav-link nav-link-login" href={loginHref}>로그인</Link>;
}

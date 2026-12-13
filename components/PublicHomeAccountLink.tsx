"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { subscribeToPublicHomeAccount } from "@/lib/public-home-account";

export function PublicHomeAccountLink({ assessmentHref }: { assessmentHref: typeof LAUNCH_HOME | "/?composer=1" }) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => subscribeToPublicHomeAccount(setSignedIn), []);

  if (signedIn) {
    return <Link className="nav-link nav-link-login nav-link-account" href={assessmentHref}>내 평가표 열기</Link>;
  }

  const loginHref = assessmentHref === LAUNCH_HOME ? "/login" : `/login?next=${encodeURIComponent(assessmentHref)}` as const;
  return <Link className="nav-link nav-link-login" href={loginHref}>로그인</Link>;
}

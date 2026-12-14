"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { signOutAccount, subscribeToPublicHomeAccount } from "@/lib/public-home-account";

export function SignOutButton() {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  return <>
    <button type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        await signOutAccount();
      } catch (error) {
        console.error("Account sign out failed", error);
        setFailed(true);
        setBusy(false);
      }
    }}>로그아웃</button>
    {failed && <p role="alert">로그아웃하지 못했어요. 다시 시도해 주세요.</p>}
  </>;
}

export function PublicHomeAccountLink({ assessmentHref }: { assessmentHref: typeof LAUNCH_HOME | "/?composer=1" }) {
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeToPublicHomeAccount(account => {
    setUser(account);
    if (!account) setOpen(false);
  }), []);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  if (!user) {
    const loginHref = assessmentHref === LAUNCH_HOME ? "/login" : `/login?next=${encodeURIComponent(assessmentHref)}`;
    return <a className="nav-link nav-link-login" href={loginHref}>로그인</a>;
  }

  const label = [user.user_metadata?.full_name, user.user_metadata?.name, user.email?.split("@")[0]]
    .find((value: unknown): value is string => typeof value === "string" && Boolean(value.trim())) || "내 계정";
  return <div className="account-nav" ref={root} onKeyDown={event => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const moveFocus = () => {
        const items = Array.from(root.current?.querySelectorAll<HTMLElement>(".account-links a, .account-links button") ?? []);
        const index = items.findIndex(item => item === document.activeElement);
        items.at(index < 0 ? (direction > 0 ? 0 : -1) : (index + direction) % items.length)?.focus();
      };
      if (open) moveFocus();
      else requestAnimationFrame(moveFocus);
    }
  }}>
    <button className="nav-link nav-link-login nav-link-account" ref={toggle} type="button"
      aria-expanded={open} aria-controls="account-links" onClick={() => setOpen(!open)}>
      <span>{label}</span><span aria-hidden="true">▾</span>
    </button>
    <div id="account-links" className="account-links" hidden={!open}>
      <a href="/tools/risk-ledger">내 평가표</a>
      <a href="/account">내 계정</a>
      <SignOutButton />
    </div>
  </div>;
}

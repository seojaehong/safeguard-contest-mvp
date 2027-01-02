"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { signOutAccount, subscribeToPublicHomeAccount } from "@/lib/public-home-account";

export function SignOutButton({ retry = false }: { retry?: boolean } = {}) {
  const button = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (retry) button.current?.focus(); }, [retry]);
  return <button type="button" ref={button} aria-disabled={busy} onClick={async () => {
      if (busy) return;
      if (!retry) window.dispatchEvent(new CustomEvent("account-logout", { detail: false }));
      button.current?.focus();
      setBusy(true);
      try {
        await signOutAccount();
      } catch (error) {
        console.error("Account sign out failed", error);
        window.dispatchEvent(new CustomEvent("account-logout", { detail: true }));
        button.current?.focus();
        setBusy(false);
      }
    }}>{retry ? "로그아웃 다시 시도" : "로그아웃"}</button>;
}

export function LogoutNotice() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const notify = (event: Event) => setFailed((event as CustomEvent<boolean>).detail);
    window.addEventListener("account-logout", notify);
    return () => window.removeEventListener("account-logout", notify);
  }, []);
  return failed ? <div className="landing-container account-warning" role="alert">
    서버 로그아웃을 확인하지 못했습니다. <SignOutButton retry />
  </div> : null;
}

export function PublicHomeAccountLink({ assessmentHref }: { assessmentHref: typeof LAUNCH_HOME | "/?composer=1" }) {
  const [user, setUser] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const pendingFocus = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (open) pendingFocus.current?.();
    pendingFocus.current = null;
  }, [open]);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeToPublicHomeAccount(account => {
    setUser(account);
    if (!account) setOpen(false);
    else window.dispatchEvent(new CustomEvent("account-logout", { detail: false }));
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
    const loginHref = assessmentHref === LAUNCH_HOME ? "/login" : `/login?next=${encodeURIComponent(assessmentHref)}` as const;
    return <Link prefetch={false} className="nav-link nav-link-login" href={loginHref}>로그인</Link>;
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
        const items = Array.from(root.current?.querySelectorAll<HTMLElement>(".account-links a, .account-links button") ?? []).filter(item => item.offsetParent);
        const index = items.findIndex(item => item === document.activeElement);
        items.at(index < 0 ? (direction > 0 ? 0 : -1) : (index + direction) % items.length)?.focus();
      };
      if (open) moveFocus();
      else pendingFocus.current = moveFocus;
    }
  }}>
    <button className="nav-link nav-link-login nav-link-account" ref={toggle} type="button"
      aria-label={`${label} 계정 메뉴`} aria-expanded={open} aria-controls="account-links" onClick={() => setOpen(!open)}>
      <span>{label}</span><span aria-hidden="true">▾</span>
    </button>
    <div id="account-links" className="account-links" hidden={!open}>
      <Link prefetch={false} href={assessmentHref} onClick={() => setOpen(false)}>내 평가표</Link>
      <Link prefetch={false} className="account-factory" href="/factory" onClick={() => setOpen(false)}>제조업 6+1 사전점검</Link>
      <Link prefetch={false} href="/account" onClick={() => setOpen(false)}>내 계정</Link>
      <SignOutButton />
    </div>
  </div>;
}

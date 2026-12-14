"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { SignOutButton } from "./PublicHomeAccountLink";
import { isSigningOut, subscribeToPublicHomeAccount } from "@/lib/public-home-account";
import { ApiError, call, type Org } from "@/lib/risk-v0/ledger-client";
import styles from "./LaunchShell.module.css";

function requireLogin() {
  window.location.replace("/login?next=/account");
}

function SiteForm({ organizationId, site }: { organizationId: string; site: Org["sites"][number] }) {
  const [name, setName] = useState(site.name);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  return <form onSubmit={async event => {
    event.preventDefault();
    if (busy || !draft.trim()) return;
    setBusy(true);
    setNotice("");
    try {
      const saved = await call<{ name: string }>("PATCH", "context", { organizationId, siteId: site.id, siteName: draft });
      setName(saved.name);
      setDraft(saved.name);
      setNotice("사업장 이름을 저장했어요.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return requireLogin();
      setNotice("저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }}>
    <label>사업장 이름
      <input aria-label={`${name} 사업장 이름`} required maxLength={60} disabled={busy} value={draft} onChange={event => {
        setDraft(event.target.value);
        setNotice("");
      }} />
    </label>
    <button aria-label={`${name} 이름 저장`} disabled={busy || !draft.trim() || draft.trim() === name}>저장</button>
    {notice && <p role="status">{notice}</p>}
  </form>;
}

function MemberAccount({ user }: { user: User }) {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    void call<{ organizations: Org[] }>("GET", "context").then(result => {
      if (active) setOrgs(result.organizations);
    }).catch(reason => {
      if (!active) return;
      if (reason instanceof ApiError && reason.status === 401) return requireLogin();
      setError(true);
    });
    return () => { active = false; };
  }, [attempt]);
  const provider = user.app_metadata.provider;
  const method = provider === "kakao" ? "카카오" : provider === "google" ? "구글" : provider === "email" ? "이메일 링크" : "확인할 수 없어요";
  return <div className={styles.account}>
    <section>
      <h2>로그인 계정</h2>
      <p>{user.email || "등록된 이메일이 없어요."}</p>
      <p>로그인 방법 · {method}</p>
      <SignOutButton />
    </section>
    <section>
      <h2>내 사업장</h2>
      {error ? <div role="alert">사업장을 불러오지 못했어요. <button onClick={() => setAttempt(attempt + 1)}>다시 시도</button></div>
        : !orgs ? <p>불러오고 있어요.</p>
        : orgs.some(org => org.sites.length) ? orgs.filter(org => org.sites.length).map(org =>
          <div key={org.id}><strong>{org.name}</strong>
            {org.sites.map(site => <SiteForm key={site.id} organizationId={org.id} site={site} />)}
          </div>)
        : <a href="/tools/risk-ledger">사업장 만들기</a>}
    </section>
    <section>
      <h2>문의와 탈퇴</h2>
      <p>회원 탈퇴는 이메일 문의로 요청해 주세요.</p>
      <a href="mailto:jaehong@safeclaw.kr">jaehong@safeclaw.kr</a>
    </section>
  </div>;
}

export function AccountPanel() {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => subscribeToPublicHomeAccount(account => {
    setUser(account);
    if (!account && !isSigningOut()) requireLogin();
  }), []);
  return user ? <MemberAccount key={user.id} user={user} /> : <p>로그인을 확인하고 있어요.</p>;
}

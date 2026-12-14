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

function MemberAccount({ user, ledgerEnabled }: { user: User; ledgerEnabled: boolean }) {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ledgerEnabled) return;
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
  }, [attempt, ledgerEnabled]);
  const provider = user.app_metadata.provider;
  const method = provider === "kakao" ? "카카오" : provider === "google" ? "구글" : provider === "email" ? "이메일 링크" : "확인할 수 없어요";
  return <div className={styles.account}>
    <section>
      <h2>로그인 계정</h2>
      <p>{user.email || "등록된 이메일이 없어요."}</p>
      <p>로그인 방법 · {method}</p>
      <SignOutButton />
    </section>
    {ledgerEnabled && <section>
      <h2>내 사업장</h2>
      {error ? <div role="alert">사업장을 불러오지 못했어요. <button onClick={() => setAttempt(attempt + 1)}>다시 시도</button></div>
        : !orgs ? <p>불러오고 있어요.</p>
        : orgs.some(org => org.sites.length) ? orgs.filter(org => org.sites.length).map(org =>
          <div key={org.id}><strong>{org.name}</strong>
            <ul aria-label={org.name}>{org.sites.map(site => <li key={site.id}>{site.name}</li>)}</ul>
          </div>)
        : <a href="/tools/risk-ledger">사업장 만들기</a>}
    </section>}
    <section>
      <h2>문의와 탈퇴</h2>
      <p>회사·사업장 이름 변경과 회원 탈퇴는 이메일로 문의해 주세요.</p>
      <a href="mailto:jaehong@safeclaw.kr">jaehong@safeclaw.kr</a>
    </section>
  </div>;
}

export function AccountPanel({ ledgerEnabled = true }: { ledgerEnabled?: boolean } = {}) {
  const [user, setUser] = useState<User | null>();
  useEffect(() => subscribeToPublicHomeAccount(account => {
    setUser(account);
    if (!account && !isSigningOut()) requireLogin();
  }), []);
  if (user === null) return <p>계정 정보가 더 이상 표시되지 않습니다. <a href="/login?next=/account">다시 로그인</a></p>;
  return user ? <MemberAccount key={user.id} user={user} ledgerEnabled={ledgerEnabled} /> : <p>로그인을 확인하고 있어요.</p>;
}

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

const PROVIDER_LABEL: Record<string, string> = { "custom:naver": "네이버", "custom:claude": "Claude", kakao: "카카오", google: "구글", email: "이메일 링크" };

/** 이번에 로그인한 방법 — app_metadata.provider 는 계정을 처음 만든 방법이라 연결 계정 중 최근 로그인을 본다. */
export function signInMethod(user: Pick<User, "app_metadata" | "identities">): string {
  // 연결 계정으로 다시 로그인하면 수파베이스는 last_sign_in_at 을 그대로 두고 updated_at 만 바꾼다(261218 서울 DB 실측).
  const seenAt = (identity: { last_sign_in_at?: string; updated_at?: string }) =>
    Math.max(Date.parse(identity.last_sign_in_at ?? "") || 0, Date.parse(identity.updated_at ?? "") || 0);
  const latest = [...(user.identities ?? [])]
    .filter(identity => seenAt(identity) > 0)
    .sort((a, b) => seenAt(b) - seenAt(a))[0];
  const provider = latest?.provider ?? user.app_metadata.provider;
  return (provider && PROVIDER_LABEL[provider]) || "확인할 수 없어요";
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
  const withSites = orgs?.filter(org => org.sites.length) ?? [];
  return <div className={styles.account}>
    <section aria-labelledby="account-login">
      <h2 id="account-login">로그인 계정</h2>
      <dl className={styles.accountRows}>
        <div><dt>이메일</dt><dd>{user.email || "등록된 이메일이 없어요."}</dd></div>
        <div><dt>로그인 방법</dt><dd>{signInMethod(user)}</dd></div>
      </dl>
      <SignOutButton />
    </section>
    {ledgerEnabled && <section aria-labelledby="account-sites">
      <div className={styles.accountHead}>
        <h2 id="account-sites">내 사업장</h2>
        {withSites.length ? <a href="/tools/risk-ledger">위험성평가표 열기 →</a> : null}
      </div>
      {withSites.length > 0 && <p>사업장을 추가하려면 「위험성평가표 열기」에서 「사업장 추가」를 눌러 주세요.</p>}
      {error ? <div role="alert">사업장을 불러오지 못했어요. <button onClick={() => setAttempt(attempt + 1)}>다시 시도</button></div>
        : !orgs ? <p>불러오고 있어요.</p>
        : withSites.length ? withSites.map(org =>
          <div key={org.id} className={styles.accountOrg}><strong>{org.name}</strong>
            <ul aria-label={org.name}>{org.sites.map(site => <li key={site.id}>{site.name}</li>)}</ul>
          </div>)
        : <a href="/tools/risk-ledger">사업장 만들기</a>}
    </section>}
    <p className={styles.accountSupport}>
      회사·사업장 이름 변경과 회원 탈퇴는 이메일로 문의해 주세요. <a href="mailto:jaehong@safeclaw.kr">jaehong@safeclaw.kr</a>
    </p>
  </div>;
}

export function AccountPanel({ ledgerEnabled = true }: { ledgerEnabled?: boolean } = {}) {
  const [user, setUser] = useState<User | null>();
  useEffect(() => subscribeToPublicHomeAccount(account => {
    setUser(account);
    if (!account && !isSigningOut()) requireLogin();
  }), []);
  if (user === null) return <p>로그아웃됐어요. <a href="/login?next=/account">다시 로그인</a></p>;
  return user ? <MemberAccount key={user.id} user={user} ledgerEnabled={ledgerEnabled} /> : <p>로그인을 확인하고 있어요.</p>;
}

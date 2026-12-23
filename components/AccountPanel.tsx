"use client";

import { useEffect, useRef, useState } from "react";
import type { Provider, User, UserIdentity } from "@supabase/supabase-js";
import { SignOutButton } from "./PublicHomeAccountLink";
import { buildAuthCallbackUrl, createAuthTransaction, storeAuthTransaction, transactionKey, type LoginMethod } from "@/lib/auth-callback";
import { CLAUDE_LOGIN_ENABLED, NAVER_LOGIN_ENABLED } from "@/lib/login-switches";
import { getBrowserSupabaseClient, isSigningOut, subscribeToPublicHomeAccount } from "@/lib/public-home-account";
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

const SUPPORT_EMAIL = "jaehong@safeclaw.kr";
type LoginSwitches = { naver: boolean; claude: boolean };
const LOGIN_SWITCHES: LoginSwitches = { naver: NAVER_LOGIN_ENABLED, claude: CLAUDE_LOGIN_ENABLED };
// 로그인 화면의 버튼 순서 그대로
const LINK_PROVIDERS: { method: Exclude<LoginMethod, "email">; provider: string }[] = [
  { method: "kakao", provider: "kakao" },
  { method: "naver", provider: "custom:naver" },
  { method: "google", provider: "google" },
  { method: "claude", provider: "custom:claude" },
];

/** 로그인 화면에서 지금 고를 수 있는 방법인가 — 네이버·Claude 는 버튼 스위치를 따른다. */
function canSignInWith(provider: string, switches: LoginSwitches) {
  if (provider === "custom:naver") return switches.naver;
  if (provider === "custom:claude") return switches.claude;
  return provider === "kakao" || provider === "google" || provider === "email";
}

/** 이 방법을 끊고도 다시 들어올 길이 남는가 — 버튼이 꺼진 방법만 남기면 계정에 못 들어온다. */
export function canUnlinkProvider(identities: Pick<UserIdentity, "provider">[], provider: string, switches: LoginSwitches = LOGIN_SWITCHES): boolean {
  return identities.some(identity => identity.provider !== provider && canSignInWith(identity.provider, switches));
}

function unlinkBlockedReason(identities: Pick<UserIdentity, "provider">[], provider: string) {
  const others = identities.filter(identity => identity.provider !== provider).map(identity => PROVIDER_LABEL[identity.provider] ?? "다른");
  return others.length ? `${others.join("·")} 로그인은 지금 쓸 수 없어서 이 연결은 끊을 수 없어요` : "하나뿐인 로그인 방법이라 끊을 수 없어요";
}

/** 연결·해제가 안 된 이유를 쉬운 말로 — code 는 수파베이스 오류 코드(auth-js error-codes). */
export function linkFailureMessage(code: string | null | undefined, label: string, unlinking = false): string {
  if (code === "single_identity_not_deletable") return "하나뿐인 로그인 방법이라 끊을 수 없어요.";
  if (code === "email_conflict_identity_not_deletable") return `${label} 연결을 끊으면 계정 이메일이 다른 계정과 겹쳐서 끊을 수 없어요.`;
  if (unlinking) return "로그인 방법을 끊지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  switch (code) {
    // 그 수단으로 이미 따로 가입한 계정이 있다(네이버는 이메일 미인증이라 늘 별도 계정이 된다)
    case "identity_already_exists": return `이 ${label} 계정은 이미 다른 SafeClaw 계정에서 쓰고 있어요. 두 계정을 하나로 합치려면 ${SUPPORT_EMAIL} 로 알려 주세요.`;
    case "manual_linking_disabled": return `지금은 로그인 방법을 연결할 수 없어요. ${SUPPORT_EMAIL} 로 알려 주시면 확인할게요.`;
    default: return `${label} 연결을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요.`;
  }
}

const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code as string | undefined;

/** 다른 로그인 방법 연결 — 같은 이메일이 아니어도(네이버 등) 한 계정으로 묶는다. 수파베이스 「Manual linking」 설정이 켜져 있어야 한다. */
function LoginMethods({ identities, onChange }: { identities: UserIdentity[]; onChange: (identities: UserIdentity[]) => void }) {
  const [busy, setBusyState] = useState(false);
  // Guard clicks in the same event turn, before React disables the buttons.
  const changing = useRef(false);
  function setBusy(value: boolean) {
    changing.current = value;
    setBusyState(value);
  }
  const [notice, setNotice] = useState<{ failed?: boolean; text: string } | null>(null);
  // 연결을 마치고(또는 못 마치고) 돌아온 주소. 이 화면은 브라우저에서만 그린다.
  const [returned] = useState(() => new URLSearchParams(window.location.search));
  useEffect(() => {
    let active = true;
    const failed = returned.has("link_error");
    const row = LINK_PROVIDERS.find(item => item.method === (failed ? returned.get("link") : returned.get("linked")));
    const label = row ? PROVIDER_LABEL[row.provider] : "로그인 방법";
    if (failed || returned.has("linked")) window.history.replaceState(null, "", window.location.pathname);
    if (failed) setNotice({ failed: true, text: linkFailureMessage(returned.get("link_error"), label) });
    async function refresh() {
      try {
        const result = await getBrowserSupabaseClient()?.auth.getUserIdentities();
        if (!active) return;
        if (!result?.data || result.error) throw new Error("Identity lookup failed");
        const current = result.data.identities;
        onChange(current);
        if (failed || !returned.has("linked")) return;
        if (row && current.some(identity => identity.provider === row.provider)) {
          setNotice({ text: `${label} 로그인을 연결했어요. 이제 ${label}로 들어와도 같은 계정이에요.` });
          return;
        }
      } catch {
        if (!active) return;
        console.error("Could not refresh linked sign-in methods");
        if (failed || !returned.has("linked")) return;
      }
      setNotice({ failed: true, text: "연결 결과를 확인하지 못했어요. 새로고침해 주세요." });
    }
    void refresh();
    return () => { active = false; };
    // 화면을 열 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function link(row: (typeof LINK_PROVIDERS)[number]) {
    const client = getBrowserSupabaseClient();
    if (!client || changing.current) return;
    setBusy(true);
    setNotice(null);
    const transaction = createAuthTransaction();
    try {
      storeAuthTransaction(window.localStorage, { ...transaction, method: row.method, link: true });
      // 성공하면 수파베이스가 그 로그인 화면으로 보내고, 끝나면 /auth/callback 을 거쳐 여기로 돌아온다
      const { error } = await client.auth.linkIdentity({
        provider: row.provider as Provider,
        options: { redirectTo: buildAuthCallbackUrl(window.location.origin, "/account?linked=" + row.method, transaction.state) }
      });
      if (error) throw error;
    } catch (error) {
      try { window.localStorage.removeItem(transactionKey(transaction.state)); }
      catch (reason) { console.warn("Could not remove pending link", reason); }
      console.error("account link failed");
      setBusy(false);
      setNotice({ failed: true, text: linkFailureMessage(errorCode(error), PROVIDER_LABEL[row.provider]) });
    }
  }

  async function unlink(row: (typeof LINK_PROVIDERS)[number]) {
    const label = PROVIDER_LABEL[row.provider];
    const client = getBrowserSupabaseClient();
    if (!client || changing.current || !window.confirm(`${label} 연결을 끊을까요?\n끊으면 ${label}로는 이 계정에 들어올 수 없어요.`)) return;
    setBusy(true);
    setNotice(null);
    try {
      // 화면에 남은 목록이 아니라 지금 서버 목록으로 판단한다
      const fresh = await client.auth.getUserIdentities();
      if (fresh.error || !fresh.data) throw fresh.error ?? new Error("Identity lookup failed");
      const current = fresh.data.identities;
      onChange(current);
      const target = current.find(identity => identity.provider === row.provider);
      if (!target) return setNotice({ text: `${label} 연결은 이미 끊겨 있어요.` });
      if (!canUnlinkProvider(current, row.provider)) return setNotice({ failed: true, text: unlinkBlockedReason(current, row.provider) + "." });
      const { error } = await client.auth.unlinkIdentity(target);
      if (error) throw error;
      onChange(current.filter(identity => identity !== target));
      setNotice({ text: `${label} 연결을 끊었어요.` });
    } catch (error) {
      console.error("account unlink failed");
      setNotice({ failed: true, text: linkFailureMessage(errorCode(error), label, true) });
    } finally {
      setBusy(false);
    }
  }

  const linked = (provider: string) => identities.some(identity => identity.provider === provider);
  // 스위치가 꺼진 방법은 새로 연결할 수 없지만, 이미 연결돼 있으면 보여 준다
  const rows = LINK_PROVIDERS.filter(row => linked(row.provider) || canSignInWith(row.provider, LOGIN_SWITCHES));
  return <section aria-labelledby="account-link">
    <h2 id="account-link">다른 로그인 방법 연결</h2>
    <p>연결해 두면 어느 방법으로 로그인해도 같은 평가표가 보여요.</p>
    {notice && <p role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
    <ul className={styles.accountLinks}>
      {rows.map(row => {
        const label = PROVIDER_LABEL[row.provider];
        return <li key={row.method}>
          <span><strong>{label}</strong>{linked(row.provider) && <small> 연결됨</small>}</span>
          {!linked(row.provider)
            ? <button type="button" aria-label={`${label} 연결하기`} disabled={busy} onClick={() => void link(row)}>연결하기</button>
            : canUnlinkProvider(identities, row.provider)
              ? <button type="button" aria-label={`${label} 연결 끊기`} disabled={busy} onClick={() => void unlink(row)}>연결 끊기</button>
              : <small>{unlinkBlockedReason(identities, row.provider)}</small>}
        </li>;
      })}
    </ul>
  </section>;
}

function MemberAccount({ user, ledgerEnabled }: { user: User; ledgerEnabled: boolean }) {
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A lookup or unlink result belongs to the auth event that started it.
  const [snapshot, setSnapshot] = useState<{ user: User; identities: UserIdentity[] } | null>(null);
  const identities = snapshot?.user === user ? snapshot.identities : user.identities ?? [];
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
        <div><dt>로그인 방법</dt><dd>{signInMethod({ app_metadata: user.app_metadata, identities })}</dd></div>
      </dl>
      <SignOutButton />
    </section>
    <LoginMethods identities={identities} onChange={next => setSnapshot({ user, identities: next })} />
    {ledgerEnabled && <section aria-labelledby="account-sites">
      <div className={styles.accountHead}>
        <h2 id="account-sites">내 사업장</h2>
        {withSites.length ? <a href="/tools/risk-ledger">위험성평가 원장 열기 →</a> : null}
      </div>
      {error ? <div role="alert">사업장을 불러오지 못했어요. <button onClick={() => setAttempt(attempt + 1)}>다시 시도</button></div>
        : !orgs ? <p>불러오고 있어요.</p>
        : withSites.length ? withSites.map(org =>
          <div key={org.id} className={styles.accountOrg}><strong>{org.name}</strong>
            <ul aria-label={org.name}>{org.sites.map(site => <li key={site.id}>{site.name}</li>)}</ul>
          </div>)
        : <a href="/tools/risk-ledger">사업장 만들기</a>}
    </section>}
    <p className={styles.accountSupport}>
      회사·사업장 이름 변경과 회원 탈퇴는 이메일로 문의해 주세요. <a href={"mailto:" + SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a>
    </p>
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

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type Provider, type Session, type SupabaseClient } from "@supabase/supabase-js";
import {
  AUTH_TRANSACTION_STORAGE_KEY,
  buildAuthCallbackUrl,
  createAuthTransaction,
  resolveSafeNextPath
} from "@/lib/auth-callback";
import { clearStoredSafeClawUserContent } from "@/lib/current-workpack";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";
import { clearCarry } from "@/lib/risk-v0/first-time/carry";

let browserClient: SupabaseClient | null = null;

function getBrowserSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  if (!browserClient) {
    browserClient = createSafeClawBrowserSupabaseClient(url, anonKey);
  }
  return browserClient;
}

export function AdminLoginPanel() {
  const client = getBrowserSupabaseClient();
  const [email, setEmail] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [message, setMessage] = useState("로그인하면 만든 평가표가 계정에 저장됩니다.");
  const [isSending, setIsSending] = useState(false);
  const [isSocialStarting, setIsSocialStarting] = useState(false);
  const [nextPath, setNextPath] = useState(LAUNCH_HOME);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNextPath(resolveSafeNextPath(params.get("next")));

    if (!client) return;

    client.auth.getSession()
      .then(({ data }) => setSession(data.session))
      .catch((error: unknown) => {
        console.warn("admin session load failed", error);
        setMessage("현재 세션을 확인하지 못했습니다. 다시 로그인해 주세요.");
      });

    const { data: listener } = client.auth.onAuthStateChange((event, nextSession) => {
      if (event === "SIGNED_OUT") {
        clearStoredSafeClawUserContent(window.localStorage);
      }
      setSession(nextSession);
    });

    return () => listener.subscription.unsubscribe();
  }, [client]);

  async function sendLoginLink() {
    if (!client || !email.trim()) return;
    setIsSending(true);
    setMessage("");
    try {
      const transaction = createAuthTransaction();
      window.localStorage.setItem(AUTH_TRANSACTION_STORAGE_KEY, JSON.stringify(transaction));
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state),
          // 초대·승인제(결정 20): 이메일 링크로 새 계정을 만들지 않는다.
          shouldCreateUser: false
        }
      });
      if (error) throw error;
      setMessage("등록된 이메일이면 로그인 링크를 보냈습니다. 메일함에서 확인해 주세요. 계정이 없으면 운영자에게 초대를 요청해 주세요.");
    } catch (error) {
      window.localStorage.removeItem(AUTH_TRANSACTION_STORAGE_KEY);
      console.error("admin otp send failed", error);
      setMessage("로그인 링크 발송에 실패했습니다. Supabase Auth 설정과 Redirect URL을 확인해 주세요.");
    } finally {
      setIsSending(false);
    }
  }

  async function signInWithProvider(provider: Provider) {
    if (!client) return;
    setIsSocialStarting(true);
    setMessage("");
    try {
      const transaction = createAuthTransaction();
      window.localStorage.setItem(AUTH_TRANSACTION_STORAGE_KEY, JSON.stringify(transaction));
      const { error } = await client.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state)
        }
      });
      if (error) throw error;
    } catch (error) {
      window.localStorage.removeItem(AUTH_TRANSACTION_STORAGE_KEY);
      console.error("admin social login failed", error);
      setIsSocialStarting(false);
      setMessage("소셜 로그인 시작에 실패했습니다. Supabase Auth Provider 설정을 확인해 주세요.");
    }
  }

  async function signOut() {
    if (!client) return;
    try { clearCarry(sessionStorage); } catch (error) { console.warn("Could not clear first-time carry on logout", error); }
    let signOutError: unknown = null;
    try {
      const { error } = await client.auth.signOut();
      if (error) throw error;
      setSession(null);
    } catch (error) {
      signOutError = error;
      console.error("admin sign out failed", error);
    }

    const cleanup = clearStoredSafeClawUserContent(window.localStorage);
    if (cleanup.failedKeys.length > 0) {
      setMessage("로그아웃 중 일부 브라우저 임시 데이터를 지우지 못했습니다. 이 브라우저의 사이트 데이터를 삭제해 주세요.");
      return;
    }
    setMessage(signOutError
      ? "브라우저 임시 데이터는 지웠지만 서버 로그아웃을 확인하지 못했습니다. 다시 시도해 주세요."
      : "로그아웃하고 이 브라우저의 작업자·문서 임시 데이터를 지웠습니다.");
  }

  if (!client) {
    return (
      <section className="safeclaw-login-panel" aria-label="로그인 설정 상태">
        <h1>지금은 로그인을 쓸 수 없습니다.</h1>
        <p>잠시 뒤 다시 시도해 주세요. 로그인하지 않아도 위험성평가표는 먼저 써 볼 수 있습니다.</p>
        <div className="safeclaw-login-actions">
          <Link href={LAUNCH_HOME} className="primary">비회원으로 위험성평가표 열기</Link>
        </div>
      </section>
    );
  }

  return (
    <section className="safeclaw-login-panel" aria-label="로그인">
      <h1>로그인하고 평가표를 저장하세요.</h1>
      <p>
        카카오·구글·이메일 중 편한 것으로 들어오세요. 로그인하지 않아도 먼저 써 볼 수 있습니다.{" "}
        <Link href="/privacy">개인정보 처리방침</Link>
      </p>

      {session ? (
        <div className="safeclaw-login-session">
          <dl>
            <div>
              <dt>지금 계정</dt>
              <dd>{session.user.email || "이메일 확인 필요"}</dd>
            </div>
          </dl>
          <p>{message}</p>
          <div className="safeclaw-login-actions">
            <Link href={LAUNCH_HOME} className="primary">위험성평가표 열기</Link>
            <button type="button" onClick={signOut}>로그아웃</button>
          </div>
        </div>
      ) : (
        <div className="safeclaw-login-form">
          <div className="safeclaw-login-social">
            <button
              type="button"
              className="kakao"
              onClick={() => void signInWithProvider("kakao")}
              disabled={isSocialStarting}
            >
              {isSocialStarting ? "연결 중" : "카카오로 계속하기"}
            </button>
            <button
              type="button"
              className="google"
              onClick={() => void signInWithProvider("google")}
              disabled={isSocialStarting}
            >
              {isSocialStarting ? "연결 중" : "구글로 계속하기"}
            </button>
          </div>
          <div className="safeclaw-login-divider" role="presentation"><span>또는 이메일로</span></div>
          <label htmlFor="admin-email">이메일</label>
          <input
            id="admin-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            autoComplete="email"
          />
          <button type="button" onClick={sendLoginLink} disabled={isSending || !email.trim()}>
            {isSending ? "로그인 링크 보내는 중" : "이메일로 로그인 링크 받기"}
          </button>
          <p>{message}</p>
          <div className="safeclaw-login-actions">
            <Link href={LAUNCH_HOME}>비회원으로 먼저 사용</Link>
          </div>
        </div>
      )}
    </section>
  );
}

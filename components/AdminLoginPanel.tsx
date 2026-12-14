"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type Provider, type Session } from "@supabase/supabase-js";
import {
  storeAuthTransaction,
  transactionKey,
  buildAuthCallbackUrl,
  createAuthTransaction,
  resolveSafeNextPath
} from "@/lib/auth-callback";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { getBrowserSupabaseClient, signOutAccount } from "@/lib/public-home-account";

function discardLogin(state: string) {
  try { window.localStorage.removeItem(transactionKey(state)); }
  catch (error) { console.warn("Could not remove pending sign-in", error); }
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

    const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession?.user.is_anonymous ? null : nextSession);
    });

    return () => listener.subscription.unsubscribe();
  }, [client]);

  async function sendLoginLink() {
    if (!client || !email.trim()) return;
    setIsSending(true);
    setMessage("");
    const transaction = createAuthTransaction();
    try {
      storeAuthTransaction(window.localStorage, transaction);
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state),
          shouldCreateUser: true
        }
      });
      if (error) throw error;
      setMessage("이메일로 로그인 링크를 보냈습니다. 이 브라우저에서 링크를 열어 주세요.");
    } catch (error) {
      discardLogin(transaction.state);
      console.error("admin otp send failed", error);
      setMessage("로그인 링크를 보내지 못했습니다. 이메일 주소를 확인하고 다시 시도해 주세요.");
    } finally {
      setIsSending(false);
    }
  }

  async function signInWithProvider(provider: Provider) {
    if (!client) return;
    setIsSocialStarting(true);
    setMessage("");
    const transaction = createAuthTransaction();
    try {
      storeAuthTransaction(window.localStorage, transaction);
      const { error } = await client.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state)
        }
      });
      if (error) throw error;
    } catch (error) {
      discardLogin(transaction.state);
      console.error("admin social login failed", error);
      setIsSocialStarting(false);
      setMessage("로그인을 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    }
  }

  async function signOut() {
    try {
      await signOutAccount();
    } catch (error) {
      console.error("Account sign out failed", error);
      setMessage("서버 로그아웃을 확인하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  if (!client) {
    return (
      <section className="safeclaw-login-panel" aria-label="로그인 설정 상태">
        <h1>로그인 연결이 필요합니다</h1>
        <p>잠시 뒤 다시 시도해 주세요. 로그인하지 않아도 위험성평가표는 먼저 써 볼 수 있습니다.</p>
        <div className="safeclaw-login-actions">
          <Link href={LAUNCH_HOME} className="primary">비회원으로 위험성평가표 열기</Link>
        </div>
      </section>
    );
  }

  return (
    <section className="safeclaw-login-panel" aria-label="로그인">
      <h1>로그인하고 평가표를 저장하세요</h1>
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
            <a href={nextPath} className="primary">이어서 열기</a>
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

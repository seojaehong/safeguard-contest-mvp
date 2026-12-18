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
import { SignOutButton } from "./PublicHomeAccountLink";
import { getBrowserSupabaseClient, syncOperatorSession } from "@/lib/public-home-account";

function discardLogin(state: string) {
  try { window.localStorage.removeItem(transactionKey(state)); }
  catch (error) { console.warn("Could not remove pending sign-in", error); }
}

/** 메일로 받은 숫자만 남긴다(붙여 넣은 공백·하이픈 제거). 6자리. */
export const EMAIL_CODE_LENGTH = 6;
export function normalizeEmailCode(raw: string): string {
  return raw.replace(/\D/gu, "").slice(0, EMAIL_CODE_LENGTH);
}

export function AdminLoginPanel() {
  const client = getBrowserSupabaseClient();
  const [email, setEmail] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [message, setMessage] = useState("로그인하면 만든 평가표가 계정에 저장됩니다.");
  const [isSending, setIsSending] = useState(false);
  const [isSocialStarting, setIsSocialStarting] = useState(false);
  const [nextPath, setNextPath] = useState(LAUNCH_HOME);
  // 코드를 보낸 이메일과 그때 만든 로그인 기록(메일 속 예비 링크용). null 이면 이메일 입력 단계.
  const [codeSentTo, setCodeSentTo] = useState<{ email: string; state: string } | null>(null);
  const [code, setCode] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNextPath(resolveSafeNextPath(params.get("next")));
    if (params.get("auth_error")) setMessage("로그인 시간이 지났거나 중간에 끊겼어요. 다시 로그인해 주세요.");

    if (!client) return;

    const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession?.user.is_anonymous ? null : nextSession);
    });

    return () => listener.subscription.unsubscribe();
  }, [client]);

  async function sendLoginCode() {
    const target = email.trim();
    if (!client || !target) return;
    setIsSending(true);
    setMessage("");
    const transaction = createAuthTransaction();
    try {
      storeAuthTransaction(window.localStorage, transaction);
      // 메일에는 6자리 코드와 예비 링크가 함께 간다. 링크로 들어와도 /auth/callback 이 처리한다.
      const { error } = await client.auth.signInWithOtp({
        email: target,
        options: {
          emailRedirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state),
          shouldCreateUser: true
        }
      });
      if (error) throw error;
      if (codeSentTo) discardLogin(codeSentTo.state);
      setCodeSentTo({ email: target, state: transaction.state });
      setCode("");
      setMessage(`${target} 로 6자리 숫자를 보냈습니다. 메일을 확인하고 이 탭으로 돌아와 숫자를 입력해 주세요.`);
    } catch (error) {
      discardLogin(transaction.state);
      console.error("admin otp send failed", error);
      setMessage("코드를 보내지 못했습니다. 이메일 주소를 확인하고 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setIsSending(false);
    }
  }

  async function verifyLoginCode() {
    if (!client || !codeSentTo || code.length !== EMAIL_CODE_LENGTH) return;
    setIsVerifying(true);
    setMessage("");
    try {
      const { data, error } = await client.auth.verifyOtp({ email: codeSentTo.email, token: code, type: "email" });
      if (error) throw error;
      if (!data.session) throw new Error("Missing session");
      discardLogin(codeSentTo.state);
      // 운영자 쿠키는 운영 화면 전용이다. 맞추지 못해도 회원 로그인은 끝난 것으로 보고 이동한다.
      try {
        await syncOperatorSession(data.session.access_token);
      } catch (syncError) {
        console.warn("operator session sync failed after sign-in", syncError);
      }
      window.location.replace(nextPath);
    } catch (error) {
      console.error("admin otp verify failed", error);
      setMessage("숫자가 맞지 않거나 시간이 지났습니다. 메일의 숫자를 다시 확인하거나 코드를 다시 받아 주세요.");
      setIsVerifying(false);
    }
  }

  function changeEmail() {
    if (codeSentTo) discardLogin(codeSentTo.state);
    setCodeSentTo(null);
    setCode("");
    setMessage("");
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
            <SignOutButton />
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
          {codeSentTo ? (
            <form
              className="safeclaw-login-code"
              onSubmit={(event) => { event.preventDefault(); void verifyLoginCode(); }}
            >
              <label htmlFor="admin-email-code">메일로 받은 6자리 숫자</label>
              <input
                id="admin-email-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={EMAIL_CODE_LENGTH}
                value={code}
                onChange={(event) => setCode(normalizeEmailCode(event.target.value))}
                placeholder="000000"
                autoFocus
              />
              <button type="submit" disabled={isVerifying || code.length !== EMAIL_CODE_LENGTH}>
                {isVerifying ? "확인 중" : "확인하고 로그인"}
              </button>
              <p aria-live="polite">{message}</p>
              <div className="safeclaw-login-actions">
                <button type="button" className="link" onClick={() => void sendLoginCode()} disabled={isSending}>
                  {isSending ? "보내는 중" : "코드 다시 받기"}
                </button>
                <button type="button" className="link" onClick={changeEmail}>이메일 바꾸기</button>
              </div>
            </form>
          ) : (
            <form
              className="safeclaw-login-code"
              onSubmit={(event) => { event.preventDefault(); void sendLoginCode(); }}
            >
              <label htmlFor="admin-email">이메일</label>
              <input
                id="admin-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
                autoComplete="email"
              />
              <button type="submit" disabled={isSending || !email.trim()}>
                {isSending ? "코드 보내는 중" : "이메일로 6자리 코드 받기"}
              </button>
              <p aria-live="polite">{message}</p>
            </form>
          )}
          <div className="safeclaw-login-actions">
            <Link href={LAUNCH_HOME}>비회원으로 먼저 사용</Link>
          </div>
        </div>
      )}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Provider, Session } from "@supabase/supabase-js";
import {
  type LoginMethod,
  readLastMethod,
  rememberLoginMethod,
  storeAuthTransaction,
  transactionKey,
  buildAuthCallbackUrl,
  createAuthTransaction,
  resolveSafeNextPath
} from "@/lib/auth-callback";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { SignOutButton } from "./PublicHomeAccountLink";
import { getBrowserSupabaseClient, syncOperatorSession } from "@/lib/public-home-account";

type SocialProvider = "kakao" | "naver" | "google" | "claude";
// Supabase 사용자 정의 OAuth2 제공자 이름(대시보드에서 만든 것과 같아야 한다)
const NAVER_PROVIDER = "custom:naver" as Provider;
// 네이버 검수가 끝나기 전에는 버튼을 숨긴다. 검수 캡처·시험은 /login?naver=review 로 들어온 사람에게만 보인다
const NAVER_LOGIN_ENABLED = process.env.NEXT_PUBLIC_NAVER_LOGIN_ENABLED === "true";
// Sign in with Claude(OIDC, 발급자 https://identity.anthropic.com/users) — Supabase 사용자 정의 OIDC 제공자 이름
const CLAUDE_PROVIDER = "custom:claude" as Provider;
// 운영 스위치를 켜기 전에는 /login?claude=review 로 들어온 사람에게만 보인다
const CLAUDE_LOGIN_ENABLED = process.env.NEXT_PUBLIC_CLAUDE_LOGIN_ENABLED === "true";

// Anthropic 「Sign in with Claude」 버튼 안내서의 로고 그대로(색·비율 변경 금지)
function ClaudeLogo() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="#D97757" d="M11.376 24L10.776 23.544L10.44 22.8L10.776 21.312L11.16 19.392L11.472 17.856L11.76 15.96L11.928 15.336L11.904 15.288L11.784 15.312L10.344 17.28L8.16 20.232L6.432 22.056L6.024 22.224L5.304 21.864L5.376 21.192L5.784 20.616L8.16 17.568L9.6 15.672L10.536 14.592L10.512 14.448H10.464L4.128 18.576L3 18.72L2.496 18.264L2.568 17.52L2.808 17.28L4.704 15.96L9.432 13.32L9.504 13.08L9.432 12.96H9.192L8.4 12.912L5.712 12.84L3.384 12.744L1.104 12.624L0.528 12.504L0 11.784L0.048 11.424L0.528 11.112L1.224 11.16L2.736 11.28L5.016 11.424L6.672 11.52L9.12 11.784H9.504L9.552 11.616L9.432 11.52L9.336 11.424L6.96 9.84L4.416 8.16L3.072 7.176L2.352 6.672L1.992 6.216L1.848 5.208L2.496 4.488L3.384 4.56L3.6 4.608L4.488 5.304L6.384 6.768L8.88 8.616L9.24 8.904L9.408 8.808V8.736L9.24 8.472L7.896 6.024L6.456 3.528L5.808 2.496L5.64 1.872C5.576 1.656 5.544 1.416 5.544 1.152L6.288 0.144001L6.696 0L7.704 0.144001L8.112 0.504001L8.736 1.92L9.72 4.152L11.28 7.176L11.736 8.088L11.976 8.904L12.072 9.168H12.24V9.024L12.36 7.296L12.6 5.208L12.84 2.52L12.912 1.752L13.296 0.840001L14.04 0.360001L14.616 0.624001L15.096 1.32L15.024 1.752L14.76 3.6L14.184 6.504L13.824 8.472H14.04L14.28 8.208L15.264 6.912L16.92 4.848L17.64 4.032L18.504 3.12L19.056 2.688H20.088L20.832 3.816L20.496 4.992L19.44 6.336L18.552 7.464L17.28 9.168L16.512 10.536L16.584 10.632H16.752L19.608 10.008L21.168 9.744L22.992 9.432L23.832 9.816L23.928 10.2L23.592 11.016L21.624 11.496L19.32 11.952L15.888 12.768L15.84 12.792L15.888 12.864L17.424 13.008L18.096 13.056H19.728L22.752 13.272L23.544 13.8L24 14.424L23.928 14.928L22.704 15.528L21.072 15.144L17.232 14.232L15.936 13.92H15.744V14.016L16.848 15.096L18.84 16.896L21.36 19.224L21.48 19.8L21.168 20.28L20.832 20.232L18.624 18.552L17.76 17.808L15.84 16.2H15.72V16.368L16.152 17.016L18.504 20.544L18.624 21.624L18.456 21.96L17.832 22.176L17.184 22.056L15.792 20.136L14.376 17.952L13.224 16.008L13.104 16.104L12.408 23.352L12.096 23.712L11.376 24Z" />
    </svg>
  );
}

// Google Sign-In web asset (20px), with the shared blur defined once.
function GoogleLogo() {
  return (
    <svg width="20" height="20" viewBox="10 10 20 20" aria-hidden="true">
      <defs>
        <clipPath id="google-g">
          <path d="M29.3987 18.1814H19.9849V22.0445H25.3598C25.1286 23.294 24.4294 24.3596 23.3676 25.0712C22.4746 25.6716 21.3266 26.0211 19.9849 26.0211C17.3864 26.0211 15.1823 24.2666 14.3947 21.9004C14.1952 21.2989 14.0853 20.6599 14.0853 19.9983C14.0853 19.3367 14.1952 18.6966 14.3947 18.0962C15.1823 15.7311 17.3864 13.9755 19.9849 13.9755C21.4524 13.9755 22.767 14.4816 23.8039 15.4713L26.6653 12.6057C24.936 10.9908 22.6786 10 19.9849 10C16.0832 10 12.705 12.2414 11.0618 15.5076C10.383 16.8592 10 18.3834 10 19.9994C10 21.6155 10.383 23.1396 11.0618 24.4913C12.705 27.7597 16.0832 30 19.9849 30C22.6797 30 24.9485 29.1137 26.6018 27.5861C28.4887 25.8452 29.5732 23.2702 29.5732 20.2275C29.5732 19.5182 29.5131 18.835 29.3987 18.1825V18.1814Z"/>
        </clipPath>
        <filter id="google-blur" colorInterpolationFilters="sRGB" x="-50%" y="-75%" width="200%" height="250%">
          <feGaussianBlur stdDeviation="1" />
        </filter>
      </defs>
      <g clipPath="url(#google-g)">
        <foreignObject x="10" y="10" width="20" height="20">
          <div style={{ width: "100%", height: "100%", background: "conic-gradient(from 45deg at 48.41% 48.96%,#FF4641 0deg,#FF4641 4.14555deg,#3186FF 39.154deg,#3186FF 72.0044deg,#00A5B7 96.7463deg,#0EBC5F 120.897deg,#0EBC5F 154.722deg,#6CC400 179.136deg,#FFCC00 203.588deg,#FFD314 226.915deg,#FFCC00 251.688deg,#FF6A2B 273.129deg,#FD4641 289.305deg,#FF4641 359.593deg,#FF4641 360deg)" }} />
        </foreignObject>
        <ellipse filter="url(#google-blur)" cx="20.0496" cy="20.2413" rx="5.39634" ry="2.83537" transform="rotate(24.4473 20.0496 20.2413)" fill="#3186FF"/>
        <ellipse filter="url(#google-blur)" cx="33.3538" cy="18.2155" rx="7.43918" ry="3.09357" fill="#3186FF"/>
        <ellipse filter="url(#google-blur)" cx="25.2744" cy="16.2195" rx="7.40854" ry="2.37805" fill="#FF4641"/>
        <ellipse filter="url(#google-blur)" cx="29.5427" cy="12.9268" rx="7.40854" ry="2.37805" fill="#FF5B8B"/>
        <ellipse filter="url(#google-blur)" cx="24.4817" cy="19.878" rx="8.5061" ry="3.10976" fill="#3186FF"/>
        <ellipse filter="url(#google-blur)" cx="25.1842" cy="14.0197" rx="4.53882" ry="2.37805" transform="rotate(-28.6599 25.1842 14.0197)" fill="#FF4641"/>
      </g>
    </svg>
  );
}

function discardLogin(state: string) {
  try { window.localStorage.removeItem(transactionKey(state)); }
  catch (error) { console.warn("Could not remove pending sign-in", error); }
}

/** 메일로 받은 숫자만 남긴다(붙여 넣은 공백·하이픈 제거). 6자리. */
export const EMAIL_CODE_LENGTH = 6;
export function normalizeEmailCode(raw: string): string {
  return raw.replace(/\D/gu, "").slice(0, EMAIL_CODE_LENGTH);
}

// 네이버 회원은 확인된 이메일이 없어 이름으로 계정을 알린다
function accountName(session: Session): string {
  const name: unknown = session.user.user_metadata?.name;
  return typeof name === "string" ? name.trim() : "";
}

export function AdminLoginPanel() {
  const client = getBrowserSupabaseClient();
  const [email, setEmail] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [message, setMessage] = useState("");
  const [lastMethod, setLastMethod] = useState<LoginMethod | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [startingProvider, setStartingProvider] = useState<SocialProvider | null>(null);
  const [showNaver, setShowNaver] = useState(NAVER_LOGIN_ENABLED);
  const [showClaude, setShowClaude] = useState(CLAUDE_LOGIN_ENABLED);
  const [nextPath, setNextPath] = useState(LAUNCH_HOME);
  // 코드를 보낸 이메일과 그때 만든 로그인 기록(메일 속 예비 링크용). null 이면 이메일 입력 단계.
  const [codeSentTo, setCodeSentTo] = useState<{ email: string; state: string } | null>(null);
  const [code, setCode] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);

  useEffect(() => {
    setLastMethod(readLastMethod());
    const params = new URLSearchParams(window.location.search);
    setNextPath(resolveSafeNextPath(params.get("next")));
    if (params.get("naver") === "review") setShowNaver(true);
    if (params.get("claude") === "review") setShowClaude(true);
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
      storeAuthTransaction(window.localStorage, { ...transaction, method: "email" });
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
      setMessage(`${target} 주소로 인증번호를 보냈어요. 메일을 확인하고 이 탭으로 돌아와 6자리 숫자를 입력해 주세요.`);
    } catch (error) {
      discardLogin(transaction.state);
      console.error("admin otp send failed", error);
      setMessage("인증번호를 보내지 못했어요. 이메일 주소를 확인하고 다시 시도해 주세요.");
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
      rememberLoginMethod("email");
      // 운영자 쿠키는 운영 화면 전용이다. 맞추지 못해도 회원 로그인은 끝난 것으로 보고 이동한다.
      try {
        await syncOperatorSession(data.session.access_token);
      } catch (syncError) {
        console.warn("operator session sync failed after sign-in", syncError);
      }
      window.location.replace(nextPath);
    } catch (error) {
      console.error("admin otp verify failed", error);
      setMessage("인증번호가 맞지 않거나 시간이 지났어요. 번호를 확인하거나 다시 받아 주세요.");
      setIsVerifying(false);
    }
  }

  function changeEmail() {
    if (codeSentTo) discardLogin(codeSentTo.state);
    setCodeSentTo(null);
    setCode("");
    setMessage("");
  }

  async function signInWithProvider(provider: SocialProvider) {
    if (!client) return;
    setStartingProvider(provider);
    setMessage("");
    const transaction = createAuthTransaction();
    try {
      storeAuthTransaction(window.localStorage, { ...transaction, method: provider });
      const { error } = await client.auth.signInWithOAuth({
        provider: provider === "naver" ? NAVER_PROVIDER : provider === "claude" ? CLAUDE_PROVIDER : provider,
        options: {
          redirectTo: buildAuthCallbackUrl(window.location.origin, nextPath, transaction.state)
        }
      });
      if (error) throw error;
    } catch (error) {
      discardLogin(transaction.state);
      console.error("admin social login failed", error);
      setStartingProvider(null);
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
      <div className="safeclaw-login-heading">
        <h1>{session || lastMethod ? "다시 오셨네요" : "SafeClaw 시작하기"}</h1>
        <p>{session ? "이 계정으로 평가표를 이어서 열 수 있어요." : "로그인하면 만든 평가표가 계정에 저장돼요."}</p>
      </div>

      {session ? (
        <div className="safeclaw-login-session">
          <dl>
            <div>
              <dt>지금 계정</dt>
              <dd>{session.user.email || accountName(session) || "내 계정"}</dd>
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
              data-recent={lastMethod === "kakao" || undefined}
              onClick={() => void signInWithProvider("kakao")}
              disabled={startingProvider !== null}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#000" d="M12 1.5C5.373 1.5 0 5.735 0 10.96c0 3.377 2.246 6.34 5.625 8.012l-1.43 5.235c-.072.264.23.473.46.32l6.27-4.164c.354.025.712.038 1.075.038 6.627 0 12-4.235 12-9.46S18.627 1.5 12 1.5Z" transform="translate(0 -1)" />
              </svg>
              {startingProvider === "kakao" ? "연결 중" : "카카오로 계속하기"}
              {lastMethod === "kakao" && <span className="safeclaw-login-badge">최근 사용</span>}
            </button>
            {showNaver && (
              <button
                type="button"
                className="naver"
                data-recent={lastMethod === "naver" || undefined}
                onClick={() => void signInWithProvider("naver")}
                disabled={startingProvider !== null}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#fff" d="M16.27 12.84 7.46 0H0v24h7.73V11.16L16.54 24H24V0h-7.73z" />
                </svg>
                {startingProvider === "naver" ? "연결 중" : "네이버로 계속하기"}
                {lastMethod === "naver" && <span className="safeclaw-login-badge">최근 사용</span>}
              </button>
            )}
            <button
              type="button"
              className="google"
              data-recent={lastMethod === "google" || undefined}
              onClick={() => void signInWithProvider("google")}
              disabled={startingProvider !== null}
            >
              <GoogleLogo />
              {startingProvider === "google" ? "연결 중" : "구글로 계속하기"}
              {lastMethod === "google" && <span className="safeclaw-login-badge">최근 사용</span>}
            </button>
            {showClaude && (
              <button
                type="button"
                className="claude"
                data-recent={lastMethod === "claude" || undefined}
                onClick={() => void signInWithProvider("claude")}
                disabled={startingProvider !== null}
                aria-busy={startingProvider === "claude" || undefined}
              >
                <ClaudeLogo />
                Continue with Claude
                {lastMethod === "claude" && <span className="safeclaw-login-badge">최근 사용</span>}
              </button>
            )}
          </div>
          <div className="safeclaw-login-divider" role="presentation"><span>또는</span></div>
          {codeSentTo ? (
            <form
              className="safeclaw-login-code"
              onSubmit={(event) => { event.preventDefault(); void verifyLoginCode(); }}
            >
              <label htmlFor="admin-email-code">메일로 받은 6자리 인증번호</label>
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
                  {isSending ? "보내는 중" : "인증번호 다시 받기"}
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
              <button type="submit" data-recent={lastMethod === "email" || undefined} disabled={isSending || !email.trim()}>
                {isSending ? "보내는 중" : "인증번호 받기"}
                {lastMethod === "email" && <span className="safeclaw-login-badge">최근 사용</span>}
              </button>
              <p aria-live="polite">{message}</p>
            </form>
          )}
          <div className="safeclaw-login-actions">
            <Link href={LAUNCH_HOME}>비회원으로 먼저 사용</Link>
          </div>
          <p className="safeclaw-login-terms">
            가입하면 <Link href="/terms">이용약관</Link>이 적용되고,{" "}
            <span>개인정보는 <Link href="/privacy">개인정보 처리방침</Link>에 따라 처리됩니다.</span>
          </p>
        </div>
      )}
    </section>
  );
}

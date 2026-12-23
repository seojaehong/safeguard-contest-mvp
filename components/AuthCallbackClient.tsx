"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LAUNCH_HOME } from "@/lib/launch-home";

import {
  consumeAuthTransaction,
  hasAuthErrorParams,
  linkErrorPath,
  parseAuthHashSession,
  rememberLoginMethod,
  resolveSafeNextPath
} from "@/lib/auth-callback";
import { getBrowserSupabaseClient, syncOperatorSession } from "@/lib/public-home-account";

export function AuthCallbackClient() {
  const [message, setMessage] = useState("로그인 세션을 확인하는 중입니다.");
  const [nextPath, setNextPath] = useState(LAUNCH_HOME);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const safeNextPath = resolveSafeNextPath(params.get("next"));
    setNextPath(safeNextPath);

    const client = getBrowserSupabaseClient();
    if (!client) {
      console.warn("auth callback received but Supabase browser client is not configured");
      setMessage("로그인에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
      return;
    }
    const supabase = client;

    const transaction = consumeAuthTransaction(window.localStorage, params.get("auth_tx"));
    function reportFailure(message: string) {
      if (transaction?.link) {
        window.location.replace(linkErrorPath(transaction.method, window.location.search, window.location.hash));
        return;
      }
      setMessage(message);
    }

    if (hasAuthErrorParams(window.location.search, window.location.hash)) {
      if (!transaction?.link) window.history.replaceState(null, "", `/auth/callback?next=${encodeURIComponent(safeNextPath)}`);
      reportFailure("로그인 시간이 지났거나 중간에 끊겼어요. 다시 로그인해 주세요.");
      return;
    }

    if (!transaction) {
      window.history.replaceState(null, "", `/auth/callback?next=${encodeURIComponent(safeNextPath)}`);
      setMessage("이 브라우저에서 시작하지 않은 로그인 링크입니다. 로그인 화면에서 새 링크를 받아 주세요.");
      return;
    }

    async function finishAndRedirect(token: string) {
      if (transaction?.method && !transaction.link) rememberLoginMethod(transaction.method);
      window.history.replaceState(null, "", `/auth/callback?next=${encodeURIComponent(safeNextPath)}`);
      // 운영자 쿠키는 운영 화면 전용이다. 맞추지 못해도 회원 로그인은 끝난 것으로 보고 이동한다.
      try {
        await syncOperatorSession(token);
      } catch (error) {
        console.warn("operator session sync failed after sign-in", error);
      }
      window.location.replace(safeNextPath);
    }

    async function persistHashSession(sessionTokens: NonNullable<ReturnType<typeof parseAuthHashSession>>) {
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: sessionTokens.accessToken,
          refresh_token: sessionTokens.refreshToken
        });
        if (error) throw error;
        if (!data.session) throw new Error("Missing session");
        await finishAndRedirect(data.session.access_token);
      } catch {
        console.error("auth callback session persistence failed");
        reportFailure("로그인 세션 저장에 실패했습니다. 새 로그인 링크를 다시 받아 주세요.");
      }
    }

    async function persistOAuthSession(code: string) {
      try {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) throw error;
        if (!data.session) throw new Error("Missing session");
        await finishAndRedirect(data.session.access_token);
      } catch {
        console.error("auth callback oauth exchange failed");
        reportFailure("소셜 로그인을 마치지 못했어요. 다시 로그인해 주세요.");
      }
    }

    const parsed = parseAuthHashSession(window.location.hash);
    if (parsed) {
      void persistHashSession(parsed);
      return;
    }

    const code = params.get("code");
    if (code) {
      void persistOAuthSession(code);
      return;
    }

    reportFailure("로그인 링크가 만료되었거나 세션 정보가 없습니다. 다시 로그인 링크를 받아 주세요.");
  }, []);

  return (
    <section className="safeclaw-login-panel" aria-label="로그인 처리">
      <h1>로그인 확인</h1>
      <p>{message}</p>
      <div className="safeclaw-login-actions">
        <Link href={`/login?next=${encodeURIComponent(nextPath)}`} className="primary">로그인 다시 받기</Link>
        <a href={nextPath}>이동할 화면 열기</a>
      </div>
    </section>
  );
}

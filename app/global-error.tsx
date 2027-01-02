"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
// 이 화면은 공통 틀(layout)을 대신하므로 꾸밈 파일을 스스로 불러와야 한다.
import "./globals.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="ko">
      <body>
        <main className="container grid">
          <section className="card list special-state" data-audit-boundary="global-error">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/Wordmark.svg?v=20270102" alt="safeclaw" width={1394} height={286} style={{ width: 116, height: "auto" }} />
            <h1 className="special-state-title">서비스에 일시적인 문제가 발생했습니다</h1>
            <div className="muted">
              화면을 표시하는 중 오류가 발생했습니다. 아래 버튼으로 다시 시도해 주세요.
            </div>
            {error.digest ? <div className="muted">오류 코드: {error.digest}</div> : null}
            <button className="button" type="button" onClick={() => reset()}>
              다시 시도
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}

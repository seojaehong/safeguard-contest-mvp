import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// 서버 컴포넌트·미들웨어 오류를 Sentry 로 보낸다(요청 본문·헤더는 sentry-options 에서 끔).
export const onRequestError = Sentry.captureRequestError;

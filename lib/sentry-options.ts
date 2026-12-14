// Sentry 공통 설정 — 오류 위치만 보내고 사용자 문서·개인정보는 보내지 않는다(261214 재홍님 결정).
// 세션 리플레이·피드백 위젯·로그는 켜지 않는다. 평가표 본문·사업장 이름이 화면과 요청에 담기기 때문이다.
const isProduction = process.env.NODE_ENV === "production";

export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

export const sentryBaseOptions = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  release: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  tracesSampleRate: isProduction ? 0.1 : 1.0,
  sendDefaultPii: false,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [] as never[],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    stackFrameVariables: false
  }
};

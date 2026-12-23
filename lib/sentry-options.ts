// Sentry 공통 설정 — 오류 위치만 보내고 사용자 문서·개인정보는 보내지 않는다(261214 재홍님 결정).
// 세션 리플레이·피드백 위젯·로그는 켜지 않는다. 평가표 본문·사업장 이름이 화면과 요청에 담기기 때문이다.
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

const isProduction = process.env.NODE_ENV === "production";

export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

// 위 dataCollection 설정이 바뀌어도 요청 본문·입력값이 나가지 않게 한 번 더 지운다.
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  delete event.extra;
  delete event.user;
  return event;
}

// 입력칸 값·네트워크 본문이 담긴 이동 기록(breadcrumb)은 버리거나 비운다.
export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === "ui.input") return null;
  if (breadcrumb.data) {
    for (const key of ["body", "request_body", "response_body", "input", "value"]) {
      delete breadcrumb.data[key];
    }
  }
  return breadcrumb;
}

export const sentryBaseOptions = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  release: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  tracesSampleRate: isProduction ? 0.1 : 1.0,
  // 공공데이터포털(apis.data.go.kr)이 baggage 헤더가 붙은 요청을 400 으로 거절한다(261223 실측). 외부 요청에 추적 헤더를 붙이지 않는다.
  tracePropagationTargets: [] as string[],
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
  },
  beforeSend: scrubSentryEvent,
  beforeBreadcrumb: scrubSentryBreadcrumb
};

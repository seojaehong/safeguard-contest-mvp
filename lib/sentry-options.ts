// Sentry 공통 설정 — 오류 위치만 보내고 사용자 문서·개인정보는 보내지 않는다(261214 재홍님 결정).
// 세션 리플레이·피드백 위젯·로그는 켜지 않는다. 평가표 본문·사업장 이름이 화면과 요청에 담기기 때문이다.
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

const isProduction = process.env.NODE_ENV === "production";

export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

function scrubPath(value: string) {
  return value.replace(/(\/participate\/)[^/?#\s]+/giu, "$1[redacted]")
    .replace(/[?#][^\s]*/gu, "");
}

// 위 dataCollection 설정이 바뀌어도 요청 본문·입력값이 나가지 않게 한 번 더 지운다.
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    if (event.request.url) event.request.url = scrubPath(event.request.url);
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  if (event.transaction) event.transaction = scrubPath(event.transaction);
  if (event.message?.includes("/participate/")) event.message = scrubPath(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value?.includes("/participate/")) exception.value = scrubPath(exception.value);
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.flatMap(b => scrubSentryBreadcrumb(b) ?? []);
  delete event.extra;
  delete event.user;
  return event;
}

// 입력칸 값·네트워크 본문이 담긴 이동 기록(breadcrumb)은 버리거나 비운다.
export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === "ui.input") return null;
  if (breadcrumb.message?.includes("/participate/")) breadcrumb.message = scrubPath(breadcrumb.message);
  if (breadcrumb.data) {
    for (const [key, value] of Object.entries(breadcrumb.data)) {
      if (/receipt|headers/i.test(key)) delete breadcrumb.data[key];
      else if (typeof value === "string" && (["url", "from", "to"].includes(key) || value.includes("/participate/"))) {
        breadcrumb.data[key] = scrubPath(value);
      }
    }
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

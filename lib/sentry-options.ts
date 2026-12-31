// Sentry 공통 설정 — 오류 위치만 보내고 사용자 문서·개인정보는 보내지 않는다(261214 재홍님 결정).
// 세션 리플레이·피드백 위젯·로그는 켜지 않는다. 평가표 본문·사업장 이름이 화면과 요청에 담기기 때문이다.
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

function scrubPath(value: string) {
  // Both current fragment links and old path links can appear in errors.
  return value.replace(/((?:\/|%2f)participate(?:\/|%2f))(?!(?:reports|responses|mine|session)(?=[/?#%\s]|$))[^/?#%\s]+/giu, "$1[redacted]")
    .replace(/((?:\/|%2f)participate(?:#|%23))[^/?&#%\s]+/giu, "$1[redacted]")
    .replace(/((?:x-report-receipt|receipt)\s*(?:[:=]|%3[ad])(?:\s|%20)*)[^\s,;&]+/giu, "$1[redacted]")
    // Errors can include a bare credential without its URL or header name. Its prefix
    // tells it apart from checksums and release names of the same length.
    .replace(/\bp[lrs]_[a-f0-9]{64}\b/giu, "[redacted]");
}

// Browser navigation, fetch details and stack frames may repeat the same URL.
function scrubReportFields(object: object, seen = new WeakSet<object>()) {
  if (seen.has(object)) return;
  seen.add(object);
  const fields = object as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (/receipt|^headers$|(?:^|\.)token$/iu.test(key)) delete fields[key];
    else if (typeof value === "string") {
      const clean = scrubPath(value);
      if (clean !== value) fields[key] = clean;
    } else if (value && typeof value === "object") scrubReportFields(value, seen);
  }
}

// 위 dataCollection 설정이 바뀌어도 요청 본문·입력값이 나가지 않게 한 번 더 지운다.
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  // The Next.js request error hook reports the path only as context, most visibly on Edge.
  const path = event.contexts?.nextjs?.request_path;
  if (typeof path === "string" && !event.request?.url) event.request = { ...event.request, url: path };
  if (event.request) {
    if (event.request.url) event.request.url = event.request.url.split(/[?#]/u)[0];
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.flatMap(b => scrubSentryBreadcrumb(b) ?? []);
  delete event.extra;
  delete event.user;
  scrubReportFields(event);
  return event;
}

// 입력칸 값·네트워크 본문이 담긴 이동 기록(breadcrumb)은 버리거나 비운다.
export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === "ui.input") return null;
  if (breadcrumb.data) {
    for (const key of ["url", "from", "to"]) {
      const value = breadcrumb.data[key];
      if (typeof value === "string") breadcrumb.data[key] = value.split(/[?#]/u)[0];
    }
    for (const key of ["body", "request_body", "response_body", "input", "value"]) {
      delete breadcrumb.data[key];
    }
  }
  scrubReportFields(breadcrumb);
  return breadcrumb;
}

export const sentryBaseOptions = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  release: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  // SDK 11 disables recording only when both sampling options are absent.
  // Propagation is independent of recording, even for a sampled parent.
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

// 추적을 끄면 브라우저 오류에 화면 경로 이름(transaction)이 비므로 현재 경로로 채운 뒤 가린다.
export function scrubBrowserSentryEvent(event: ErrorEvent, pathname = globalThis.location?.pathname): ErrorEvent {
  if (!event.transaction && pathname) event.transaction = pathname;
  return scrubSentryEvent(event);
}

export function initServerSentry(init: typeof import("@sentry/nextjs").init) {
  // Node and Edge fall back to this variable when sampling options are absent.
  // Only hide it during synchronous SDK initialization.
  const env = process.env;
  const rate = env.SENTRY_TRACES_SAMPLE_RATE;
  try {
    if (rate !== undefined) delete env.SENTRY_TRACES_SAMPLE_RATE;
    // The Next.js OpenTelemetry propagator can also inject baggage into HTML.
    init({ ...sentryBaseOptions, enableOpenTelemetrySetup: false });
  } finally {
    if (rate !== undefined) env.SENTRY_TRACES_SAMPLE_RATE = rate;
  }
}

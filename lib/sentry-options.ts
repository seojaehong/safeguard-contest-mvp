// Sentry 공통 설정 — 오류 위치만 보내고 사용자 문서·개인정보는 보내지 않는다(261214 재홍님 결정).
// 세션 리플레이·피드백 위젯·로그는 켜지 않는다. 평가표 본문·사업장 이름이 화면과 요청에 담기기 때문이다.
import type { TracesSamplerSamplingContext, TransactionEvent } from "@sentry/core";
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

const isProduction = process.env.NODE_ENV === "production";

export const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

export function scrubPath(value: string) {
  return value.replace(/((?:\/|%2f)participate(?:\/|%2f))[^/?#%\s]+/giu, "$1[redacted]")
    .replace(/((?:x-report-receipt|receipt)\s*(?:[:=]|%3[ad])(?:\s|%20)*)[^\s,;&]+/giu, "$1[redacted]")
    // A span may carry the bare credential without its URL or header name.
    .replace(/\b[a-f0-9]{64}\b/giu, "[redacted]");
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

export function isParticipationPath(value: unknown) {
  return typeof value === "string" && /(?:\/|%2f)participate(?:\/|%2f|[?#\s]|$)|(?:[?&]|%3f|%26)(?:x-report-)?receipt(?:=|%3d)/iu.test(value);
}

function onParticipationPage() {
  return typeof window !== "undefined" && isParticipationPath(window.location.href);
}

function tracesSampler(context: TracesSamplerSamplingContext) {
  if (onParticipationPage() || isParticipationPath(context.location?.href) ||
      isParticipationPath(context.pathname) || isParticipationPath(context.location?.pathname) ||
      isParticipationPath(context.normalizedRequest?.url) || isParticipationPath(context.name) ||
      Object.values(context.attributes ?? {}).some(isParticipationPath)) return 0;
  return context.parentSampled === undefined ? (isProduction ? 0.1 : 1) : Number(context.parentSampled);
}

function beforeSendTransaction(event: TransactionEvent) {
  // Next may resolve the route only after child spans have finished.
  if (onParticipationPage() || isParticipationPath(event.transaction) || isParticipationPath(event.request?.url) ||
      isParticipationPath(event.sdkProcessingMetadata?.dynamicSamplingContext?.transaction) ||
      Object.values(event.contexts?.trace?.data ?? {}).some(isParticipationPath) ||
      event.spans?.some(span => isParticipationPath(span.description) ||
        Object.values(span.data ?? {}).some(isParticipationPath))) return null;
  return event;
}

// The browser SDK checks the pathname only for same-origin requests. Check the
// source on every fetch/XHR too, including history navigation after SDK init.
export class BrowserTraceTarget extends RegExp {
  constructor() { super("^/(?!/)", "i"); }
  override test(value: string) {
    return !onParticipationPage() && !isParticipationPath(value) && super.test(value);
  }
}

export const sentryBaseOptions = {
  dsn: sentryDsn,
  enabled: Boolean(sentryDsn),
  environment: process.env.VERCEL_ENV || process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
  release: process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  // SDK 11 streams child spans before beforeSendTransaction unless explicitly disabled.
  traceLifecycle: "static" as const,
  tracesSampler,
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
  beforeSendTransaction,
  beforeBreadcrumb: scrubSentryBreadcrumb
};

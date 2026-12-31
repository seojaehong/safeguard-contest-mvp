"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * 사이트 전체 방문 통계(Vercel Web Analytics).
 *
 * 왜 전체에 켜나: 마케팅 KPI(주간 도구 사용자·검색 유입)를 세이프클로 전체에서
 * 재기 위해서다. 2026-12-14 대표 결정으로 연차 도구 한정에서 전체로 넓혔다.
 *
 * 주소에 들어가는 것 중 사람·세션을 가리킬 수 있는 것은 보내기 전에 지운다.
 *   - 쿼리는 utm_* 만 남긴다(초대·공유 토큰이 쿼리로 올 수 있다).
 *   - /share/<세션> 은 세션 값을 [session] 으로 바꾼다.
 * 연차 도구 이벤트가 무엇을 보내지 않는지는 `lib/leave-analytics.ts` 에 그대로 있다.
 */
export function redactAnalyticsUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const kept = new URLSearchParams();
  url.searchParams.forEach((value, key) => {
    if (key.startsWith("utm_")) kept.set(key, value);
  });
  url.search = kept.toString();
  url.hash = "";
  url.pathname = url.pathname.replace(/^\/share\/[^/]+/u, "/share/[session]");
  url.pathname = url.pathname.replace(/^\/participate\/[^/]+/u, "/participate/[token]");
  return url.toString();
}

export function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  if (!URL.canParse(event.url, "https://analytics.invalid")) return null;
  const url = new URL(event.url, "https://analytics.invalid");
  if (/^\/participate(?:\/|$)/u.test(url.pathname)) return null;
  return { ...event, url: redactAnalyticsUrl(event.url) };
}

export function SiteAnalytics() {
  // 개발·테스트 모드에서는 @vercel/analytics 가 외부 디버그 스크립트를 불러와
  // CSP 보고 전용 규칙 위반 보고(Sentry)가 생긴다. 운영 빌드에서만 켠다.
  if (process.env.NODE_ENV !== "production") return null;
  return <Analytics beforeSend={beforeSend} />;
}

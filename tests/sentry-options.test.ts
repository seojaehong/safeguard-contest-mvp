import { expect, it } from "vitest";
import { scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

it("sends no user data, replay or bodies to Sentry", () => {
  expect(sentryBaseOptions.sendDefaultPii).toBe(false);
  expect(sentryBaseOptions.dataCollection.httpBodies).toEqual([]);
  expect(sentryBaseOptions.dataCollection.userInfo).toBe(false);
  expect(JSON.stringify(Object.keys(sentryBaseOptions))).not.toMatch(/replay/i);
});

// 261223 운영 — 공공데이터포털 게이트웨이는 Sentry 가 붙이는 baggage 헤더가 있으면 400 「잘못된 요청 파라미터」로 거절한다
// (공단 사업장 조회·기상청 전부 실패). 바깥으로 나가는 요청에 추적 헤더를 붙이지 않는다.
it("does not attach trace headers (baggage) to outgoing requests", () => {
  expect(sentryBaseOptions.tracePropagationTargets).toEqual([]);
});

it("strips request body, cookies, headers, query, extra and user from events", () => {
  const event = scrubSentryEvent({
    type: undefined,
    request: { url: "https://www.safeclaw.kr/tools/risk-ledger", data: "평가표 본문", cookies: { a: "b" }, headers: { x: "y" }, query_string: "q=1" },
    extra: { input: "사업장 이름" },
    user: { email: "fixture@example.invalid" }
  });
  expect(event.request).toEqual({ url: "https://www.safeclaw.kr/tools/risk-ledger" });
  expect(event.extra).toBeUndefined();
  expect(event.user).toBeUndefined();
});

it("drops input breadcrumbs and clears body fields", () => {
  expect(scrubSentryBreadcrumb({ category: "ui.input", message: "input" })).toBeNull();
  const crumb = scrubSentryBreadcrumb({ category: "fetch", data: { url: "/api/x", body: "본문", value: "값", status_code: 200 } });
  expect(crumb?.data).toEqual({ url: "/api/x", status_code: 200 });
});

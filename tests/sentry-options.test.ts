import { expect, it } from "vitest";
import { scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

it("sends no user data, replay or bodies to Sentry", () => {
  expect(sentryBaseOptions.sendDefaultPii).toBe(false);
  expect(sentryBaseOptions.dataCollection.httpBodies).toEqual([]);
  expect(sentryBaseOptions.dataCollection.userInfo).toBe(false);
  expect(JSON.stringify(Object.keys(sentryBaseOptions))).not.toMatch(/replay/i);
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

it("redacts participation URLs and credentials from errors and navigation trails", () => {
  const token = "a".repeat(64), receipt = "b".repeat(64);
  const from = "/participate/" + token;
  const url = "https://example.test/api/risk-v0" + from + "/mine?receipt=" + receipt;
  const breadcrumb = { category: "navigation", data: { from, to: url, url, "x-report-receipt": receipt } };
  const event = scrubSentryEvent({ type: undefined, request: { url }, transaction: from, breadcrumbs: [structuredClone(breadcrumb)] });
  for (const item of [event, scrubSentryBreadcrumb(breadcrumb)]) {
    expect(JSON.stringify(item)).not.toContain(token);
    expect(JSON.stringify(item)).not.toContain(receipt);
    expect(JSON.stringify(item)).toContain("/participate/");
  }
});

it("clears encoded participation paths and receipt headers in browser error details", () => {
  const token = "a".repeat(64), receipt = "b".repeat(64);
  const path = "/participate/" + token;
  const event = scrubSentryEvent({
    type: undefined, request: { url: "https://example.test" + path },
    tags: { location: encodeURIComponent(path), "x-report-receipt": receipt },
    contexts: { browser: { url: path } },
    exception: { values: [{ value: "x-report-receipt: " + receipt, stacktrace: { frames: [{ filename: path }] } }] },
    breadcrumbs: [{ category: "fetch", data: { url: path, headers: { "x-report-receipt": receipt } } }]
  });
  expect(JSON.stringify(event)).not.toContain(token);
  expect(JSON.stringify(event)).not.toContain(receipt);
});

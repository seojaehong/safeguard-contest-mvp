import { expect, it, vi } from "vitest";
import { scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

vi.mock("@sentry/nextjs", () => ({ init: vi.fn(), captureRouterTransitionStart: vi.fn() }));

it("scrubs transaction names, child spans and streamed span attributes while preserving timing", () => {
  const token = "a".repeat(64), receipt = "b".repeat(64);
  const path = "/api/risk-v0/participate/" + token + "/mine";
  const span = {
    name: "GET " + path, start_timestamp: 123,
    attributes: {
      "url.full": { value: "https://example.test" + path, type: "string" },
      "http.request.header.x-report-receipt": { value: receipt, type: "string" },
      "next.params.token": token, "url.query": encodeURIComponent("receipt=" + receipt),
      "http.response.status_code": 200
    }
  };
  const ids = { trace_id: "1".repeat(32), span_id: "2".repeat(16) };
  const transaction = sentryBaseOptions.integrations[0].processEvent({
    type: "transaction", transaction: "GET " + path,
    contexts: { trace: { ...ids, data: { "url.path": path, "x-report-receipt": receipt } } },
    spans: [{ ...ids, start_timestamp: 123, timestamp: 124, status: "ok",
      description: "POST " + encodeURIComponent(path), data: { receipt, url: path } }]
  });
  const streamed = sentryBaseOptions.beforeSendSpan(span);
  for (const item of [transaction, streamed]) {
    const serialized = JSON.stringify(item);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(receipt);
    expect(serialized).toContain("/participate/[redacted]/mine");
  }
  expect(streamed).toMatchObject({ start_timestamp: 123, attributes: { "http.response.status_code": 200 } });
});

it("redacts the route before the browser starts a navigation span", async () => {
  const sdk = await import("@sentry/nextjs");
  const { onRouterTransitionStart } = await import("@/instrumentation-client");
  onRouterTransitionStart("/participate/" + "c".repeat(64) + "?receipt=" + "d".repeat(64), "push");
  expect(sdk.captureRouterTransitionStart).toHaveBeenCalledWith("/participate/[redacted]?receipt=[redacted]", "push");
});

it("keeps the transaction name out of the SDK trace header as well as the span payload", async () => {
  const sdk = await import("@sentry/node");
  const token = "e".repeat(64), receipt = "f".repeat(64);
  const path = "/participate/" + token;
  const envelopes: unknown[] = [];
  sdk.init({
    ...sentryBaseOptions, enabled: true, dsn: "https://fixture@example.invalid/1", tracesSampleRate: 1,
    defaultIntegrations: false, sendClientReports: false,
    transport: () => ({
      send: async envelope => { envelopes.push(envelope); return { statusCode: 200 }; },
      flush: async () => true
    })
  });
  try {
    await sdk.startSpan({ name: "GET " + path, op: "navigation" }, async () => {
      await sdk.startSpan({
        name: "POST " + path + "/mine", op: "http.client",
        attributes: { "url.path": path, "x-report-receipt": receipt, "http.response.status_code": 200 }
      }, async () => undefined);
    });
  } finally {
    await sdk.close(5000);
  }
  const sent = JSON.stringify(envelopes);
  expect(sent).toContain("/participate/[redacted]");
  expect(sent).toContain("http.response.status_code");
  expect(sent).not.toContain(token);
  expect(sent).not.toContain(receipt);
}, 30000);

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

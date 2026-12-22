import { resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { expect, it, vi } from "vitest";
import { scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

vi.mock("@sentry/nextjs", () => ({ init: vi.fn(), captureRouterTransitionStart: vi.fn() }));

const token = "e".repeat(64), receipt = "f".repeat(64);
const pagePath = "/participate/" + token;
const apiPath = "/api/risk-v0" + pagePath + "/mine?receipt=" + receipt;

it("excludes participation from sampling and final transactions even with a sampled parent", () => {
  const { tracesSampler, beforeSendTransaction } = sentryBaseOptions;
  const parent = { name: "GET", attributes: {}, parentSampled: true, inheritOrSampleWith: () => 1 };
  expect(tracesSampler(parent)).toBe(1);
  expect(tracesSampler({ ...parent, parentSampled: false })).toBe(0);
  for (const path of [pagePath, apiPath, encodeURIComponent(apiPath), "/participate/[token]",
    "/api/risk-v0/participate/[token]/[[...action]]", "/lookup?receipt=" + receipt]) {
    expect(tracesSampler({ ...parent, name: "GET " + path })).toBe(0);
    expect(tracesSampler({ ...parent, normalizedRequest: { url: "https://example.test" + path } })).toBe(0);
    expect(tracesSampler({ ...parent, attributes: { "url.path": path } })).toBe(0);
    expect(beforeSendTransaction({ type: "transaction", transaction: path })).toBeNull();
    expect(beforeSendTransaction({ type: "transaction", transaction: "GET", request: { url: path } })).toBeNull();
  }
  expect(beforeSendTransaction({ type: "transaction", transaction: "/tools/risk-ledger" })).not.toBeNull();
});

it("redacts the route before the browser starts a navigation span", async () => {
  const sdk = await import("@sentry/nextjs");
  const { onRouterTransitionStart } = await import("@/instrumentation-client");
  onRouterTransitionStart("/participate/" + "c".repeat(64) + "?receipt=" + "d".repeat(64), "push");
  expect(sdk.captureRouterTransitionStart).toHaveBeenCalledWith("/participate/[redacted]?receipt=[redacted]", "push");
});

it("drops inherited, nested and late-named traces in the real SDK but still sends redacted errors", async () => {
  const sdk = await import("@sentry/node");
  const envelopes: unknown[] = [];
  sdk.init({
    ...sentryBaseOptions, enabled: true, dsn: "https://fixture@example.invalid/1",
    defaultIntegrations: false, sendClientReports: false,
    transport: () => ({
      send: async envelope => { envelopes.push(envelope); return { statusCode: 200 }; },
      flush: async () => true
    })
  });
  const child = () => sdk.startSpan({ name: "nested work", op: "db" }, () => undefined);
  try {
    sdk.continueTrace({
      sentryTrace: "1".repeat(32) + "-" + "2".repeat(16) + "-1",
      baggage: "sentry-transaction=" + encodeURIComponent("GET " + pagePath) + ",sentry-sampled=true"
    }, () => {
      sdk.startSpan({ name: "GET " + pagePath, op: "navigation" }, span => {
        expect(span.isRecording()).toBe(false);
        child();
      });
      sdk.startSpan({ name: "POST", op: "http.server", attributes: { "url.full": apiPath } }, child);
    });
    sdk.startSpan({ name: "GET", op: "http.server" }, span => {
      expect(span.isRecording()).toBe(true);
      child();
      span.updateName("GET " + apiPath);
    });
    sdk.startSpan({ name: "late route", op: "http.server" }, span => {
      child();
      span.setAttribute("http.route", pagePath);
    });
    sdk.startSpan({ name: "navigation", op: "navigation" }, () =>
      sdk.startSpan({ name: "fetch", op: "http.client", attributes: { "url.full": apiPath } }, child));
    await sdk.flush(5000);
    expect(envelopes).toEqual([]);
    sdk.startSpan({ name: "GET /tools/risk-ledger", op: "http.server" }, child);
    sdk.continueTrace({
      sentryTrace: "3".repeat(32) + "-" + "4".repeat(16) + "-1",
      baggage: "sentry-transaction=" + encodeURIComponent(pagePath)
    }, () => sdk.captureException(new Error("fixture error " + apiPath)));
  } finally {
    await sdk.close(5000);
  }
  const sent = JSON.stringify(envelopes);
  expect(sent).toContain("GET /tools/risk-ledger");
  expect(sent).toContain("nested work");
  expect(sent).toContain("fixture error");
  expect(sent).toContain("[redacted]");
  expect(sent).not.toContain(token);
  expect(sent).not.toContain(receipt);
}, 30000);

it("omits trace headers for fetch and XHR on participation pages even across browser navigation", async () => {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } },
    define: { "process.env.NEXT_PUBLIC_SENTRY_DSN": JSON.stringify("https://fixture@example.invalid/1") },
    build: { write: false, lib: { entry: resolve("instrumentation-client.ts"), name: "Client", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("No Sentry client bundle");
  const code = bundle.output.find(item => item.type === "chunk")!.code;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [], envelopes: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const req = route.request();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta name="sentry-trace" content="' + "1".repeat(32) + "-" + "2".repeat(16) + '-1">' +
        '<meta name="baggage" content="sentry-transaction=' + encodeURIComponent(pagePath) + '">' +
        '<script>window.process={env:{},browser:true}</script><script src="/client.js"></script>' });
      if (req.url().endsWith("/client.js")) return route.fulfill({ contentType: "text/javascript", body: code });
      if (req.method() === "POST") envelopes.push(req.postData() ?? "");
      return route.fulfill({ json: {} });
    });
    async function request(path: string, xhr = false) {
      const pending = page.waitForRequest(req => req.url().endsWith(path), { timeout: 5000 });
      await page.evaluate(async ([url, useXhr]) => {
        if (useXhr) {
          const req = new XMLHttpRequest();
          req.open("GET", url);
          req.send();
        } else await fetch(url);
      }, [path, xhr] as const);
      return (await pending).allHeaders();
    }
    await page.goto("http://127.0.0.1" + pagePath);
    for (const xhr of [false, true]) {
      for (const path of [apiPath, "/ordinary"]) {
        const headers = await request(path, xhr);
        expect(headers).not.toHaveProperty("sentry-trace");
        expect(headers).not.toHaveProperty("baggage");
      }
    }
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
    expect(envelopes.join("")).not.toMatch(/"type":"(?:transaction|span)"/u);
    expect(envelopes.join("")).not.toContain(token);
    await page.evaluate(() => history.pushState(null, "", "/tools/risk-ledger"));
    expect(await request("/ordinary")).toHaveProperty("sentry-trace");
    expect(await request(apiPath)).not.toHaveProperty("sentry-trace");
    await page.evaluate(path => history.pushState(null, "", path), pagePath);
    expect(await request("/ordinary")).not.toHaveProperty("baggage");
  } finally {
    await browser.close();
  }
}, 60000);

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

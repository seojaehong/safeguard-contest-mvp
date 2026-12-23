import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { build } from "vite";
import { expect, it } from "vitest";
import { scrubBrowserSentryEvent, scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

declare const Client: typeof import("@sentry/nextjs");

const token = "e".repeat(64), receipt = "f".repeat(64);
const pagePath = "/participate/" + token;
const apiPath = "/api/risk-v0" + pagePath + "/mine?receipt=" + receipt;

it("disables span recording and propagation for all runtimes", () => {
  expect(sentryBaseOptions).not.toHaveProperty("tracesSampleRate");
  expect(sentryBaseOptions).not.toHaveProperty("tracesSampler");
  expect(sentryBaseOptions).not.toHaveProperty("beforeSendTransaction");
  expect(sentryBaseOptions).not.toHaveProperty("traceLifecycle");
  expect(sentryBaseOptions.tracePropagationTargets).toEqual([]);
});

it.each([["node", "NodeClient"], ["edge", "VercelEdgeClient"]])(
  "sends only scrubbed errors and no trace headers with the real Next.js %s SDK",
  async (condition, client) => {
    await promisify(execFile)(process.execPath, [
      "--experimental-strip-types", "--conditions=" + condition, "tests/fixtures/sentry-runtime.ts", client
    ], { timeout: 25000, env: { ...process.env, SENTRY_TRACES_SAMPLE_RATE: "1" } });
  }, 30000
);

it("keeps browser error reporting without tracing across ordinary and participation pages", async () => {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } },
    define: { "process.env.NEXT_PUBLIC_SENTRY_DSN": JSON.stringify("https://fixture@example.invalid/1") },
    plugins: [{
      name: "expose-test-sdk",
      transform(code, id) {
        if (id.endsWith("/instrumentation-client.ts")) {
          return code + '\nexport { getClient, getCurrentScope, startSpan, continueTrace, captureException, flush } from "@sentry/nextjs";';
        }
      }
    }],
    build: { write: false, lib: { entry: resolve("instrumentation-client.ts"), name: "Client", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("No Sentry client bundle");
  const code = bundle.output.find(item => item.type === "chunk")!.code;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [], envelopes: string[] = [];
    const headers: Record<string, string>[] = [];
    const downstream = "http://127.0.0.1:8001/downstream";
    const outbound: Record<string, string>[] = [];
    const parent = {
      sentryTrace: "1".repeat(32) + "-" + "2".repeat(16) + "-1",
      baggage: "sentry-transaction=" + encodeURIComponent(pagePath) + ",sentry-sampled=true"
    };
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const req = route.request();
      if (req.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta name="sentry-trace" content="' + parent.sentryTrace + '">' +
        '<meta name="baggage" content="' + parent.baggage + '">' +
        '<script>window.process={env:{},browser:true}</script><script src="/client.js"></script>' });
      if (req.url().endsWith("/client.js")) return route.fulfill({ contentType: "text/javascript", body: code });
      if (req.url() === downstream) {
        outbound.push(await req.allHeaders());
        return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {} });
      }
      if (req.method() === "POST") envelopes.push(req.postData() ?? "");
      else if (req.url().endsWith("/ordinary") || req.url().endsWith(apiPath)) headers.push(await req.allHeaders());
      return route.fulfill({ json: {} });
    });
    await page.goto("http://127.0.0.1/tools/risk-ledger");
    const integrations = await page.evaluate(() => Client.getClient()?.getOptions().integrations.map(i => i.name));
    expect(integrations).toContain("Breadcrumbs");
    expect(integrations).toContain("BrowserSession");
    expect(integrations).not.toContain("Replay");
    expect(integrations).not.toContain("BrowserTracing");
    for (const path of ["/tools/risk-ledger", pagePath]) {
      const result = await page.evaluate(async ({ path, apiPath, parent, downstream }) => {
        history.pushState(null, "", path);
        return Client.continueTrace(parent, () => Client.startSpan({ name: path, op: "navigation" }, async span => {
          const inherited = Client.getCurrentScope().getPropagationContext().dsc?.transaction;
          await fetch("/ordinary");
          await fetch(apiPath);
          await fetch(downstream);
          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", "/ordinary");
            xhr.onload = () => resolve();
            xhr.onerror = () => reject(new Error("XHR failed"));
            xhr.send();
          });
          Client.captureException(new Error("browser fixture " + path + " " + apiPath));
          return { inherited, recording: span.isRecording() };
        }));
      }, { path, apiPath, parent, downstream });
      expect(result).toEqual({ inherited: pagePath, recording: false });
      expect(await page.evaluate(() => Client.flush(5000))).toBe(true);
    }
    expect(errors).toEqual([]);
    expect(headers).toHaveLength(6);
    expect(outbound).toHaveLength(2);
    expect(JSON.stringify(outbound)).not.toContain(token);
    expect(JSON.stringify(outbound)).not.toContain(receipt);
    for (const values of [...headers, ...outbound]) {
      expect(values).not.toHaveProperty("sentry-trace");
      expect(values).not.toHaveProperty("baggage");
    }
    const sent = envelopes.join("\n");
    expect(sent.match(/"type":"event"/gu)).toHaveLength(2);
    expect(sent).not.toMatch(/"type":"(?:transaction|span)"/u);
    expect(sent).toContain("browser fixture /tools/risk-ledger");
    expect(sent).toContain("browser fixture /participate/[redacted]");
    expect(sent).not.toContain(token);
    expect(sent).not.toContain(receipt);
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

it("fills the browser route name that tracing used to set, without the participation token", () => {
  const token = "c".repeat(64);
  expect(scrubBrowserSentryEvent({ type: undefined }, "/tools/risk-ledger").transaction).toBe("/tools/risk-ledger");
  expect(scrubBrowserSentryEvent({ type: undefined, transaction: "/privacy" }, "/tools/risk-ledger").transaction).toBe("/privacy");
  const participation = scrubBrowserSentryEvent({ type: undefined }, "/participate/" + token);
  expect(participation.transaction).toBe("/participate/[redacted]");
  expect(JSON.stringify(participation)).not.toContain(token);
});

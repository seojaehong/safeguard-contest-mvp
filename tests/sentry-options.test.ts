import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { build } from "vite";
import { expect, it } from "vitest";
import { scrubBrowserSentryEvent, scrubSentryBreadcrumb, scrubSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

declare const Client: typeof import("@sentry/nextjs");

const token = "pl_" + "e".repeat(64), receipt = "pr_" + "f".repeat(64);
const pagePath = "/participate", pageUrl = pagePath + "#" + token;
const apiPath = "/api/risk-v0/participate/mine?receipt=" + receipt;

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
    for (const path of ["/tools/risk-ledger", pageUrl]) {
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
    expect(sent).toContain("browser fixture /participate#[redacted] /api/risk-v0/participate/mine?receipt=[redacted]");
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

it("redacts participation URLs and credentials from errors and navigation trails", () => {
  const token = "pl_" + "a".repeat(64), receipt = "pr_" + "b".repeat(64);
  const from = "/participate#" + token;
  const url = "https://example.test/api/risk-v0/participate/mine?receipt=" + receipt;
  const breadcrumb = { category: "navigation", data: { from, to: url, url, "x-report-receipt": receipt } };
  const event = scrubSentryEvent({ type: undefined, request: { url }, transaction: from, breadcrumbs: [structuredClone(breadcrumb)] });
  for (const item of [event, scrubSentryBreadcrumb(breadcrumb)]) {
    expect(JSON.stringify(item)).not.toContain(token);
    expect(JSON.stringify(item)).not.toContain(receipt);
    expect(JSON.stringify(item)).toContain("/api/risk-v0/participate/mine");
  }
});

it("clears encoded participation paths and receipt headers in browser error details", () => {
  const token = "pl_" + "a".repeat(64), receipt = "pr_" + "b".repeat(64);
  const path = "/participate#" + token;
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
  expect(scrubBrowserSentryEvent({ type: undefined }, "/tools/risk-ledger").transaction).toBe("/tools/risk-ledger");
  expect(scrubBrowserSentryEvent({ type: undefined, transaction: "/privacy" }, "/tools/risk-ledger").transaction).toBe("/privacy");
  expect(scrubBrowserSentryEvent({ type: undefined }, "/participate").transaction).toBe("/participate");
});

it("redacts participation credentials wherever they appear and keeps ordinary 64-digit hashes", () => {
  const digest = "0123456789abcdef".repeat(4);
  const credentials = ["pl_", "pr_", "ps_"].map(prefix => prefix + "d".repeat(64));
  const event = scrubSentryEvent({
    type: undefined, release: digest,
    request: { url: "https://example.test/api/risk-v0/participate/reports" },
    message: "checksum " + digest + " differs for upload " + credentials.join(" "),
    exception: { values: [{ value: "bare " + credentials[2] + " after " + digest.toUpperCase() }] }
  });
  const sent = JSON.stringify(event);
  for (const credential of credentials) expect(sent).not.toContain(credential);
  expect(event.release).toBe(digest);
  expect(event.message).toBe("checksum " + digest + " differs for upload [redacted] [redacted] [redacted]");
  expect(event.exception?.values?.[0].value).toBe("bare [redacted] after " + digest.toUpperCase());
  // The action name after the API path is not a credential.
  expect(event.request?.url).toBe("https://example.test/api/risk-v0/participate/reports");
});

it("fills the request URL of a Next.js request error from its request path", () => {
  const edge = scrubSentryEvent({
    type: undefined, request: { method: "GET" },
    contexts: { nextjs: { request_path: "/participate?from=sms#" + token, router_path: "/participate" } }
  });
  expect(edge.request).toEqual({ method: "GET", url: "/participate" });
  const bare = scrubSentryEvent({ type: undefined, contexts: { nextjs: { request_path: "/tools/risk-ledger" } } });
  expect(bare.request).toEqual({ url: "/tools/risk-ledger" });
  const node = scrubSentryEvent({
    type: undefined, request: { url: "https://www.safeclaw.kr/privacy" }, contexts: { nextjs: { request_path: "/other" } }
  });
  expect(node.request?.url).toBe("https://www.safeclaw.kr/privacy");
  expect(scrubSentryEvent({ type: undefined }).request).toBeUndefined();
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { createRequire } from "node:module";
import { context, propagation } from "@opentelemetry/api";
import { hasSpansEnabled, type Envelope } from "@sentry/core";
import { initServerSentry } from "../../lib/sentry-options.ts";

// Each runtime installs process-wide fetch and OpenTelemetry hooks.
const sdk = createRequire(import.meta.url)("@sentry/nextjs") as typeof import("@sentry/nextjs");
const token = "e".repeat(64), receipt = "f".repeat(64);
const path = "/participate/" + token;
const parent = {
  sentryTrace: "1".repeat(32) + "-" + "2".repeat(16) + "-1",
  baggage: "sentry-transaction=" + encodeURIComponent("GET " + path) + ",sentry-sampled=true"
};
const envelopes: Envelope[] = [];
const originalRate = process.env.SENTRY_TRACES_SAMPLE_RATE;
initServerSentry(options => sdk.init({
  ...options, enabled: true, dsn: "https://fixture@example.invalid/1",
  transport: () => ({
    send: async (envelope: Envelope) => { envelopes.push(envelope); return { statusCode: 200 }; },
    flush: async () => true
  })
}));
assert.equal(process.env.SENTRY_TRACES_SAMPLE_RATE, originalRate);
const requests: IncomingHttpHeaders[] = [];
const server = createServer((req, res) => {
  requests.push(req.headers);
  res.end("ok");
});
try {
  const client = sdk.getClient();
  assert.ok(client);
  assert.equal(client.constructor.name, process.argv[2]);
  assert.equal(hasSpansEnabled(client.getOptions()), false);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/downstream";

  const visit = (route: string) => sdk.startSpan({ name: "GET " + route, op: "http.server" }, async root => {
    assert.equal(root.isRecording(), false);
    await sdk.startSpan({ name: "nested work" }, async child => {
      assert.equal(child.isRecording(), false);
      assert.equal(await (await fetch(url)).text(), "ok");
    });
  });
  await visit("/tools/risk-ledger");
  await visit(path);
  await sdk.continueTrace(parent, async () => {
    assert.equal(sdk.getCurrentScope().getPropagationContext().dsc?.transaction, "GET " + path);
    // Next.js asks the global propagator for render metadata using an array carrier.
    const meta: string[] = [];
    propagation.inject(context.active(), meta, { set: (out, key, value) => out.push(key + "=" + value) });
    assert.deepEqual(meta, []);
    await visit("/tools/risk-ledger");
    await visit(path);
    sdk.addBreadcrumb({ category: "navigation", data: { to: path, "x-report-receipt": receipt } });
    sdk.captureException(new Error("fixture error " + path + "?receipt=" + receipt));
  });
  assert.equal(await sdk.flush(5000), true);
} finally {
  server.close();
  await sdk.close(5000);
}
assert.equal(requests.length, 4);
for (const headers of requests) {
  assert.ok(!("sentry-trace" in headers) && !("baggage" in headers));
  assert.ok(!JSON.stringify(headers).includes(token) && !JSON.stringify(headers).includes(receipt));
}
const types = envelopes.flatMap(([, items]) => items.map(([header]) => header.type));
assert.equal(types.filter(type => type === "event").length, 1);
assert.ok(!types.includes("transaction") && !types.includes("span"));
const sent = JSON.stringify(envelopes);
assert.match(sent, /fixture error/);
assert.match(sent, /\/participate\/\[redacted\]/);
assert.ok(!sent.includes(token) && !sent.includes(receipt));

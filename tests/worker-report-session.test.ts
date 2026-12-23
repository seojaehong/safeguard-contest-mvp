/// <reference types="vite/client" />
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beforeSend, redactAnalyticsUrl } from "@/components/SiteAnalytics";
import { scrubSentryEvent } from "@/lib/sentry-options";
import { config, middleware } from "@/middleware";
import { sha256, workerReportHttp, type Row } from "./helpers/worker-report-http";

let f: ReturnType<typeof workerReportHttp>;
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
  f = workerReportHttp();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const cookie = "safeclaw-participate";
const report = (taskKey: unknown, extra: Row = {}) => ({
  requestId: randomUUID(), workerName: "김합성", taskKey, reportKind: "hazard", description: "발판 깨짐", ...extra
});
async function opened() {
  const link = await f.issue();
  const phone = f.device();
  expect((await phone.open(link.token)).status).toBe(201);
  const site = await phone.call("GET");
  expect(site.status).toBe(200);
  return { link, phone, taskKey: (site.body.tasks as { key: string }[])[0].key };
}

it("exchanges the link token in a request body for a short HttpOnly session cookie", async () => {
  const link = await f.issue();
  const phone = f.device();
  const res = await phone.open(link.token);
  expect(res.status).toBe(201);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(phone.setCookies).toHaveLength(1);
  const [pair, ...attributes] = phone.setCookies[0].split(/;\s*/u);
  const [name, value] = pair.split("=");
  expect(name).toBe(cookie);
  // Each credential carries its kind, so error reports can redact exactly these values.
  expect(link.token).toMatch(/^pl_[a-f0-9]{64}$/u);
  expect(value).toMatch(/^ps_[a-f0-9]{64}$/u);
  const flags = attributes.map(a => a.toLowerCase());
  expect(flags).toEqual(expect.arrayContaining(["httponly", "secure", "samesite=strict", "path=/api/risk-v0/participate"]));
  const maxAge = Number(flags.find(a => a.startsWith("max-age="))?.slice(8));
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(3600);
  // Neither secret is stored or echoed. Only the hash of the session reaches the database.
  expect(JSON.stringify(res.body)).not.toContain(value);
  expect(JSON.stringify(res.body)).not.toContain(link.token);
  expect(f.tables.ra_report_sessions).toMatchObject([{ link_id: link.id, session_hash: sha256(value) }]);
  expect(JSON.stringify(f.tables)).not.toContain(value);
  expect(JSON.stringify(f.tables)).not.toContain(link.token);
});

it("serves every participation request from the cookie and never from a URL token", async () => {
  const { link, phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", report(taskKey));
  expect(sent.status).toBe(201);
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  expect((await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt)).body).toMatchObject({ reports: [{ id: reportId, status: "received" }] });
  expect((await phone.call("POST", "/mine", { tickets: [{ reportId, receipt }] })).body).toMatchObject({ reports: [{ id: reportId }] });
  await f.manager("POST", "worker-reports/" + reportId, { cycleId: f.cycleId, action: "accept", measure: "발판 교체", dueOn: "2026-12-26" });
  await f.manager("POST", "worker-reports/" + reportId, { cycleId: f.cycleId, action: "action_done", publicResult: "교체했어요" });
  expect((await phone.call("POST", "/responses", { reportId, response: "confirmed" }, receipt)).body).toEqual({ reportId, status: "worker_confirmed" });

  // The token is not a path segment, a query value, a header or a cookie on any route.
  const stranger = f.device();
  for (const res of [
    await stranger.call("GET"), await stranger.call("GET", "/" + link.token), await stranger.call("GET", "?token=" + link.token),
    await stranger.call("POST", "/" + link.token + "/reports", report(taskKey)), await stranger.call("POST", "/reports", report(taskKey)),
    await stranger.call("GET", "/mine?reportId=" + reportId, undefined, receipt)
  ]) {
    expect([401, 404], res.url).toContain(res.status);
    expect(res.body).not.toHaveProperty("tasks");
    expect(res.body).not.toHaveProperty("reports");
  }
  stranger.jar.set(cookie, link.token);
  expect((await stranger.call("GET")).status).toBe(401);
  expect(f.tables.ra_worker_reports).toHaveLength(1);
  expect(Object.keys(import.meta.glob("/app/**/participate/**/*.{ts,tsx}")).filter(file => file.includes("[token]"))).toEqual([]);
});

it("asks for a new session when the cookie is missing or expired, and renews it from the token", async () => {
  const { link, phone, taskKey } = await opened();
  expect((await f.device().call("GET")).body).toMatchObject({ code: "SESSION_REQUIRED" });
  vi.setSystemTime(new Date("2026-12-23T01:00:01Z"));
  for (const res of [await phone.call("GET"), await phone.call("POST", "/reports", report(taskKey))]) {
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "SESSION_REQUIRED" });
  }
  expect((await phone.open(link.token)).status).toBe(201);
  expect((await phone.call("POST", "/reports", report(taskKey))).status).toBe(201);
  // Expired sessions of the link are removed when a new one is issued.
  expect(f.tables.ra_report_sessions).toHaveLength(1);
});

it("ends every session with the link: revocation, expiry and a withdrawn agreement", async () => {
  const { link, phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", report(taskKey));
  const { reportId, receipt } = sent.body as { reportId: string; receipt: string };
  const all = async () => [
    await phone.call("GET"), await phone.call("POST", "/reports", report(taskKey)),
    await phone.call("GET", "/mine?reportId=" + reportId, undefined, receipt),
    await phone.call("POST", "/responses", { reportId, response: "confirmed" }, receipt), await phone.open(link.token)
  ];
  const agreements = f.tables.processing_agreements.splice(0);
  for (const res of await all()) expect(res.status, res.url).toBe(404);
  f.tables.processing_agreements.push(...agreements);
  expect((await phone.call("GET")).status).toBe(200);

  expect((await f.manager("DELETE", "report-links/" + link.id)).status).toBe(200);
  for (const res of await all()) {
    expect(res.status, res.url).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("발판 깨짐");
  }
  expect(f.tables.ra_worker_reports).toHaveLength(1);

  // A session never outlives its link, even when the link expires within the hour.
  const late = await f.issue();
  f.tables.ra_report_links.find(row => row.id === late.id)!.expires_at = "2026-12-23T00:10:00Z";
  const other = f.device();
  expect((await other.open(late.token)).status).toBe(201);
  expect(Number(other.setCookies[0].match(/max-age=(\d+)/iu)?.[1])).toBeLessThanOrEqual(600);
  vi.setSystemTime(new Date("2026-12-23T00:10:01Z"));
  expect((await other.call("GET")).status).not.toBe(200);
  expect((await other.open(late.token)).status).toBe(404);
});

it("makes a tab renew its session after another tab opened a different link", async () => {
  const one = await f.issue(), two = await f.issue();
  const phone = f.device();
  await phone.open(one.token);
  await phone.open(two.token);
  const stale = await phone.call("GET", "", undefined, undefined, one.id);
  expect(stale.status).toBe(401);
  expect(stale.body).toMatchObject({ code: "SESSION_REQUIRED" });
  expect((await phone.call("GET", "", undefined, undefined, two.id)).status).toBe(200);
  expect((await phone.open(one.token)).body).toMatchObject({ linkId: one.id });
  expect((await phone.call("GET", "", undefined, undefined, one.id)).status).toBe(200);
});

it("issues and accepts receipts only in the credential format", async () => {
  const { phone, taskKey } = await opened();
  const sent = await phone.call("POST", "/reports", report(taskKey));
  expect(sent.status).toBe(201);
  expect(sent.body.receipt).toMatch(/^pr_[a-f0-9]{64}$/u);
  const own = "pr_" + "b".repeat(64);
  expect((await phone.call("POST", "/reports", report(taskKey), own)).body).toMatchObject({ receipt: own });
  expect((await phone.call("POST", "/reports", report(taskKey), "b".repeat(64))).status).toBe(400);
  const mine = (receipt: string) => phone.call("GET", "/mine?reportId=" + sent.body.reportId, undefined, receipt);
  expect((await mine(String(sent.body.receipt))).status).toBe(200);
  expect((await mine(String(sent.body.receipt).slice(3))).status).toBe(404);
});

it("rejects malformed session requests without creating a session", async () => {
  const phone = f.device();
  for (const body of [{}, { token: 1 }, { token: "" }, { token: "x".repeat(64) }, { token: "a".repeat(64) }]) {
    const res = await phone.call("POST", "/session", body);
    expect([400, 404]).toContain(res.status);
    expect(phone.setCookies).toEqual([]);
  }
  expect(f.tables.ra_report_sessions).toEqual([]);
});

it("keeps the per-link report budget across sessions and devices", async () => {
  const link = await f.issue();
  const statuses: number[] = [];
  // Twenty reports a minute per link, whichever device or session sends them.
  for (let i = 0; i < 22; i++) {
    const phone = f.device("203.0.113." + i);
    expect((await phone.open(link.token)).status).toBe(201);
    const site = await phone.call("GET");
    statuses.push((await phone.call("POST", "/reports", report((site.body.tasks as { key: string }[])[0].key))).status);
  }
  expect(statuses).toEqual([...Array<number>(20).fill(201), 429, 429]);
  expect(f.tables.ra_worker_reports).toHaveLength(20);
});

it("limits page opens per link on their own, so a crew scanning one code keeps the report budget", async () => {
  const link = await f.issue();
  const statuses: number[] = [];
  for (let i = 0; i < 62; i++) statuses.push((await f.device("203.0.113." + (100 + i)).open(link.token)).status);
  expect(statuses).toEqual([...Array<number>(60).fill(201), 429, 429]);
  expect(f.tables.ra_report_sessions).toHaveLength(60);
  // Sixty opens later the same link still takes reports.
  const phone = f.device();
  vi.setSystemTime(new Date("2026-12-23T00:01:01Z"));
  expect((await phone.open(link.token)).status).toBe(201);
  const site = await phone.call("GET");
  expect((await phone.call("POST", "/reports", report((site.body.tasks as { key: string }[])[0].key))).status).toBe(201);
});

it("keeps the page uncached and unindexed at its token-free address", () => {
  const response = middleware(new NextRequest("http://localhost/participate"));
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(config.matcher).toContain("/participate");
  expect(config.matcher.filter(path => path.includes(":token"))).toEqual([]);
  expect(readFileSync("public/robots.txt", "utf8")).toMatch(/^Disallow: \/participate\r?$/mu);
});

it("removes a fragment token from analytics and error reports", () => {
  const token = "c".repeat(64);
  const url = "https://www.safeclaw.kr/participate#" + token;
  expect(redactAnalyticsUrl(url)).toBe("https://www.safeclaw.kr/participate");
  const event = scrubSentryEvent({
    type: undefined, request: { url }, message: "failed at " + url,
    tags: { location: encodeURIComponent("/participate#" + token) },
    breadcrumbs: [{ category: "navigation", data: { from: "/participate#" + token, to: url } }]
  });
  expect(JSON.stringify(event)).not.toContain(token);
  expect(event.message).toBe("failed at https://www.safeclaw.kr/participate#[redacted]");
  expect(event.tags?.location).toBe("%2Fparticipate%23[redacted]");
});

it.each([
  ["https://other.invalid", "http://localhost/participate", "application/json", 403],
  ["null", "http://localhost/participate", "application/json", 403],
  [null, null, "application/json", 403],
  [null, "http://localhost.invalid/participate", "application/json", 403],
  [null, "invalid", "application/json", 403],
  ["http://localhost", null, "text/plain", 415],
  ["http://localhost", null, null, 415],
  ["http://localhost", null, "application/jsonp", 415],
  [null, "http://localhost/participate", "application/json; charset=utf-8", 201],
  ["http://localhost", null, "application/json", 201]
] as const)("restricts session issuance to same origin JSON (%s, %s, %s)", async (origin, referer, contentType, status) => {
  const { token } = await f.issue();
  const phone = f.device();
  const result = await phone.call("POST", "/session", { token }, undefined, null, {
    origin, referer, "content-type": contentType
  });
  expect(result.status).toBe(status);
  expect(phone.setCookies).toHaveLength(status === 201 ? 1 : 0);
  expect(f.tables.ra_report_sessions).toHaveLength(status === 201 ? 1 : 0);
});

it("requires a link id even with a valid session", async () => {
  const { phone, taskKey } = await opened();
  expect((await phone.call("GET", "", undefined, undefined, null)).status).toBe(401);
  expect((await phone.call("POST", "/reports", report(taskKey), undefined, null)).status).toBe(401);
  expect(f.tables.ra_worker_reports).toHaveLength(0);
});

it("drops participation visits and scrubs old path tokens from analytics and errors", () => {
  const old = "e".repeat(64);
  for (const path of ["/participate", "/participate/", "/participate#sample", "/participate/" + old]) {
    expect(beforeSend({ type: "pageview", url: "https://www.safeclaw.kr" + path })).toBeNull();
  }
  expect(beforeSend({ type: "pageview", url: "https://www.safeclaw.kr/other?secret=x" })?.url)
    .toBe("https://www.safeclaw.kr/other");
  expect(redactAnalyticsUrl("https://www.safeclaw.kr/participate/" + old)).toBe("https://www.safeclaw.kr/participate/[token]");
  const event = scrubSentryEvent({
    type: undefined, request: { url: "/api/risk-v0/participate/" + old + "/reports" },
    message: "/participate/" + old, tags: { legacy: encodeURIComponent("/participate/" + old) }
  });
  expect(JSON.stringify(event)).not.toContain(old);
  expect(event.tags?.legacy).toBe("%2Fparticipate%2F[redacted]");
});

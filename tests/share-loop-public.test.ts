import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/risk-v0/share/route";

const store = vi.hoisted(() => ({ active: vi.fn(), history: vi.fn(), commit: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/risk-v0/share-loop-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/risk-v0/share-loop-store")>(),
  shareLoopStore: () => store,
}));

const token = "a".repeat(64);
const request = (secret: string, body?: object) => new NextRequest("http://localhost/api/risk-v0/share", {
  method: body ? "POST" : "GET",
  headers: { "content-type": "application/json", "x-share-token": secret },
  body: body && JSON.stringify(body),
});

beforeEach(() => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("VERCEL_ENV", "test");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_TOKEN", "");
  vi.clearAllMocks();
  store.active.mockResolvedValue(null);
});
afterEach(() => { vi.unstubAllEnvs(); });

it("does not reveal unknown, expired or private data, even on a successful GET", async () => {
  expect((await GET(request(""))).status).toBe(404);
  expect(store.active).not.toHaveBeenCalled();
  expect((await GET(request(token))).status).toBe(404);
  const content = { timing: "before", siteName: "현장", cycleLabel: "정기", scheduleText: "2026-12-27" };
  store.active.mockResolvedValue({ id: "private", token, content: { ...content, ownerEmail: "private", internalNote: "secret" } });
  const res = await GET(request(token));
  expect(await res.json()).toEqual({ content });
  expect(res.headers.get("cache-control")).toContain("no-store");
});

it("enforces the body budget, validation and link state before accepting a reply", async () => {
  expect((await POST(request(token, { displayName: "가".repeat(17000) }))).status).toBe(413);
  expect((await POST(request(token, { displayName: "010-1111-1111" }))).status).toBe(400);
  expect(store.active).not.toHaveBeenCalled();
  expect((await POST(request(token, { displayName: "김" }))).status).toBe(404);
  expect(store.commit).not.toHaveBeenCalled();
  store.active.mockResolvedValue({ id: "l", timing: "before", revision: 0 });
  store.history.mockResolvedValue([]);
  store.commit.mockResolvedValue(true);
  const response = await POST(request(token, { displayName: " 김 ", ackedAt: "forged", linkId: "fake" }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ok: true });
  expect(store.commit.mock.calls[0][2]).toEqual({ displayName: "김", hazardNote: null, newOrChanged: false, ackedAt: expect.stringMatching(/^\d{4}-/) });
});

it("limits per-link submissions, including unknown links", async () => {
  const other = "b".repeat(64);
  for (let i = 0; i < 20; i++) expect((await POST(request(other, { displayName: "김" }))).status).toBe(404);
  expect((await POST(request(other, { displayName: "김" }))).status).toBe(429);
  expect(store.active).toHaveBeenCalledTimes(20);
});

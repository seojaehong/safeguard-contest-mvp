import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import * as admission from "@/lib/public-distributed-rate-limit";
import { GET, HEAD, PUT, PATCH, DELETE, OPTIONS, POST } from "@/app/api/risk-v0/first-time-guest/[action]/route";
import * as guest from "@/lib/risk-v0/first-time/guest";

vi.mock("@/lib/supabase-admin", () => ({ createSupabaseAdminClient: () => null }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("플래그를 먼저 확인하고 JSON 해석 전에 실제 바이트 수를 제한한다", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "false");
  const post = (body: string) => POST(new Request("http://localhost/preview", { method: "POST", body }), {
    params: Promise.resolve({ action: "preview" })
  });
  for (const [input, status, code] of [
    ["{", 404, "NOT_FOUND"], ["{", 400, "BAD_JSON"],
    [" ".repeat(guest.GUEST_MAX_BODY_BYTES) + "{", 413, "BODY_TOO_LARGE"], ["{}", 503, "UNCONFIGURED"]
  ] as const) {
    const response = await post(input);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ ok: false, code });
    vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  }
});

it("uses the shared client IP policy for the module limiter", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  const handle = vi.spyOn(guest, "handleGuestFirstTime");
  const forwarded = { "x-forwarded-for": "192.0.2.4, 192.0.2.5" };
  const vercel = { ...forwarded, "x-vercel-forwarded-for": "192.0.2.2, 192.0.2.3" };
  const cases: [HeadersInit, string][] = [
    [{ ...vercel, "x-real-ip": "192.0.2.1" }, "192.0.2.4"],
    [vercel, "192.0.2.4"],
    [{ "x-vercel-forwarded-for": "192.0.2.2" }, "unknown"],
    [{ "x-real-ip": "192.0.2.1" }, "192.0.2.1"],
    [forwarded, "192.0.2.4"],
    [{}, "unknown"]
  ];
  vi.stubEnv("NODE_ENV", "test");
  for (const [headers, expectedIp] of cases) {
    await POST(new Request("http://localhost/preview", { method: "POST", headers, body: "{}" }), {
      params: Promise.resolve({ action: "preview" })
    });
    const clientKey = createHash("sha256").update(expectedIp).digest("hex").slice(0, 16);
    expect(handle).toHaveBeenLastCalledWith(expect.objectContaining({ clientKey }), expect.anything());
  }
});

it.each(Object.entries({ GET, HEAD, PUT, PATCH, DELETE, OPTIONS }))("gates %s before advertising POST", async (method, handler) => {
  const request = new Request("http://localhost/preview", { method });
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "false");
  expect(handler(request).status).toBe(404);
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  const response = handler(request);
  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toBe("POST");
  if (method === "HEAD") expect(await response.text()).toBe("");
});

it("admits rate and concurrency before reading and releases even for malformed JSON", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  const rate = vi.spyOn(admission, "checkPublicRateLimit").mockResolvedValueOnce({
    allowed: false, mode: "instance", reason: "instance_fallback", retryAfterSeconds: 1
  });
  const release = vi.fn(async () => {});
  const lease = vi.spyOn(admission, "acquirePublicConcurrencyLease").mockResolvedValueOnce(null).mockResolvedValueOnce(release);
  const request = new Request("http://localhost/preview", { method: "POST", body: "{" });
  const context = { params: Promise.resolve({ action: "preview" }) };
  expect((await POST(request, context)).status).toBe(429);
  expect(request.bodyUsed).toBe(false);
  expect(lease).not.toHaveBeenCalled();
  rate.mockResolvedValue({ allowed: true, mode: "instance", reason: "instance_fallback" });
  expect((await POST(request, context)).status).toBe(503);
  expect(request.bodyUsed).toBe(false);
  expect((await POST(request, context)).status).toBe(400);
  expect(release).toHaveBeenCalledTimes(1);
});

it("admits 4 site-wide guest jobs, blocks the 5th and releases capacity", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  vi.spyOn(admission, "checkPublicRateLimit").mockResolvedValue({
    allowed: true, mode: "instance", reason: "instance_fallback"
  });
  const lease = vi.spyOn(admission, "acquirePublicConcurrencyLease").mockResolvedValue(undefined);
  const handle = vi.spyOn(guest, "handleGuestFirstTime").mockResolvedValue({ status: 200, body: { ok: true } });
  let release!: (params: { action: string }) => void;
  const gate = new Promise<{ action: string }>(resolve => { release = resolve; });
  const post = (id: number, params = Promise.resolve({ action: "jobs" })) => POST(new Request("http://localhost/jobs", {
    method: "POST", body: "{}", headers: { "x-forwarded-for": `192.0.2.${id}` }
  }), { params });
  const pending = Array.from({ length: 4 }, (_, i) => post(i + 1, gate));
  try {
    const blocked = await post(5);
    expect(lease).toHaveBeenLastCalledWith(expect.objectContaining({ namespace: "risk-first-time-guest", concurrency: 4 }));
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toMatchObject({ code: "GUEST_CONCURRENCY_LIMIT" });
    expect(handle).not.toHaveBeenCalled();
  } finally {
    release({ action: "jobs" });
    await Promise.all(pending);
  }
  expect(handle).toHaveBeenCalledTimes(4);
  expect((await post(6)).status).toBe(200);
});

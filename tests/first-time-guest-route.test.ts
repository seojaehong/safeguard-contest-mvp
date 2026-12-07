import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/risk-v0/first-time-guest/[action]/route";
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

it("selects the client key by header priority using the first forwarded address", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  const handle = vi.spyOn(guest, "handleGuestFirstTime");
  const forwarded = { "x-forwarded-for": "192.0.2.4, 192.0.2.5" };
  const vercel = { ...forwarded, "x-vercel-forwarded-for": "192.0.2.2, 192.0.2.3" };
  const cases: [HeadersInit, string][] = [
    [{ ...vercel, "x-real-ip": "192.0.2.1" }, "192.0.2.1"],
    [vercel, "192.0.2.2"],
    [forwarded, "192.0.2.4"],
    [{}, "unknown"]
  ];
  for (const [headers, expectedIp] of cases) {
    await POST(new Request("http://localhost/preview", { method: "POST", headers, body: "{}" }), {
      params: Promise.resolve({ action: "preview" })
    });
    const clientKey = createHash("sha256").update(expectedIp).digest("hex").slice(0, 16);
    expect(handle).toHaveBeenLastCalledWith(expect.objectContaining({ clientKey }), expect.anything());
  }
});

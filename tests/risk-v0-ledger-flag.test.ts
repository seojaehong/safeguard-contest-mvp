import { afterEach, describe, expect, it, vi } from "vitest";

import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

// 기능 플래그가 꺼져 있으면 원장 API는 404를 반환하고 화면은 기존 작성 도구로 연결한다.
describe("원장 기능 플래그", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("'true' 문자열일 때만 켜진다", () => {
    expect(riskLedgerEnabled({})).toBe(false);
    expect(riskLedgerEnabled({ SAFECLAW_RISK_LEDGER_ENABLED: "1" })).toBe(false);
    expect(riskLedgerEnabled({ SAFECLAW_RISK_LEDGER_ENABLED: "TRUE" })).toBe(false);
    expect(riskLedgerEnabled({ SAFECLAW_RISK_LEDGER_ENABLED: "true" })).toBe(true);
  });

  it("꺼져 있으면 API 는 404 이고 저장소·인증에 닿지 않는다", async () => {
    vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "");
    const route = await import("@/app/api/risk-v0/ledger/[...action]/route");
    const params = Promise.resolve({ action: ["context"] });
    const res = await route.GET(new Request("http://localhost/api/risk-v0/ledger/context", { headers: { authorization: "Bearer x" } }) as never, { params } as never);
    expect(res.status).toBe(404);
  });

  it("꺼져 있으면 화면은 기존 작성 화면으로 이동한다", async () => {
    vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "");
    const page = await import("@/app/tools/risk-ledger/page");
    expect(() => page.default()).toThrow(expect.objectContaining({ digest: expect.stringContaining(";/?composer=1;") }));
  });
});

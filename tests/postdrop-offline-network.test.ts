import { afterEach, describe, expect, it, vi } from "vitest";

// The provider clients capture their keys at module load.
await vi.hoisted(async () => {
  const { stubOfflineProviders } = await import("./helpers/offline-network");
  stubOfflineProviders();
});
import { runAsk } from "@/lib/search";
import { OFFICIAL_SAFETY_HOSTS, blockNetwork, stubOfflineProviders } from "./helpers/offline-network";

// tests/commercial-harness.test.ts 의 runAsk 시험은 공단·노동부 사이트에 실제로 접속했고, 사이트가 느린 날
// 20초 제한에 걸려 떨어졌다. 그 묶음이 쓰는 네트워크 대역을 여기서 따로 고정한다.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("시험용 네트워크 차단 대역", () => {
  it("모든 요청을 연결 실패처럼 즉시 거절하고 호스트를 기록한다", async () => {
    const network = blockNetwork(["known.invalid"]);

    await expect(fetch("https://known.invalid/a?b=1")).rejects.toBeInstanceOf(TypeError);
    await expect(fetch(new URL("https://other.invalid/x"))).rejects.toThrow("fetch failed");
    await expect(fetch(new Request("https://known.invalid/c", { method: "HEAD" }))).rejects.toBeInstanceOf(TypeError);

    expect(network.attempts).toEqual(["known.invalid", "other.invalid", "known.invalid"]);
    expect(network.unexpected()).toEqual(["other.invalid"]);
  });

  it("건 것을 풀면 원래 fetch 로 돌아간다", () => {
    const original = globalThis.fetch;
    blockNetwork([]);
    expect(globalThis.fetch).not.toBe(original);
    vi.unstubAllGlobals();
    expect(globalThis.fetch).toBe(original);
  });
});

describe("runAsk — 외부 사이트가 닿지 않아도 결정적으로 끝난다", () => {
  it("공단·노동부 사이트만 시도하고, 응답 없이도 DB 하네스 행을 만든다", async () => {
    // CI 와 같은 조건 — Supabase 연결값 없음
    stubOfflineProviders();
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const network = blockNetwork(OFFICIAL_SAFETY_HOSTS);

    const response = await runAsk(
      "세이프건설 서울 성수동 근린생활시설 외벽 도장 작업. 이동식 비계를 사용하고 작업자 5명 중 신규 투입자 1명이 포함된다. 오후 강풍 예보가 있으며 자재 반입 지게차 동선과 작업자 통행 동선이 겹친다.",
      { aiMode: "enhanced" }
    );

    // 이 경로는 실제로 외부 사이트를 부른다(그래서 대역이 필요하다) — 그리고 그 밖의 호스트는 부르지 않는다
    expect(network.attempts.length).toBeGreaterThan(0);
    expect(network.unexpected()).toEqual([]);
    expect(response.structured?.riskAssessmentRows.length).toBeGreaterThan(0);
    expect(response.dbHarness?.summary.directEvidence).toBeGreaterThan(0);
  }, 20_000);
});

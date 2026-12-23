// 시험용 네트워크 차단 대역 — 전역 fetch 를 막고 시도한 호스트만 기록한다.
// 모든 요청은 실제 연결 실패(undici 의 TypeError "fetch failed")와 같은 모양으로 즉시 거절된다.
// 건 것은 vi.unstubAllGlobals() 로 푼다.
import { vi } from "vitest";

export function stubOfflineProviders() {
  vi.stubEnv("DATA_GO_KR_SERVICE_KEY", "");
  vi.stubEnv("PUBLIC_DATA_API_KEY", "");
  vi.stubEnv("KOSHA_ACCIDENT_PROXY_URL", "");
  vi.stubEnv("KOSHA_ACCIDENT_PROXY_TOKEN", "");
}

/** runAsk 가 공식 자료 확인·교육과정 조회로 부르는 공단·노동부 사이트 */
export const OFFICIAL_SAFETY_HOSTS: readonly string[] = [
  "www.kosha.or.kr",
  "edu.kosha.or.kr",
  "oshri.kosha.or.kr",
  "www.moel.go.kr",
];

export type OfflineNetwork = {
  /** 시도한 요청의 호스트(시도 순서, 중복 포함) */
  attempts: string[];
  /** expectedHosts 밖으로 나가려던 호스트(정렬·중복 없음) */
  unexpected(): string[];
};

export function blockNetwork(expectedHosts: readonly string[]): OfflineNetwork {
  const attempts: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    attempts.push(new URL(input instanceof Request ? input.url : String(input)).hostname);
    throw new TypeError("fetch failed");
  });
  return {
    attempts,
    unexpected: () => [...new Set(attempts.filter((host) => !expectedHosts.includes(host)))].sort(),
  };
}

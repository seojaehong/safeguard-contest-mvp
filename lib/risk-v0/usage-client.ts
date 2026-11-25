// 화면 쪽 사용 측정 도우미 — 무작위 세션 id(탭마다, sessionStorage)와 퍼널 시계·클릭 수.
// 세션 id 는 사람·기기와 무관한 무작위 32자이고, 서버는 그것도 키 HMAC 으로만 남긴다.
const SESSION_KEY = "safeclaw-risk-usage-session";
let memorySession: string | null = null;

function randomHex(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function usageSessionId(): string {
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (stored && /^[0-9a-f]{32}$/u.test(stored)) return stored;
    const next = randomHex();
    window.sessionStorage.setItem(SESSION_KEY, next);
    return next;
  } catch {
    memorySession ??= randomHex();
    return memorySession;
  }
}

export type UsagePayload = {
  formKind?: string;
  rowCount?: number;
  durationMs?: number;
  warningCount?: number;
  reason?: string;
  personCount?: number;
  timeBand?: string;
  step?: string;
  clickCount?: number;
  cycleId?: string;
};

/** 로그인 전 견본 체험 — 익명 경로로 보낸다. 실패해도 화면은 그대로 간다 */
export function sendAnonymousUsage(event: string, payload: UsagePayload = {}): void {
  try {
    void fetch("/api/risk-v0/usage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event, sessionId: usageSessionId(), ...payload }),
      keepalive: true
    }).catch(() => undefined);
  } catch {
    /* 측정 실패는 화면을 막지 않는다 */
  }
}

/** 첫 진입부터 첫 결과물까지 — 시각과 클릭 수를 센다(무엇을 눌렀는지는 남기지 않는다) */
export function funnelClock() {
  const startedAt = Date.now();
  let clicks = 0;
  let reported = false;
  return {
    click() {
      clicks += 1;
    },
    /** 첫 결과물에 처음 닿았을 때만 값을 준다 */
    firstResult(): { durationMs: number; clickCount: number } | null {
      if (reported) return null;
      reported = true;
      return { durationMs: Date.now() - startedAt, clickCount: clicks };
    }
  };
}

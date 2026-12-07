/** 기능 플래그 — 꺼져 있으면 경로 자체가 없는 것처럼(404). 홈·기존 경로 노출은 바꾸지 않는다. */
export function riskLedgerEnabled(env: Record<string, string | undefined>): boolean {
  return env.SAFECLAW_RISK_LEDGER_ENABLED === "true";
}

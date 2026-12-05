// 위험성평가 원장 사용 측정(022 ra_usage_events) — 개인정보가 들어갈 수 없는 모양으로만 받는다.
//   · 이벤트·서식 종류·실패 이유·시간 구간은 정해진 낱말 목록 밖이면 버린다(임의 문자열 없음 — 오류 메시지·파일 이름이 셀 값을 품을 수 있다).
//   · 숫자는 행 수·소요 ms·경고 수·인원 수 넷뿐, 범위 밖이면 버린다. 참여·공유는 인원 「수」만(이름·직책 없음).
//   · 사업장·계정·회차는 서버 비밀 키(RISK_USAGE_HASH_KEY) HMAC 32자로만 남긴다. 키가 없으면 기록하지 않는다.
//     계정 해시 = 「계정당 사업장 수」, 회차 해시 = 「같은 원장의 첫 점검 경고 N → 재점검 M」을 표에서 묶기 위한 것.
//   · 행동 약속(유료 알림 의향·동료에게 보내기)은 클릭만 센다 — 결제·연락처를 받지 않는다.
//   · 기록 실패(표 미적용 등)는 조용히 넘긴다 — 측정이 원장 작업을 막지 않는다.
// 레포의 기존 계측(lib/leave-analytics.ts = Vercel Web Analytics)은 사업장별 재방문·행 수를 표로 묶어 볼 수 없어 이 표를 따로 둔다.
import { createHmac } from "node:crypto";

import { READ_FAIL_REASONS, type ReadFailReason } from "@/lib/risk-v0/usage-reasons";

export { READ_FAIL_REASONS, readFailReason, type ReadFailReason } from "@/lib/risk-v0/usage-reasons";

export const USAGE_EVENTS = [
  "upload_start", "read_ok", "read_fail", "quality_run", "suggest_view", "save", "export", "revisit",
  "photo_suggest_view", "photo_suggest_add",
  "participation", "share", "intent_paid_alert", "intent_share_peer", "time_survey",
  "landing_view", "step_enter", "step_leave", "first_result"
] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];

/** 서식 종류 = 서식에서 읽은 척도 제안(내장 척도 id) 또는 정해진 낱말 */
export const FORM_KINDS = ["checklist_v1", "three_level_v1", "kosha_3x3_v1", "safeclaw_5x5", "kras_5x4", "chem_4x4", "direct_v1", "custom", "unknown"] as const;
export type FormKind = (typeof FORM_KINDS)[number];

/** 퍼널 단계 이름 — 정해진 낱말만 */
export const FUNNEL_STEPS = ["start", "upload", "binding", "ledger", "quality", "export", "sample_check", "sample_download"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** 로그인 전 견본 체험에서 받는 이벤트 — 원장 쓰기(save·participation·share·revisit 등)는 없다 */
export const ANONYMOUS_EVENTS: readonly UsageEvent[] = [
  "landing_view", "step_enter", "step_leave", "first_result", "upload_start", "read_ok", "read_fail", "quality_run", "export",
  "intent_paid_alert", "intent_share_peer", "time_survey"
];

/** 「지난 위험성평가 작성에 몇 시간?」 구간 */
export const TIME_BANDS = ["0_1", "1_3", "3_8", "8_plus", "unknown"] as const;
export type TimeBand = (typeof TIME_BANDS)[number];

export type UsageRecord = {
  event: UsageEvent;
  form_kind: FormKind | null;
  row_count: number | null;
  duration_ms: number | null;
  warning_count: number | null;
  reason: ReadFailReason | null;
  person_count: number | null;
  time_band: TimeBand | null;
  step: FunnelStep | null;
  click_count: number | null;
};

/** 로그인 행은 사업장·계정 해시, 견본 체험 행은 익명 세션 해시만 */
export type UsageRow = UsageRecord & {
  site_hash: string | null;
  account_hash: string | null;
  cycle_hash: string | null;
  session_hash: string | null;
  sample_mode: boolean;
};

function pick<T extends string>(list: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : null;
}

function bounded(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

/** 브라우저가 보낸 몸통 → 기록 한 줄. 이벤트가 목록 밖이면 null. 그 밖의 칸은 모르면 비운다(버린다) */
export function parseUsageEvent(body: Record<string, unknown>): UsageRecord | null {
  const event = pick(USAGE_EVENTS, body.event);
  if (!event) return null;
  return {
    event,
    form_kind: pick(FORM_KINDS, body.formKind),
    row_count: bounded(body.rowCount, 100_000),
    duration_ms: bounded(typeof body.durationMs === "number" ? Math.round(body.durationMs) : body.durationMs, 3_600_000),
    warning_count: bounded(body.warningCount, 100_000),
    reason: event === "read_fail" ? (pick(READ_FAIL_REASONS, body.reason) ?? "other") : null,
    person_count: event === "participation" || event === "share" ? bounded(body.personCount, 100_000) : null,
    time_band: event === "time_survey" ? (pick(TIME_BANDS, body.timeBand) ?? "unknown") : null,
    step: event === "step_enter" || event === "step_leave" ? pick(FUNNEL_STEPS, body.step) : null,
    click_count: event === "first_result" ? bounded(body.clickCount, 10_000) : null
  };
}

/** 키 HMAC-SHA256 앞 32자. 종류(kind)를 섞어 사업장·계정·회차 해시가 서로 겹치지 않게 한다 */
export function keyedHash(key: string, kind: string, ...parts: string[]): string {
  return createHmac("sha256", key).update([kind, ...parts].join("\0")).digest("hex").slice(0, 32);
}

/** 사업장 해시 — 같은 사업장은 같은 값(재방문), 키 없이는 되돌릴 수 없다 */
export function siteHash(key: string, organizationId: string, siteId: string): string {
  return keyedHash(key, "site", organizationId, siteId);
}

export type UsageContext = { userId: string; scope: { organizationId: string; siteId: string }; cycleId: string | null; sessionId?: string | null };
export type UsageSink = { insert(row: UsageRow): Promise<void> };
export type UsageRecorder = {
  record(context: UsageContext, row: UsageRecord): Promise<void>;
  recordAnonymous(sessionId: string, row: UsageRecord): Promise<void>;
};

/** 브라우저가 만든 무작위 세션 id(32자 16진수)만 받는다 — 사람·기기를 가리키는 값이 아니다 */
export function sessionIdOf(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{32}$/u.test(value) ? value : null;
}

/** 키가 없으면 null(기록 안 함). 저장 실패는 삼킨다 */
export function usageRecorder(sink: UsageSink, key: string | undefined): UsageRecorder | null {
  if (!key || key.length < 16) return null;
  return {
    async record({ userId, scope, cycleId, sessionId }, row) {
      await sink
        .insert({
          ...row,
          site_hash: siteHash(key, scope.organizationId, scope.siteId),
          account_hash: keyedHash(key, "account", userId),
          cycle_hash: cycleId ? keyedHash(key, "cycle", cycleId) : null,
          session_hash: sessionIdOf(sessionId) ? keyedHash(key, "session", sessionId as string) : null,
          sample_mode: false
        })
        .catch(() => undefined);
    },
    async recordAnonymous(sessionId, row) {
      await sink
        .insert({ ...row, site_hash: null, account_hash: null, cycle_hash: null, session_hash: keyedHash(key, "session", sessionId), sample_mode: true })
        .catch(() => undefined);
    }
  };
}

/** POST /api/risk-v0/usage (로그인 없음) — 견본 체험 퍼널. 허용 이벤트·세션 id 형식만 받고, 측정 미설정이어도 202 */
export async function handleAnonymousUsage(body: Record<string, unknown>, usage: UsageRecorder | null): Promise<{ status: number; body: Record<string, unknown> }> {
  const row = parseUsageEvent(body);
  const sessionId = sessionIdOf(body.sessionId);
  if (!row || !ANONYMOUS_EVENTS.includes(row.event) || !sessionId) return { status: 400, body: { ok: false, code: "BAD_INPUT" } };
  if (usage) await usage.recordAnonymous(sessionId, row);
  return { status: 202, body: { ok: true } };
}

type InsertClient = { from(table: string): { insert(row: unknown): PromiseLike<{ error: unknown }> } };

/** service role 클라이언트로 022 표에 한 줄. 오류는 던지지 않고 버린다 */
export function supabaseUsageSink(client: InsertClient): UsageSink {
  return {
    async insert(row) {
      await client.from("ra_usage_events").insert(row);
    }
  };
}

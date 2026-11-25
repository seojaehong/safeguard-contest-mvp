// 위험성평가 원장 사용 측정(022 ra_usage_events) — 개인정보가 들어갈 수 없는 모양으로만 받는다.
//   · 이벤트·서식 종류·실패 이유는 정해진 낱말 목록 밖이면 버린다(임의 문자열 없음 — 오류 메시지·파일 이름이 셀 값을 품을 수 있다).
//   · 숫자는 행 수·소요 ms·경고 수 셋뿐, 범위 밖이면 버린다.
//   · 사업장은 서버 비밀 키(RISK_USAGE_HASH_KEY) HMAC 32자로만 남긴다. 키가 없으면 기록하지 않는다.
//   · 기록 실패(표 미적용 등)는 조용히 넘긴다 — 측정이 원장 작업을 막지 않는다.
// 레포의 기존 계측(lib/leave-analytics.ts = Vercel Web Analytics)은 사업장별 재방문·행 수를 표로 묶어 볼 수 없어 이 표를 따로 둔다.
import { createHmac } from "node:crypto";

export const USAGE_EVENTS = ["upload_start", "read_ok", "read_fail", "quality_run", "suggest_view", "save", "export", "revisit"] as const;
export type UsageEvent = (typeof USAGE_EVENTS)[number];

/** 서식 종류 = 서식에서 읽은 척도 제안(내장 척도 id) 또는 정해진 낱말 */
export const FORM_KINDS = ["checklist_v1", "three_level_v1", "kosha_3x3_v1", "safeclaw_5x5", "kras_5x4", "direct_v1", "custom", "unknown"] as const;
export type FormKind = (typeof FORM_KINDS)[number];

/** 판독 실패 이유 코드 */
export const READ_FAIL_REASONS = ["not_xlsx", "upload_failed", "unreadable", "no_table", "too_large", "login", "server", "other"] as const;
export type ReadFailReason = (typeof READ_FAIL_REASONS)[number];

export type UsageRecord = {
  event: UsageEvent;
  form_kind: FormKind | null;
  row_count: number | null;
  duration_ms: number | null;
  warning_count: number | null;
  reason: ReadFailReason | null;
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
    reason: event === "read_fail" ? (pick(READ_FAIL_REASONS, body.reason) ?? "other") : null
  };
}

/** 사업장 해시 — 비밀 키 HMAC-SHA256 앞 32자. 같은 사업장은 같은 값(재방문), 키 없이는 되돌릴 수 없다 */
export function siteHash(key: string, organizationId: string, siteId: string): string {
  return createHmac("sha256", key).update(`${organizationId}\0${siteId}`).digest("hex").slice(0, 32);
}

export type UsageSink = { insert(row: UsageRecord & { site_hash: string }): Promise<void> };
export type UsageRecorder = { record(scope: { organizationId: string; siteId: string }, row: UsageRecord): Promise<void> };

/** 키가 없으면 null(기록 안 함). 저장 실패는 삼킨다 */
export function usageRecorder(sink: UsageSink, key: string | undefined): UsageRecorder | null {
  if (!key || key.length < 16) return null;
  return {
    async record(scope, row) {
      await sink.insert({ ...row, site_hash: siteHash(key, scope.organizationId, scope.siteId) }).catch(() => undefined);
    }
  };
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

/** 화면이 잡은 오류 코드 → 이유 코드(메시지는 보지 않는다) */
export function readFailReason(code: string | undefined, status?: number): ReadFailReason {
  if (code === "XLSX_ONLY" || status === 415) return "not_xlsx";
  if (code === "PUT_FAILED") return "upload_failed";
  if (code === "LOGIN_REQUIRED" || status === 401) return "login";
  if (code === "BODY_TOO_LARGE" || code === "TOO_LARGE" || status === 413) return "too_large";
  if (code === "NO_TABLE" || code === "NO_SHEET") return "no_table";
  if (code === "WORKER_FAILED" || code === "PARSE_FAILED" || code === "BAD_WORKBOOK" || status === 422) return "unreadable";
  if (status !== undefined && status >= 500) return "server";
  return "other";
}

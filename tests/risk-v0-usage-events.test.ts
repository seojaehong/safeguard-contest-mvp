// 사용 측정(022) — 개인정보가 들어갈 수 없는 모양: 정해진 낱말·숫자만, 사업장은 키 HMAC, 기록 실패는 조용히.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import type { LedgerService } from "@/lib/risk-v0/ledger-service";
import { parseUsageEvent, READ_FAIL_REASONS, readFailReason, siteHash, usageRecorder, type UsageRecord } from "@/lib/risk-v0/usage-events";
import { READ_FAIL_NEXT } from "@/lib/risk-v0/usage-reasons";

const KEY = "k".repeat(32);
const SCOPE = { organizationId: "org-1", siteId: "site-1" };

describe("사용 측정 모양", () => {
  it("이벤트는 목록 안만, 그 밖 칸은 정해진 낱말·범위 안 숫자만 남는다", () => {
    expect(parseUsageEvent({ event: "drop table" })).toBeNull();
    const row = parseUsageEvent({ event: "read_ok", formKind: "kras_5x4", rowCount: 200, durationMs: 1234.6, warningCount: 3, fileName: "홍길동_900101-1234567.xlsx", message: "셀 A3 홍길동", reason: "not_xlsx" });
    expect(row).toEqual({ event: "read_ok", form_kind: "kras_5x4", row_count: 200, duration_ms: 1235, warning_count: 3, reason: null });
    expect(parseUsageEvent({ event: "read_ok", formKind: "홍길동", rowCount: -1, durationMs: "5", warningCount: 1.5 })).toEqual({ event: "read_ok", form_kind: null, row_count: null, duration_ms: null, warning_count: null, reason: null });
    // 실패 이유는 코드 목록만 — 메시지 글은 「other」
    expect(parseUsageEvent({ event: "read_fail", reason: "셀 B4 「김철수」를 읽지 못함" })?.reason).toBe("other");
    expect(parseUsageEvent({ event: "read_fail", reason: "not_xlsx" })?.reason).toBe("not_xlsx");
    expect(readFailReason("XLSX_ONLY")).toBe("not_xlsx");
    expect(readFailReason(undefined, 502)).toBe("server");
  });

  it("판독 실패 이유마다 다음 할 일 문구가 있다(금지어·AI 주어 없음)", () => {
    for (const reason of READ_FAIL_REASONS) {
      expect(READ_FAIL_NEXT[reason].length).toBeGreaterThan(10);
      expect(READ_FAIL_NEXT[reason]).not.toMatch(/적법|확률|노무사|AI/u);
    }
  });

  it("사업장은 키 HMAC 32자 — 원래 id 가 들어 있지 않고, 같은 사업장은 같은 값", () => {
    const a = siteHash(KEY, "org-1", "site-1");
    expect(a).toMatch(/^[0-9a-f]{32}$/u);
    expect(a).toBe(siteHash(KEY, "org-1", "site-1"));
    expect(a).not.toBe(siteHash(KEY, "org-1", "site-2"));
    expect(a).not.toBe(siteHash("x".repeat(32), "org-1", "site-1"));
  });

  it("키가 없으면 기록하지 않고, 저장 실패(표 미적용)는 던지지 않는다", async () => {
    const sink = { insert: async () => Promise.reject(new Error("relation ra_usage_events does not exist")) };
    expect(usageRecorder(sink, undefined)).toBeNull();
    expect(usageRecorder(sink, "short")).toBeNull();
    await expect(usageRecorder(sink, KEY)!.record(SCOPE, parseUsageEvent({ event: "save" })!)).resolves.toBeUndefined();
  });

  it("POST usage — 내 범위 확인 뒤 기록, 모르는 이벤트 400, 측정 미설정이어도 202", async () => {
    const rows: (UsageRecord & { site_hash: string })[] = [];
    const checked: unknown[] = [];
    const service = { listCycles: async (_u: string, scope: unknown) => (checked.push(scope), { cycles: [] }) } as unknown as LedgerService;
    const req = (body: unknown) => ({ method: "POST", segments: ["usage"], query: new URLSearchParams(), body });
    const usage = usageRecorder({ insert: async (r) => void rows.push(r) }, KEY);
    expect((await handleLedgerApi(service, "u", req({ ...SCOPE, event: "export", durationMs: 900 }), { usage })).status).toBe(202);
    expect(checked).toEqual([SCOPE]);
    expect(rows).toEqual([{ event: "export", form_kind: null, row_count: null, duration_ms: 900, warning_count: null, reason: null, site_hash: siteHash(KEY, "org-1", "site-1") }]);
    expect(JSON.stringify(rows)).not.toContain("site-1");
    expect((await handleLedgerApi(service, "u", req({ ...SCOPE, event: "nope" }), { usage })).status).toBe(400);
    expect((await handleLedgerApi(service, "u", req({ ...SCOPE, event: "save" }), {})).status).toBe(202);
  });

  it("022 마이그레이션: 서비스 롤 전용(RLS 켬·정책 없음·anon/authenticated 권한 회수), 글 칸은 낱말 형식 검사", () => {
    const sql = readFileSync("supabase/migrations/022_risk_usage_events.sql", "utf8");
    expect(sql).toMatch(/alter table ra_usage_events enable row level security;/u);
    expect(sql).toMatch(/revoke all on ra_usage_events from anon, authenticated;/u);
    expect(sql).not.toMatch(/create policy/iu);
    expect(sql).toMatch(/site_hash ~ '\^\[0-9a-f\]\{32\}\$'/u);
    // 원문·이름·사용자 id 칸이 없다
    expect(sql).not.toMatch(/\b(user_id|organization_id|site_id|file_name|message|raw|name)\b\s+(text|uuid)/u);
  });
});

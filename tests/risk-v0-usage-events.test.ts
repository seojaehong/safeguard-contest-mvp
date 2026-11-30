// 사용 측정(022) — 개인정보가 들어갈 수 없는 모양: 정해진 낱말·숫자만, 사업장은 키 HMAC, 기록 실패는 조용히.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import type { LedgerService } from "@/lib/risk-v0/ledger-service";
import { handleAnonymousUsage, keyedHash, parseUsageEvent, READ_FAIL_REASONS, readFailReason, siteHash, usageRecorder, type UsageRow } from "@/lib/risk-v0/usage-events";
import { READ_FAIL_NEXT } from "@/lib/risk-v0/usage-reasons";

const KEY = "k".repeat(32);
const SCOPE = { organizationId: "org-1", siteId: "site-1" };

describe("사용 측정 모양", () => {
  it("이벤트는 목록 안만, 그 밖 칸은 정해진 낱말·범위 안 숫자만 남는다", () => {
    expect(parseUsageEvent({ event: "drop table" })).toBeNull();
    const row = parseUsageEvent({ event: "read_ok", formKind: "kras_5x4", rowCount: 200, durationMs: 1234.6, warningCount: 3, fileName: "홍길동_900101-1234567.xlsx", message: "셀 A3 홍길동", reason: "not_xlsx" });
    expect(row).toEqual({ event: "read_ok", form_kind: "kras_5x4", row_count: 200, duration_ms: 1235, warning_count: 3, reason: null, person_count: null, time_band: null, step: null, click_count: null });
    expect(parseUsageEvent({ event: "read_ok", formKind: "홍길동", rowCount: -1, durationMs: "5", warningCount: 1.5 })).toEqual({ event: "read_ok", form_kind: null, row_count: null, duration_ms: null, warning_count: null, reason: null, person_count: null, time_band: null, step: null, click_count: null });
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
    await expect(usageRecorder(sink, KEY)!.record({ userId: "u", scope: SCOPE, cycleId: null }, parseUsageEvent({ event: "save" })!)).resolves.toBeUndefined();
  });

  it("POST usage — 내 범위 확인 뒤 기록, 모르는 이벤트 400, 측정 미설정이어도 202", async () => {
    const rows: UsageRow[] = [];
    const checked: unknown[] = [];
    const service = { listCycles: async (_u: string, scope: unknown) => (checked.push(scope), { cycles: [] }) } as unknown as LedgerService;
    const req = (body: unknown) => ({ method: "POST", segments: ["usage"], query: new URLSearchParams(), body });
    const usage = usageRecorder({ insert: async (r) => void rows.push(r) }, KEY);
    expect((await handleLedgerApi(service, "u", req({ ...SCOPE, event: "export", durationMs: 900 }), { usage })).status).toBe(202);
    expect(checked).toEqual([SCOPE]);
    expect(rows).toEqual([{ event: "export", form_kind: null, row_count: null, duration_ms: 900, warning_count: null, reason: null, person_count: null, time_band: null, step: null, click_count: null, site_hash: siteHash(KEY, "org-1", "site-1"), account_hash: keyedHash(KEY, "account", "u"), cycle_hash: null, session_hash: null, sample_mode: false }]);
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

  it("보강: 참여·공유 인원 수(숫자만)·행동 약속 2종·작성 시간 구간·계정 해시·같은 원장(회차) 해시", async () => {
    expect(parseUsageEvent({ event: "participation", personCount: 12, names: "홍길동" })).toMatchObject({ event: "participation", person_count: 12 });
    expect(parseUsageEvent({ event: "share", personCount: 30 })?.person_count).toBe(30);
    expect(parseUsageEvent({ event: "intent_paid_alert", email: "a@b.c" })).toEqual({ event: "intent_paid_alert", form_kind: null, row_count: null, duration_ms: null, warning_count: null, reason: null, person_count: null, time_band: null, step: null, click_count: null });
    expect(parseUsageEvent({ event: "intent_share_peer" })?.event).toBe("intent_share_peer");
    expect(parseUsageEvent({ event: "time_survey", timeBand: "3_8" })?.time_band).toBe("3_8");
    expect(parseUsageEvent({ event: "time_survey", timeBand: "세 시간" })?.time_band).toBe("unknown");
    expect(parseUsageEvent({ event: "save", timeBand: "3_8" })?.time_band).toBeNull();

    const rows: UsageRow[] = [];
    const service = { listCycles: async () => ({ cycles: [{ id: "cy-1" }] }) } as unknown as LedgerService;
    const usage = usageRecorder({ insert: async (r) => void rows.push(r) }, KEY);
    const post = (body: unknown) => handleLedgerApi(service, "user-1", { method: "POST", segments: ["usage"], query: new URLSearchParams(), body }, { usage });
    await post({ ...SCOPE, event: "quality_run", cycleId: "cy-1", warningCount: 7 });
    await post({ ...SCOPE, event: "quality_run", cycleId: "cy-1", warningCount: 2 });
    await post({ ...SCOPE, event: "quality_run", cycleId: "남의-회차", warningCount: 1 });
    // 같은 회차 = 같은 해시 → 첫 점검 7 → 재점검 2 를 표에서 묶을 수 있다. 내 회차가 아니면 해시를 남기지 않는다
    expect(rows[0].cycle_hash).toMatch(/^[0-9a-f]{32}$/u);
    expect(rows[1].cycle_hash).toBe(rows[0].cycle_hash);
    expect(rows[2].cycle_hash).toBeNull();
    expect(rows.map((r) => r.warning_count)).toEqual([7, 2, 1]);
    // 계정은 HMAC 만 — 원 아이디는 어디에도 없다
    expect(rows[0].account_hash).toBe(keyedHash(KEY, "account", "user-1"));
    expect(JSON.stringify(rows)).not.toMatch(/user-1|cy-1/u);
  });

  it("022 마이그레이션: 보강 칸(계정·회차 해시, 인원 수, 시간 구간)과 이벤트 목록", () => {
    const sql = readFileSync("supabase/migrations/022_risk_usage_events.sql", "utf8");
    for (const e of ["participation", "share", "intent_paid_alert", "intent_share_peer", "time_survey"]) expect(sql).toContain(`'${e}'`);
    expect(sql).toMatch(/account_hash text check \(account_hash is null or account_hash ~ '\^\[0-9a-f\]\{32\}\$'\)/u);
    expect(sql).toMatch(/cycle_hash text check/u);
    expect(sql).toMatch(/person_count integer check/u);
    expect(sql).toMatch(/time_band text check \(time_band is null or time_band in \('0_1', '1_3', '3_8', '8_plus', 'unknown'\)\)/u);
  });

  it("퍼널: 첫 화면·단계 진입/이탈(정해진 단계 이름)·첫 결과물(ms·클릭 수)", () => {
    expect(parseUsageEvent({ event: "landing_view" })?.event).toBe("landing_view");
    expect(parseUsageEvent({ event: "step_enter", step: "upload" })?.step).toBe("upload");
    expect(parseUsageEvent({ event: "step_leave", step: "<script>" })?.step).toBeNull();
    expect(parseUsageEvent({ event: "first_result", durationMs: 41000, clickCount: 6 })).toMatchObject({ event: "first_result", duration_ms: 41000, click_count: 6 });
    expect(parseUsageEvent({ event: "save", clickCount: 6 })?.click_count).toBeNull();
  });

  it("로그인 전 견본 체험: 익명 세션 해시만(계정·사업장 없음), 허용 이벤트만, 키 없으면 기록 안 함", async () => {
    const rows: UsageRow[] = [];
    const usage = usageRecorder({ insert: async (r) => void rows.push(r) }, KEY);
    const sid = "0123456789abcdef0123456789abcdef";
    expect((await handleAnonymousUsage({ event: "landing_view", sessionId: sid }, usage)).status).toBe(202);
    expect((await handleAnonymousUsage({ event: "first_result", sessionId: sid, durationMs: 30000, clickCount: 4 }, usage)).status).toBe(202);
    // 원장 쓰기 이벤트(save·participation 등)는 익명으로 받지 않는다
    expect((await handleAnonymousUsage({ event: "save", sessionId: sid }, usage)).status).toBe(400);
    // 세션 id 는 무작위 32자 16진수만
    expect((await handleAnonymousUsage({ event: "landing_view", sessionId: "홍길동" }, usage)).status).toBe(400);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ site_hash: null, account_hash: null, cycle_hash: null, sample_mode: true, session_hash: keyedHash(KEY, "session", sid) });
    expect(JSON.stringify(rows)).not.toContain(sid);
    expect((await handleAnonymousUsage({ event: "landing_view", sessionId: sid }, null)).status).toBe(202);
  });

  it("022 마이그레이션: 퍼널 칸(단계·클릭 수·세션 해시·견본 여부), 익명 행은 계정·사업장 해시 없음", () => {
    const sql = readFileSync("supabase/migrations/022_risk_usage_events.sql", "utf8");
    for (const e of ["landing_view", "step_enter", "step_leave", "first_result"]) expect(sql).toContain(`'${e}'`);
    expect(sql).toMatch(/step text check/u);
    expect(sql).toMatch(/click_count integer check/u);
    expect(sql).toMatch(/session_hash text check/u);
    expect(sql).toMatch(/sample_mode boolean not null default false/u);
    expect(sql).toMatch(/sample_mode or \(site_hash is not null and account_hash is not null\)/u);
  });
});

describe("화면 퍼널 시계", () => {
  it("첫 결과물은 한 번만 시간·클릭 수를 준다", async () => {
    const { funnelClock } = await import("@/lib/risk-v0/usage-client");
    const clock = funnelClock();
    clock.click();
    clock.click();
    const first = clock.firstResult();
    expect(first?.clickCount).toBe(2);
    expect(first?.durationMs).toBeGreaterThanOrEqual(0);
    expect(clock.firstResult()).toBeNull();
  });
});

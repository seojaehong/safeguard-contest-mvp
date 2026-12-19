// 사용 측정 보존(023, 261128 결정) — 원래 기록은 30일 뒤 지우고, 개인을 알 수 없는 일별 합계만 남긴다.
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createSupabaseAdminClient: vi.fn() }));

vi.mock("@/lib/supabase-admin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase-admin")>();
  return { ...actual, createSupabaseAdminClient: mocks.createSupabaseAdminClient };
});

const PATH = "/api/risk-v0/usage-retention";

function request(token?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  return new NextRequest(`http://localhost${PATH}`, { headers });
}

function rpcClient(result: { data?: unknown; error?: unknown } | Error) {
  const rpc = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return { data: result.data ?? null, error: result.error ?? null };
  });
  const from = vi.fn(() => {
    throw new Error("경로는 표를 직접 만지지 않는다");
  });
  return { rpc, from };
}

afterEach(() => {
  vi.unstubAllEnvs();
  mocks.createSupabaseAdminClient.mockReset();
});

describe("보존 크론 경로 /api/risk-v0/usage-retention", () => {
  it("CRON_SECRET 이 없으면 501, 틀린 토큰은 401 — 어느 쪽도 DB 를 부르지 않는다", async () => {
    const { GET } = await import("@/app/api/risk-v0/usage-retention/route");
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request("x"))).status).toBe(501);
    vi.stubEnv("CRON_SECRET", "cron-secret");
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request("wrong-secret"))).status).toBe(401);
    expect(mocks.createSupabaseAdminClient).not.toHaveBeenCalled();
  });

  it("서비스 롤 클라이언트가 없으면 503(configured false)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    mocks.createSupabaseAdminClient.mockReturnValue(null);
    const { GET } = await import("@/app/api/risk-v0/usage-retention/route");
    const res = await GET(request("cron-secret"));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, configured: false });
  });

  it("RPC 하나만 부른다 — ra_usage_rollup_and_purge(retain_days 30)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const client = rpcClient({ data: { rolled_days: 2, daily_rows: 5, purged: 40 } });
    mocks.createSupabaseAdminClient.mockReturnValue(client);
    const { GET } = await import("@/app/api/risk-v0/usage-retention/route");
    const res = await GET(request("cron-secret"));
    expect(res.status).toBe(200);
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith("ra_usage_rollup_and_purge", { retain_days: 30 });
    expect(client.from).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ ok: true, configured: true, rolled_days: 2, daily_rows: 5, purged: 40 });
  });

  it("운영 미적용(함수·표 없음)은 503 + 코드만, 오류 문장은 돌려주지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const { GET } = await import("@/app/api/risk-v0/usage-retention/route");
    for (const code of ["PGRST202", "42883", "42P01"]) {
      mocks.createSupabaseAdminClient.mockReturnValue(rpcClient({ error: { code, message: "relation ra_usage_daily 홍길동 does not exist" } }));
      const res = await GET(request("cron-secret"));
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body).toEqual({ ok: false, configured: true, code: "usage_retention_not_migrated" });
      expect(JSON.stringify(body)).not.toMatch(/홍길동|relation/u);
    }
  });

  it("그 밖 오류·예외는 500 + 코드만", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const { GET } = await import("@/app/api/risk-v0/usage-retention/route");
    mocks.createSupabaseAdminClient.mockReturnValue(rpcClient({ error: { code: "57014", message: "canceling statement 김철수" } }));
    let res = await GET(request("cron-secret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, configured: true, code: "usage_retention_failed" });
    mocks.createSupabaseAdminClient.mockReturnValue(rpcClient(new Error("fetch failed 김철수")));
    res = await GET(request("cron-secret"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ ok: false, configured: true, code: "usage_retention_failed" });
  });
});

describe("크론 등록", () => {
  it("vercel.json 에 매일 KST 새벽, 기존 크론과 다른 시각으로 등록", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const entry = config.crons.find((c) => c.path === PATH);
    expect(entry).toBeDefined();
    const [minute, hour, dom, month, dow] = entry!.schedule.split(" ");
    expect([dom, month, dow]).toEqual(["*", "*", "*"]);
    const kstHour = (Number(hour) + 9) % 24;
    expect(kstHour).toBeGreaterThanOrEqual(1);
    expect(kstHour).toBeLessThan(6);
    const others = config.crons.filter((c) => c.path !== PATH).map((c) => c.schedule);
    expect(others).not.toContain(entry!.schedule);
    expect(Number(minute)).toBeGreaterThanOrEqual(0);
  });
});

describe("023 마이그레이션(정적) — 일별 합계·지우기 전 합계·멱등·오늘 제외", () => {
  const sql = readFileSync("supabase/migrations/023_risk_usage_daily.sql", "utf8");
  const table = sql.match(/create table if not exists ra_usage_daily \(([\s\S]*?)\n\);/u)?.[1] ?? "";

  it("합계 표에는 해시·원값 칸이 없다", () => {
    expect(table.length).toBeGreaterThan(50);
    expect(table).not.toMatch(/hash/iu);
    expect(table).not.toMatch(/\b(user_id|organization_id|site_id|session|account|cycle|file_name|message)\b/u);
    expect(table).toMatch(/primary key \(day, event, sample_mode, form_kind, reason, step, time_band\)/u);
    expect(table).toMatch(/form_kind text not null default ''/u);
    for (const col of ["events_count", "row_count_sum", "row_count_n", "duration_ms_sum", "duration_ms_n", "warning_count_sum", "warning_count_n"]) {
      expect(table).toContain(col);
    }
  });

  it("RLS 켜고 anon/authenticated 를 막는다(022 와 같게), 함수 실행은 service_role 만", () => {
    expect(sql).toMatch(/alter table ra_usage_daily enable row level security;/u);
    expect(sql).toMatch(/revoke all on ra_usage_daily from anon, authenticated;/u);
    expect(sql).not.toMatch(/create policy/iu);
    expect(sql).toMatch(/security definer set search_path = public, pg_temp/u);
    expect(sql).toMatch(/revoke all on function ra_usage_rollup_and_purge\(integer\) from public, anon, authenticated;/u);
    expect(sql).toMatch(/grant execute on function ra_usage_rollup_and_purge\(integer\) to service_role;/u);
  });

  it("KST 날짜로 묶고, 오늘(KST)은 집계하지 않으며, 지우는 날짜는 합계에 있어야 한다", () => {
    expect(sql).toMatch(/at time zone 'Asia\/Seoul'/u);
    expect(sql).toMatch(/pg_advisory_xact_lock/u);
    // 재집계는 덮어쓰기(두 번 돌려도 두 배가 되지 않는다)
    expect(sql).toMatch(/on conflict \(day, event, sample_mode, form_kind, reason, step, time_band\) do update set/u);
    expect(sql).toMatch(/events_count = excluded\.events_count/u);
    // 지우기 조건 안에 합계 존재 검사
    const del = sql.match(/delete from ra_usage_events[\s\S]*?;/u)?.[0] ?? "";
    expect(del).toMatch(/exists \(select 1 from ra_usage_daily/u);
    expect(sql).toMatch(/retain_days is null or retain_days < 1/u);
    expect(sql).toMatch(/drop function if exists ra_usage_rollup_and_purge\(integer\);/u);
    expect(sql).toMatch(/drop table if exists ra_usage_daily;/u);
  });
});

describe("처리방침", () => {
  it("이용 기록 30일 삭제·일별 통계만 보관 문구", () => {
    const page = readFileSync("app/privacy/page.tsx", "utf8");
    expect(page).toContain('"가명 처리한 기능 이용 기록", "30일 뒤 삭제하고 개인을 알아볼 수 없게 집계한 일별 통계만 보관"');
  });
});

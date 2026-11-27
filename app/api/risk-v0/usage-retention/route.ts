// 위험성평가 원장 사용 측정 보존 — Vercel cron 이 매일 호출한다(vercel.json).
// 지난 날짜를 일별 합계(ra_usage_daily)로 옮기고, 30일이 지난 원 기록(ra_usage_events)을 지운다(261128 결정, 023).
// 일은 DB 함수 하나가 한 트랜잭션으로 한다. 이 경로는 그 RPC 하나만 부른다.

import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

const RETAIN_DAYS = 30;
// 023 이 운영에 아직 없을 때: 함수 없음(PostgREST·Postgres) 또는 표 없음.
const NOT_MIGRATED_CODES = new Set(["PGRST202", "42883", "42P01"]);

type RpcClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = Buffer.from(request.headers.get("authorization") || "", "utf8");
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  return header.length === expected.length && timingSafeEqual(header, expected);
}

function counts(data: unknown): { rolled_days: number; daily_rows: number; purged: number } {
  const row = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return { rolled_days: num(row.rolled_days), daily_rows: num(row.daily_rows), purged: num(row.purged) };
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    if (!process.env.CRON_SECRET?.trim()) {
      return NextResponse.json({ ok: false, message: "CRON_SECRET이 설정되지 않았습니다." }, { status: 501 });
    }
    return NextResponse.json({ ok: false, message: "인증되지 않은 요청입니다." }, { status: 401 });
  }

  const client = createSupabaseAdminClient();
  if (!client) {
    return NextResponse.json({ ok: false, configured: false, message: "Supabase 저장소가 아직 설정되지 않았습니다." }, { status: 503 });
  }

  try {
    const { data, error } = await (client as unknown as RpcClient).rpc("ra_usage_rollup_and_purge", { retain_days: RETAIN_DAYS });
    if (error) {
      const code = typeof error.code === "string" ? error.code : "";
      console.error("usage retention rpc failed", { code });
      if (NOT_MIGRATED_CODES.has(code)) {
        return NextResponse.json({ ok: false, configured: true, code: "usage_retention_not_migrated" }, { status: 503 });
      }
      return NextResponse.json({ ok: false, configured: true, code: "usage_retention_failed" }, { status: 500 });
    }
    return NextResponse.json({ ok: true, configured: true, ...counts(data) }, { status: 200 });
  } catch {
    console.error("usage retention rpc threw");
    return NextResponse.json({ ok: false, configured: true, code: "usage_retention_failed" }, { status: 500 });
  }
}

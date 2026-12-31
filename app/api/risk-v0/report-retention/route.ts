// 위험 제보 보존 — Vercel cron 이 매일 호출한다(vercel.json).
// 반영하지 않기로 한 지 1년이 지난 제보와, 회차 보존 기한(3년)이 지난 제보를 지운다(261222 결정, 031). 일은 DB 함수 하나가 한다.

import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

// 031 이 운영에 아직 없을 때: 함수 없음(PostgREST·Postgres) 또는 표 없음.
const NOT_MIGRATED_CODES = new Set(["PGRST202", "42883", "42P01"]);

type RpcClient = {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const header = Buffer.from(request.headers.get("authorization") || "", "utf8");
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  return header.length === expected.length && timingSafeEqual(header, expected);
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
    const { data, error } = await (client as unknown as RpcClient).rpc("ra_purge_worker_reports");
    if (error) {
      const code = typeof error.code === "string" ? error.code : "";
      console.error("report retention rpc failed", { code });
      if (NOT_MIGRATED_CODES.has(code)) {
        return NextResponse.json({ ok: false, configured: true, code: "report_retention_not_migrated" }, { status: 503 });
      }
      return NextResponse.json({ ok: false, configured: true, code: "report_retention_failed" }, { status: 500 });
    }
    return NextResponse.json({ ok: true, configured: true, purged: typeof data === "number" ? data : 0 }, { status: 200 });
  } catch {
    console.error("report retention rpc threw");
    return NextResponse.json({ ok: false, configured: true, code: "report_retention_failed" }, { status: 500 });
  }
}

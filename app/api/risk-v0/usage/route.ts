// 로그인 전 견본 체험 퍼널 측정(022) — 로그인 없이 받는다. 정해진 이벤트·낱말·숫자와 무작위 세션 id 만(lib/risk-v0/usage-events).
// 기능 플래그 SAFECLAW_RISK_LEDGER_ENABLED=true 일 때만 열린다. 측정 키·표가 없으면 아무것도 쓰지 않고 202.
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";
import { handleAnonymousUsage, supabaseUsageSink, usageRecorder } from "@/lib/risk-v0/usage-events";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!riskLedgerEnabled(process.env)) return NextResponse.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
  const text = await request.text();
  if (text.length > 2048) return NextResponse.json({ ok: false, code: "BODY_TOO_LARGE" }, { status: 413 });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, code: "BAD_JSON" }, { status: 400 });
  }
  const client = createSupabaseAdminClient();
  const usage = client ? usageRecorder(supabaseUsageSink(client as unknown as Parameters<typeof supabaseUsageSink>[0]), process.env.RISK_USAGE_HASH_KEY) : null;
  const result = await handleAnonymousUsage(body, usage);
  return NextResponse.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}

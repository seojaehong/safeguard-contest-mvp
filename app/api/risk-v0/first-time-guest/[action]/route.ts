import { createHash } from "node:crypto";
import { enforceRequestBodyBudget } from "@/lib/mcp-work-budget";
import { GUEST_MAX_BODY_BYTES, handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

function json(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  if (!riskLedgerEnabled(process.env) || process.env.SAFECLAW_FIRST_TIME_GUEST !== "true") {
    return json(404, { ok: false, code: "NOT_FOUND" });
  }
  const limited = await enforceRequestBodyBudget(request, GUEST_MAX_BODY_BYTES, {
    code: "BODY_TOO_LARGE", error: "요청 본문이 너무 큽니다."
  });
  if (!limited.ok) return json(413, { ok: false, code: "BODY_TOO_LARGE" });
  let body: unknown;
  try {
    body = await limited.request.json();
  } catch {
    return json(400, { ok: false, code: "BAD_JSON" });
  }
  const ip = request.headers.get("x-real-ip")?.trim()
    || request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim()
    || request.headers.get("x-forwarded-for")?.split(",")[0].trim()
    || "unknown";
  const clientKey = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  const { action } = await context.params;
  const client = createSupabaseAdminClient();
  const result = await handleGuestFirstTime({ method: request.method, action, body, clientKey }, {
    enabled: true, allIndustries: process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true",
    hazards: client ? supabaseHazardSuggestionReader(client) : undefined
  });
  return json(result.status, result.body);
}

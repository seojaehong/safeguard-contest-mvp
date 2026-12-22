import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkPublicRateLimit, publicRateLimitResponse } from "@/lib/public-distributed-rate-limit";
import { enforcePublicJsonRequestBodyBudget, PUBLIC_SHARE_ACK_REQUEST_MAX_BYTES } from "@/lib/public-work-budget";
import { createRateLimiter } from "@/lib/rate-limit";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import { workerReports } from "@/lib/risk-v0/worker-reports";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { isRecord } from "@/lib/workspace-api";

export const dynamic = "force-dynamic";

const windowMs = 60_000;
function limits(limit: number) {
  return { limit, caller: createRateLimiter({ limit, windowMs }), token: createRateLimiter({ limit, windowMs }) };
}
const reads = limits(60);
const writes = limits(20);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function handle(req: NextRequest, ctx: { params: Promise<{ token: string; action?: string[] }> }) {
  if (!riskLedgerEnabled(process.env)) return json({ code: "NOT_FOUND" }, 404);
  const { token, action = [] } = await ctx.params;
  if (action.length > 1) return json({ code: "NOT_FOUND" }, 404);
  const write = req.method === "POST" && action[0] !== "mine";
  const budget = write ? writes : reads;
  for (const axis of ["caller", "token"] as const) {
    const decision = await checkPublicRateLimit({
      request: req, namespace: `worker-report-${write ? "write" : "read"}-${axis}`,
      identifier: axis === "caller" ? undefined : createHash("sha256").update(token).digest("hex"),
      limit: budget.limit, windowMs, instanceLimiter: budget[axis], requireDistributedInProduction: true
    });
    const limited = publicRateLimitResponse(decision);
    if (limited) return limited;
  }
  let body: unknown = { reportId: req.nextUrl.searchParams.get("reportId") };
  if (req.method === "POST") {
    const input = await enforcePublicJsonRequestBodyBudget(req, PUBLIC_SHARE_ACK_REQUEST_MAX_BYTES, "입력 내용이 너무 깁니다.");
    if (!input.ok) return input.response.status === 413
      ? json({ code: "BAD_INPUT", message: "입력 내용이 너무 깁니다." }, 400) : input.response;
    try {
      body = await input.request.json();
    } catch {
      return json({ code: "BAD_JSON" }, 400);
    }
  }
  if (!isRecord(body)) return json({ code: "BAD_INPUT" }, 400);
  const client = createSupabaseAdminClient();
  if (!client) return json({ code: "UNCONFIGURED" }, 503);
  try {
    const route = [req.method, ...action].join(" ");
    const result = await workerReports(client).participate(token, route, body, req.headers.get("x-report-receipt") ?? "");
    return json(result, route === "POST reports" ? 201 : 200);
  } catch (error) {
    if (error instanceof LedgerServiceError) return json({
      code: error.code, message: error.message,
      ...(error.code === "REPORT_CONTENT_CHANGED" && { reportId: error.details?.reportId })
    }, error.status);
    console.error("Worker report request failed", { name: (error as Error).name });
    return json({ code: "INTERNAL", message: "요청을 처리하지 못했습니다." }, 500);
  }
}

export const GET = handle;
export const POST = handle;

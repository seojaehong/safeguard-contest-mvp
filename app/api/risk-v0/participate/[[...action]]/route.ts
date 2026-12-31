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

// The link token arrives once, in the body of POST session. Every other request
// carries only this cookie, so no participation URL or log line holds a credential.
const sessionCookie = "safeclaw-participate";
const cookiePath = "/api/risk-v0/participate";
const windowMs = 60_000;
function limits(limit: number) {
  return { limit, caller: createRateLimiter({ limit, windowMs }), token: createRateLimiter({ limit, windowMs }) };
}
// Opening the page has its own budget. A crew scanning one code at the start of a shift must not use up the reports.
const budgets = { read: limits(60), write: limits(20), open: limits(60) };

// Anything else, including the retired /{token} addresses, does not exist. Say so before reading a session.
const routes = new Set(["GET", "POST session", "POST reports", "GET mine", "POST mine", "POST responses"]);

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function handle(req: NextRequest, ctx: { params: Promise<{ action?: string[] }> }) {
  if (!riskLedgerEnabled(process.env)) return json({ code: "NOT_FOUND" }, 404);
  const { action = [] } = await ctx.params;
  const route = [req.method, ...action].join(" ");
  if (!routes.has(route)) return json({ code: "NOT_FOUND" }, 404);
  const opening = route === "POST session";
  if (opening) {
    const origin = req.headers.get("origin");
    const referer = req.headers.get("referer");
    const source = origin ?? (referer && URL.canParse(referer) ? new URL(referer).origin : null);
    if (source !== req.nextUrl.origin) return json({ code: "FORBIDDEN" }, 403);
    const mediaType = req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (mediaType !== "application/json") return json({ code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }
  const kind = opening ? "open" : req.method === "POST" && action[0] !== "mine" ? "write" : "read";
  const budget = budgets[kind];
  const limited = async (axis: "caller" | "token", identifier?: string) => publicRateLimitResponse(await checkPublicRateLimit({
    request: req, namespace: `worker-report-${kind}-${axis}`, identifier,
    limit: budget.limit, windowMs, instanceLimiter: budget[axis], requireDistributedInProduction: true
  }));
  const busy = await limited("caller");
  if (busy) return busy;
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
    const reports = workerReports(client);
    const link = opening ? await reports.linkOfToken(body.token)
      : await reports.linkOfSession(req.cookies.get(sessionCookie)?.value ?? "");
    // Tabs for two workplaces share one cookie. Each tab names its link so the other renews instead of misdirecting.
    if (!opening && req.headers.get("x-report-link") !== link.id) {
      return json({ code: "SESSION_REQUIRED", message: "참여 링크를 다시 열어 주세요." }, 401);
    }
    // Everyone who shares a link shares its budget. A new session does not reset it.
    const full = await limited("token", link.id);
    if (full) return full;
    if (opening) {
      const { session, expiresAt } = await reports.openSession(link);
      const response = json({ linkId: link.id, expiresAt }, 201);
      response.cookies.set(sessionCookie, session, {
        path: cookiePath, httpOnly: true, sameSite: "strict", secure: true,
        maxAge: Math.max(1, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000))
      });
      return response;
    }
    const result = await reports.participate(link, route, body, req.headers.get("x-report-receipt") ?? "");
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

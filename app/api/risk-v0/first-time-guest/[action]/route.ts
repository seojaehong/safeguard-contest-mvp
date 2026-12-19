import { createHash } from "node:crypto";
import { getClientIp } from "@/lib/api-guard";
import {
  acquirePublicConcurrencyLease, applyPublicRateLimitHeader, checkPublicRateLimit, publicRateLimitResponse
} from "@/lib/public-distributed-rate-limit";
import { enforcePublicJsonRequestBodyBudget } from "@/lib/public-work-budget";
import { createConcurrencyGuard, createRateLimiter } from "@/lib/rate-limit";
import { GUEST_MAX_BODY_BYTES, handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { checkProposalLimit, PROPOSAL_LIMIT_MESSAGE } from "@/lib/risk-v0/proposal-limit";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const namespace = "risk-first-time-guest";
const ratePolicy = { limit: 60, windowMs: 10 * 60_000 };
const instanceLimiter = createRateLimiter(ratePolicy);
const concurrency = 4;
const instanceGuard = createConcurrencyGuard(concurrency);

function enabled() {
  return riskLedgerEnabled(process.env) && process.env.SAFECLAW_FIRST_TIME_GUEST === "true";
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

function unsupported(request: Request) {
  const response = enabled()
    ? json(405, { ok: false, code: "METHOD_NOT_ALLOWED" }, { Allow: "POST" })
    : json(404, { ok: false, code: "NOT_FOUND" });
  return request.method === "HEAD" ? new Response(null, response) : response;
}

export { unsupported as GET, unsupported as HEAD, unsupported as PUT, unsupported as PATCH, unsupported as DELETE, unsupported as OPTIONS };

type Context = { params: Promise<{ action: string }> };

async function handlePost(request: Request, context: Context, ip: string) {
  const budget = await enforcePublicJsonRequestBodyBudget(request, GUEST_MAX_BODY_BYTES, "요청 본문이 너무 큽니다.");
  if (!budget.ok) {
    if (budget.response.status === 413) return json(413, { ok: false, code: "BODY_TOO_LARGE" });
    return json(budget.response.status, { ok: false, code: "BODY_NOT_RECEIVED", message: "요청을 다 받지 못했어요. 잠시 뒤에 다시 시도해 주세요." });
  }
  let body: unknown;
  try {
    body = await budget.request.json();
  } catch {
    return json(400, { ok: false, code: "BAD_JSON" });
  }
  const clientKey = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  const { action } = await context.params;
  if (action === "preview") {
    const limited = await checkProposalLimit({ request, guestHash: clientKey, body });
    if (limited) {
      limited.headers.set("cache-control", "no-store");
      return limited;
    }
  }
  const client = createSupabaseAdminClient();
  const result = await handleGuestFirstTime({ method: request.method, action, body, clientKey }, {
    enabled: true, allIndustries: process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true",
    hazards: client ? supabaseHazardSuggestionReader(client) : undefined
  });
  return json(result.status, result.body);
}

export async function POST(request: Request, context: Context) {
  if (!enabled()) return json(404, { ok: false, code: "NOT_FOUND" });
  const ip = getClientIp(request);
  const decision = await checkPublicRateLimit({
    request, namespace, ...ratePolicy, identifier: ip, instanceLimiter, requireDistributedInProduction: true
  });
  const limited = publicRateLimitResponse(decision, PROPOSAL_LIMIT_MESSAGE);
  if (limited) {
    limited.headers.set("cache-control", "no-store");
    return limited;
  }

  let release: (() => void | Promise<void>) | null;
  try {
    const lease = await acquirePublicConcurrencyLease({
      namespace, concurrency, leaseMs: (maxDuration + 5) * 1000, requireDistributedInProduction: true
    });
    release = lease === undefined ? instanceGuard.tryAcquire() : lease;
  } catch (error) {
    console.error("Guest first-time concurrency admission failed", error);
    release = null;
  }
  if (!release) return applyPublicRateLimitHeader(json(503, {
    ok: false, code: "GUEST_CONCURRENCY_LIMIT", message: "잠시 뒤에 다시 시도해 주세요."
  }, { "retry-after": "1" }), decision);
  try {
    return applyPublicRateLimitHeader(await handlePost(request, context, ip), decision);
  } finally {
    await release();
  }
}

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase-admin";
import { createConcurrencyGuard, createRateLimiter } from "@/lib/rate-limit";
import { acquirePublicConcurrencyLease, checkPublicRateLimit, publicRateLimitResponse } from "@/lib/public-distributed-rate-limit";
import { enforcePublicJsonRequestBodyBudget, PUBLIC_SHARE_ACK_REQUEST_MAX_BYTES } from "@/lib/public-work-budget";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { validateShareLoopAck } from "@/lib/risk-v0/share-loop";
import { acknowledge, publicContent, shareLoopStore } from "@/lib/risk-v0/share-loop-store";

export const dynamic = "force-dynamic";
const windowMs = 60_000;

function policy(namespace: string, limit: number, concurrency: number) {
  return {
    namespace, limit, concurrency, guard: createConcurrencyGuard(concurrency),
    callers: createRateLimiter({ limit: 60, windowMs }),
    tokens: createRateLimiter({ limit, windowMs }),
  };
}
const read = policy("risk-share-read", 60, 16);
const write = policy("risk-share-ack", 20, 8);

function reply(status: number, body: object = { ok: false }) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function handle(request: NextRequest) {
  if (!riskLedgerEnabled(process.env)) return reply(404);
  const reading = request.method === "GET";
  const { namespace, limit, concurrency, guard, callers, tokens } = reading ? read : write;
  const base = { request, windowMs, requireDistributedInProduction: true, instanceFallbackOnOutage: reading };
  const callerLimit = publicRateLimitResponse(await checkPublicRateLimit({
    ...base, namespace: namespace + "-caller", limit: 60, instanceLimiter: callers,
  }));
  if (callerLimit) return callerLimit;
  const token = request.headers.get("x-share-token");
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return reply(404);
  const tokenLimit = publicRateLimitResponse(await checkPublicRateLimit({
    ...base, namespace, identifier: token, limit, instanceLimiter: tokens,
  }));
  if (tokenLimit) return tokenLimit;

  let release: (() => void | Promise<void>) | null;
  try {
    const lease = await acquirePublicConcurrencyLease({
      namespace, concurrency, leaseMs: reading ? 10_000 : 15_000, requireDistributedInProduction: true,
    });
    release = lease === undefined ? guard.tryAcquire() : lease;
  } catch {
    console.error("Risk share concurrency service unavailable");
    release = reading ? guard.tryAcquire() : null;
  }
  if (!release) return reply(503);
  try {
    const client = createSupabaseAdminClient();
    if (!client) return reply(503);
    const store = shareLoopStore(client);
    if (reading) {
      const link = await store.active(token);
      return link ? reply(200, { content: publicContent(link.content) }) : reply(404);
    }
    const budget = await enforcePublicJsonRequestBodyBudget(request, PUBLIC_SHARE_ACK_REQUEST_MAX_BYTES, "Share acknowledgement too large");
    if (!budget.ok) return budget.response;
    const input = validateShareLoopAck(await budget.request.json().catch(() => null));
    if ("errors" in input) return reply(400, input);
    return await acknowledge(store, token, input.value) ? reply(201, { ok: true }) : reply(404);
  } catch (error) {
    console.error("Risk share request failed", { name: (error as Error)?.name });
    return reply(503);
  } finally {
    await release();
  }
}

export const GET = handle;
export const POST = handle;

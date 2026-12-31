import { NextRequest, NextResponse } from "next/server";
import {
  buildPublicSafetyReferenceItem,
  readSafetyReferenceLimit,
  resolveSafetyReferenceVectorSearchState,
  supportsRankedReferenceSearch,
} from "@/lib/safety-reference-catalog";
import { searchSafetyReferences } from "@/lib/safety-reference-catalog-server";
import { createRateLimiter } from "@/lib/rate-limit";
import {
  applyPublicRateLimitHeader,
  checkPublicRateLimit,
  publicRateLimitResponse,
} from "@/lib/public-distributed-rate-limit";
import {
  isOverCharBudget,
  publicWorkBudgetExceeded,
  PUBLIC_SAFETY_REFERENCE_FILTER_MAX_CHARS,
  PUBLIC_SAFETY_REFERENCE_QUERY_MAX_CHARS,
} from "@/lib/public-work-budget";
import {
  acquirePublicSearchWorkLease,
  applyPublicSearchWorkHeaders,
  checkPublicSearchProviderAdmission,
  publicSearchAdmissionErrorResponse,
} from "@/lib/public-search-admission";
import { createSupabaseAdminClient, getWorkspaceUser } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
const MEMBER_CHECK_TIMEOUT_MS = 1_500;
type InFlightSearch = {
  controller: AbortController;
  consumers: number;
  settled: boolean;
  promise: ReturnType<typeof searchSafetyReferences>;
};

const inFlightSearches = new Map<string, InFlightSearch>();

function normalizeSearchValue(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

function isOversizedFilter(value: string | undefined): boolean {
  return value !== undefined
    && isOverCharBudget(value, PUBLIC_SAFETY_REFERENCE_FILTER_MAX_CHARS);
}

function waitForSearch<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

async function searchCoalesced(
  input: Parameters<typeof searchSafetyReferences>[0],
  signal: AbortSignal,
) {
  const key = JSON.stringify(input);
  let entry = inFlightSearches.get(key);
  if (!entry) {
    const controller = new AbortController();
    let createdEntry: InFlightSearch;
    const promise = (async () => {
      const lease = await acquirePublicSearchWorkLease("safety-reference");
      try {
        return await searchSafetyReferences({ ...input, signal: controller.signal });
      } finally {
        await lease.release();
      }
    })().finally(() => {
      createdEntry.settled = true;
      if (inFlightSearches.get(key) === createdEntry) inFlightSearches.delete(key);
    });
    createdEntry = { controller, consumers: 0, settled: false, promise };
    void createdEntry.promise.catch(() => undefined);
    inFlightSearches.set(key, createdEntry);
    entry = createdEntry;
  }

  entry.consumers += 1;
  try {
    return await waitForSearch(entry.promise, signal);
  } finally {
    entry.consumers -= 1;
    if (entry.consumers === 0 && !entry.settled) {
      // 취소한 검색에 다음 요청이 붙지 않게 먼저 뺀다.
      if (inFlightSearches.get(key) === entry) inFlightSearches.delete(key);
      entry.controller.abort(new Error("all safety-reference request consumers disconnected"));
    }
  }
}

/**
 * 임베딩은 유료 외부 호출이다. 이 경로는 로그인 없이 열려 있으므로 벡터 검색이 켜져 있어도
 * 로그인한 회원 요청에만 쓴다. 비로그인·익명 세션·틀린 토큰은 막지 않고 text/ranked 검색으로 답한다.
 * 요청마다 검색 전에 확인을 끝낸다. 겹친 요청은 토큰이 아니라 이 판정이 같을 때만 검색을 함께 쓴다.
 */
async function mayUseVectorSearch(headers: Headers, signal: AbortSignal): Promise<boolean> {
  if (!headers.get("authorization") || !resolveSafetyReferenceVectorSearchState().enabled) return false;
  signal.throwIfAborted();
  const deadline = new AbortController();
  const authSignal = AbortSignal.any([signal, deadline.signal]);
  const timer = setTimeout(() => deadline.abort(), MEMBER_CHECK_TIMEOUT_MS);
  try {
    const client = createSupabaseAdminClient(async (input, init) => {
      try {
        return await fetch(input, { ...init, signal: authSignal });
      } catch {
        // Supabase logs transport errors verbatim. Never pass through request details.
        throw new Error("safety-reference search auth request failed");
      }
    });
    if (!client) return false;
    const user = getWorkspaceUser(client, headers, true, () => {
      if (!authSignal.aborted) console.error("safety-reference search auth SDK error");
    });
    // Bound the wait even if the SDK or its transport ignores the abort.
    return Boolean(await waitForSearch(user, authSignal));
  } catch {
    signal.throwIfAborted();
    console.error(deadline.signal.aborted ? "safety-reference search auth timed out" : "safety-reference search auth failed");
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest) {
  const rateLimit = await checkPublicRateLimit({
    request,
    namespace: "safety-reference-search",
    limit: 30,
    windowMs: 60_000,
    instanceLimiter: limiter,
  });
  const limited = publicRateLimitResponse(rateLimit);
  if (limited) return limited;

  const query = normalizeSearchValue(request.nextUrl.searchParams.get("q") || "");
  const limit = readSafetyReferenceLimit(request.nextUrl.searchParams.get("limit"));
  const itemType = normalizeSearchValue(request.nextUrl.searchParams.get("itemType") || "") || undefined;
  const sourceId = normalizeSearchValue(request.nextUrl.searchParams.get("sourceId") || "") || undefined;
  const riskTag = normalizeSearchValue(request.nextUrl.searchParams.get("riskTag") || "") || undefined;
  const evidenceRoleParam = request.nextUrl.searchParams.get("evidenceRole");
  const evidenceRole = evidenceRoleParam === "direct" || evidenceRoleParam === "supporting"
    ? evidenceRoleParam
    : undefined;

  if (isOverCharBudget(query, PUBLIC_SAFETY_REFERENCE_QUERY_MAX_CHARS)) {
    return applyPublicRateLimitHeader(publicWorkBudgetExceeded(
      "q exceeds the public safety-reference work budget",
      PUBLIC_SAFETY_REFERENCE_QUERY_MAX_CHARS,
    ), rateLimit);
  }
  if ([itemType, sourceId, riskTag].some(isOversizedFilter)) {
    return applyPublicRateLimitHeader(publicWorkBudgetExceeded(
      "filter exceeds the public safety-reference work budget",
      PUBLIC_SAFETY_REFERENCE_FILTER_MAX_CHARS,
    ), rateLimit);
  }

  const providerRateLimit = await checkPublicSearchProviderAdmission(request, "safety-reference");
  const providerLimited = publicRateLimitResponse(providerRateLimit);
  if (providerLimited) return providerLimited;

  request.signal.throwIfAborted();

  try {
    const input: Parameters<typeof searchSafetyReferences>[0] = { query, limit, itemType, sourceId, riskTag, evidenceRole };
    const allowVectorSearch = supportsRankedReferenceSearch(input)
      && await mayUseVectorSearch(request.headers, request.signal);
    const result = await searchCoalesced({ ...input, allowVectorSearch }, request.signal);
    const publicResult = {
      ...result,
      items: result.items.map(buildPublicSafetyReferenceItem),
    };

    return applyPublicSearchWorkHeaders(applyPublicRateLimitHeader(
      NextResponse.json(publicResult, { status: result.ok ? 200 : 503 }),
      providerRateLimit,
    ), "safety-reference");
  } catch (error) {
    request.signal.throwIfAborted();
    const admissionResponse = publicSearchAdmissionErrorResponse(error);
    if (admissionResponse) return applyPublicRateLimitHeader(admissionResponse, providerRateLimit);
    throw error;
  }
}

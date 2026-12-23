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
      entry.controller.abort(new Error("all safety-reference request consumers disconnected"));
    }
  }
}

/**
 * 임베딩은 유료 외부 호출이다. 이 경로는 로그인 없이 열려 있으므로 벡터 검색이 켜져 있어도
 * 로그인한 회원 요청에만 쓴다. 비로그인·익명 세션·틀린 토큰은 막지 않고 text/ranked 검색으로 답한다.
 */
async function mayUseVectorSearch(request: NextRequest): Promise<boolean> {
  if (!request.headers.get("authorization")) return false;
  if (!resolveSafetyReferenceVectorSearchState().enabled) return false;
  try {
    const client = createSupabaseAdminClient(async (input, init) => {
      try {
        return await fetch(input, { ...init, signal: request.signal });
      } catch {
        // Supabase logs transport errors verbatim. Never pass through request details.
        throw new Error("safety-reference search auth request failed");
      }
    });
    if (!client) return false;
    return Boolean(await getWorkspaceUser(client, request.headers, true));
  } catch {
    request.signal.throwIfAborted();
    console.error("safety-reference search auth failed");
    return false;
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
  const allowVectorSearch = supportsRankedReferenceSearch({ query, sourceId, riskTag }) && await mayUseVectorSearch(request);
  request.signal.throwIfAborted();

  try {
    // allowVectorSearch 는 겹친 요청을 묶는 키에도 들어간다 — 비로그인 요청이 회원 요청의 벡터 검색에 묻어가지 않는다
    const result = await searchCoalesced({
      query,
      limit,
      itemType,
      sourceId,
      riskTag,
      evidenceRole,
      allowVectorSearch
    }, request.signal);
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

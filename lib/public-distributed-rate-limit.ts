import { createHash, randomUUID } from "node:crypto";

import { getClientIp } from "@/lib/api-guard";
import {
  createConcurrencyGuard,
  createRateLimiter,
  type RateLimiter,
  type RateLimitResult,
} from "@/lib/rate-limit";
import { readBoundedResponseText } from "@/lib/server/upstream-http";

const DEFAULT_TIMEOUT_MS = 1_500;
const UPSTASH_RESPONSE_MAX_BYTES = 64 * 1024;
const DOCUMENT_EXPORT_LEASE_MS = 310_000;
const PHOTO_ANALYSIS_LEASE_MS = 70_000;
const SAFETY_REFERENCE_STATUS_LEASE_MS = 30_000;

export const PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY = {
  concurrency: 2,
  limit: 24,
  namespace: "document-export",
  windowMs: 60_000,
  workUnit: "document-export",
} as const;

export const PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY = {
  // AI 한도가 아니라 DB가 상한을 정한다. 261221 근거 검색을 줄이기 전에는 동시 5건에서 DB 시간 초과 137건, 줄인 뒤 동시 2건 0건·3건에서 3건. 요청마다 서버가 따로 떠서 인스턴스별 DB 상한만으로는 막지 못한다. 더 올리려면 DB 조회나 사양부터 바꾼다.
  concurrency: 2,
  limit: 8,
  namespace: "photo-analysis",
  windowMs: 60_000,
  workUnit: "photo-analysis",
} as const;

export const PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY = {
  concurrency: 2,
  limit: 30,
  namespace: "safety-reference-status",
  windowMs: 60_000,
  workUnit: "safety-reference-status",
} as const;

const documentExportLimiter = createRateLimiter({
  limit: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.limit,
  windowMs: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.windowMs,
});
const documentExportConcurrency = createConcurrencyGuard(
  PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.concurrency,
);
const photoAnalysisLimiter = createRateLimiter({
  limit: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.limit,
  windowMs: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.windowMs,
});
const photoAnalysisConcurrency = createConcurrencyGuard(
  PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.concurrency,
);
const safetyReferenceStatusLimiter = createRateLimiter({
  limit: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.limit,
  windowMs: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.windowMs,
});
const safetyReferenceStatusConcurrency = createConcurrencyGuard(
  PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.concurrency,
);

const FIXED_WINDOW_SCRIPT = [
  "local count = redis.call('INCRBY', KEYS[1], tonumber(ARGV[2] or '1'))",
  // 새 키의 첫 증가(가중치만큼)일 때만 만료를 건다 — INCRBY 12 면 첫 값이 12 다.
  "if count == tonumber(ARGV[2] or '1') then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
  "local ttl = redis.call('PTTL', KEYS[1])",
  "return {count, ttl}",
].join("\n");
const CONCURRENCY_ACQUIRE_SCRIPT = [
  "redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])",
  "local active = redis.call('ZCARD', KEYS[1])",
  "local requested = tonumber(ARGV[6])",
  "if active + requested > tonumber(ARGV[2]) then return {0, active} end",
  "for i = 1, requested do redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4] .. ':' .. i) end",
  "local ttl = redis.call('PTTL', KEYS[1])",
  "local requested_ttl = tonumber(ARGV[5])",
  "if ttl < requested_ttl then redis.call('PEXPIRE', KEYS[1], requested_ttl) end",
  "return {1, active + requested}",
].join("\n");
const CONCURRENCY_RELEASE_SCRIPT = [
  "local released = 0",
  "for i = 1, tonumber(ARGV[2]) do released = released + redis.call('ZREM', KEYS[1], ARGV[1] .. ':' .. i) end",
  "return released",
].join("\n");

type RateLimitMode = "distributed" | "instance";

export type PublicRateLimitDecision = RateLimitResult & {
  mode: RateLimitMode;
  reason:
    | "distributed"
    | "distributed_limiter_unavailable"
    | "distributed_limiter_misconfigured"
    | "instance_fallback"
    | "distributed_outage_instance_fallback";
};

type Environment = Record<string, string | undefined>;

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type PublicRateLimitOptions = {
  request: Request;
  identifier?: string;
  namespace: string;
  limit: number;
  windowMs: number;
  instanceLimiter: RateLimiter;
  environment?: Environment;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  requireDistributedInProduction?: boolean;
  /** 한 번에 올릴 가중치(기본 1). 비용 상한처럼 작업 단위로 셀 때 쓴다. */
  increment?: number;
  /**
   * Upstash 가 설정돼 있는데 호출이 실패했을 때(장애) 503 대신 인스턴스 한도로 허용한다.
   * 공유 링크 열람처럼 비용이 거의 없는 읽기에만 켠다(2026-10-25 결정 24). 기본 false.
   */
  instanceFallbackOnOutage?: boolean;
};

function checkInstanceLimiter(limiter: RateLimiter, identifier: string, increment: number): RateLimitResult {
  let last: RateLimitResult = { allowed: true };
  for (let index = 0; index < increment; index += 1) {
    last = limiter.check(identifier);
    if (!last.allowed) return last;
  }
  return last;
}

type UpstashConfiguration =
  | { state: "absent" }
  | { state: "invalid" }
  | { state: "ready"; token: string; url: string };

export type PublicDistributedAdmissionReadiness = {
  configurationState: UpstashConfiguration["state"];
  mode: "distributed" | "instance" | "unavailable";
  ready: boolean;
  reason:
    | "distributed_configured"
    | "distributed_limiter_misconfigured"
    | "distributed_limiter_unavailable"
    | "instance_fallback";
};

function readUpstashConfiguration(environment: Environment): UpstashConfiguration {
  // Vercel Marketplace 의 Upstash 연결은 KV_REST_API_* 이름으로 넣는다.
  const url = (environment.UPSTASH_REDIS_REST_URL?.trim() || environment.KV_REST_API_URL?.trim()) ?? "";
  const token = (environment.UPSTASH_REDIS_REST_TOKEN?.trim() || environment.KV_REST_API_TOKEN?.trim()) ?? "";
  if (!url && !token) return { state: "absent" };
  if (!url || !token) return { state: "invalid" };

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return { state: "invalid" };
    }
    return { state: "ready", token, url: parsed.toString() };
  } catch {
    return { state: "invalid" };
  }
}

function buildRateLimitKey(namespace: string, identifier: string): string {
  const digest = createHash("sha256").update(identifier).digest("hex").slice(0, 32);
  return `safeclaw:public-rate:${namespace}:${digest}`;
}

function retryAfterSeconds(ttlMs: number, windowMs: number): number {
  const boundedTtl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : windowMs;
  return Math.max(1, Math.ceil(boundedTtl / 1_000));
}

async function checkUpstashRateLimit(input: {
  config: Extract<UpstashConfiguration, { state: "ready" }>;
  fetchImpl: FetchLike;
  identifier: string;
  increment: number;
  limit: number;
  namespace: string;
  timeoutMs: number;
  windowMs: number;
}): Promise<PublicRateLimitDecision> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);

  try {
    const response = await input.fetchImpl(input.config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        "EVAL",
        FIXED_WINDOW_SCRIPT,
        "1",
        buildRateLimitKey(input.namespace, input.identifier),
        String(input.windowMs),
        String(input.increment),
      ]),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`distributed limiter returned HTTP ${response.status}`);

    const raw = await readBoundedResponseText(response, {
      label: "Upstash rate-limit response",
      maxBytes: UPSTASH_RESPONSE_MAX_BYTES,
    });
    const payload = JSON.parse(raw) as { error?: unknown; result?: unknown };
    if (typeof payload.error === "string" && payload.error) {
      throw new Error("distributed limiter rejected the atomic counter command");
    }
    if (!Array.isArray(payload.result) || payload.result.length < 2) {
      throw new Error("distributed limiter returned an invalid counter response");
    }
    const count = Number(payload.result[0]);
    const ttlMs = Number(payload.result[1]);
    if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(ttlMs)) {
      throw new Error("distributed limiter returned invalid counter values");
    }

    return count <= input.limit
      ? { allowed: true, mode: "distributed", reason: "distributed" }
      : {
          allowed: false,
          mode: "distributed",
          reason: "distributed",
          retryAfterSeconds: retryAfterSeconds(ttlMs, input.windowMs),
        };
  } catch (error) {
    console.error("[public-rate-limit] distributed limiter unavailable", {
      error: error instanceof Error ? error.message : String(error),
      namespace: input.namespace,
    });
    return {
      allowed: false,
      mode: "distributed",
      reason: "distributed_limiter_unavailable",
      retryAfterSeconds: 5,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkPublicRateLimit(
  options: PublicRateLimitOptions,
): Promise<PublicRateLimitDecision> {
  const environment = options.environment ?? process.env;
  const config = readUpstashConfiguration(environment);
  const identifier = options.identifier ?? getClientIp(options.request, environment);
  const increment = options.increment ?? 1;
  if (!Number.isSafeInteger(increment) || increment < 1) {
    throw new Error("rate-limit increment must be a positive safe integer");
  }

  if (config.state === "invalid") {
    console.error("[public-rate-limit] distributed limiter configuration is incomplete or unsafe", {
      namespace: options.namespace,
    });
    return {
      allowed: false,
      mode: "distributed",
      reason: "distributed_limiter_misconfigured",
      retryAfterSeconds: 5,
    };
  }
  if (config.state === "ready") {
    const distributed = await checkUpstashRateLimit({
      config,
      fetchImpl: options.fetchImpl ?? fetch,
      identifier,
      increment,
      limit: options.limit,
      namespace: options.namespace,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      windowMs: options.windowMs,
    });
    if (options.instanceFallbackOnOutage && distributed.reason === "distributed_limiter_unavailable") {
      console.error("[public-rate-limit] distributed limiter outage — instance fallback admitted", {
        namespace: options.namespace,
      });
      return {
        ...checkInstanceLimiter(options.instanceLimiter, identifier, increment),
        mode: "instance",
        reason: "distributed_outage_instance_fallback",
      };
    }
    return distributed;
  }

  if (options.requireDistributedInProduction && environment.VERCEL_ENV === "production") {
    console.error("[public-rate-limit] distributed limiter is required in production", {
      namespace: options.namespace,
    });
    return {
      allowed: false,
      mode: "distributed",
      reason: "distributed_limiter_unavailable",
      retryAfterSeconds: 5,
    };
  }

  return {
    ...checkInstanceLimiter(options.instanceLimiter, identifier, increment),
    mode: "instance",
    reason: "instance_fallback",
  };
}

export function publicRateLimitResponse(decision: PublicRateLimitDecision, message?: string): Response | null {
  if (decision.allowed) return null;
  const retryAfter = String(decision.retryAfterSeconds ?? 60);
  const unavailable = decision.reason !== "distributed" && decision.mode === "distributed";
  return new Response(
    JSON.stringify({
      ...(message && !unavailable ? { ok: false, message } : {}),
      error: unavailable
        ? "요청 보호 서비스를 확인하는 동안 요청을 잠시 처리할 수 없습니다."
        : "요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.",
      code: unavailable ? "DISTRIBUTED_RATE_LIMIT_UNAVAILABLE" : "RATE_LIMIT_EXCEEDED",
      retryAfterSeconds: Number(retryAfter),
    }),
    {
      status: unavailable ? 503 : 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": retryAfter,
        "X-SafeClaw-Rate-Limit": decision.mode,
      },
    },
  );
}

export function applyPublicRateLimitHeader<T extends Response>(
  response: T,
  decision: PublicRateLimitDecision,
): T {
  response.headers.set("X-SafeClaw-Rate-Limit", decision.mode);
  return response;
}

// Stop growing the set at limit + 1. Only the request crossing the limit reports it.
// Guest values are hashes. Store a marker instead of admitting the rejected hash.
// Old over-limit sets without the marker stay closed until their original expiry.
const OVERFLOW_MARKER = "overflow";
const DISTINCT_WINDOW_SCRIPT = [
  "local count = redis.call('SCARD', KEYS[1])",
  "local limit = tonumber(ARGV[2])",
  "local marker = ARGV[3]",
  "if marker ~= '' and count >= limit and redis.call('SISMEMBER', KEYS[1], ARGV[4]) == 1 then",
  "  if count == limit or redis.call('SISMEMBER', KEYS[1], marker) == 1 then return {limit, 0} end",
  "end",
  "if count > limit then return {count, 0} end",
  "for i = 4, #ARGV do",
  "  local value = marker ~= '' and count == limit and marker or ARGV[i]",
  "  count = count + redis.call('SADD', KEYS[1], value)",
  "  if count > limit then break end",
  "end",
  "if count > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
  "return {count, count > limit and 1 or 0}",
].join("\n");

const instanceSets = new Map<string, { expires: number; values: Set<string> }>();

/** A date-scoped set. The identifier includes the date and windowMs runs until midnight. */
export async function checkPublicDistinctLimit(input: {
  namespace: string;
  identifier: string;
  values: string[];
  allowRevisit?: boolean;
  limit: number;
  windowMs: number;
  requireDistributedInProduction: boolean;
}): Promise<PublicRateLimitDecision & { firstExceededCount?: number }> {
  const config = readUpstashConfiguration(process.env);
  const key = buildRateLimitKey(input.namespace, input.identifier);
  const mode = config.state === "absent" ? "instance" : "distributed";
  const revisit = input.allowRevisit && input.values.length === 1 && input.values[0] !== OVERFLOW_MARKER;
  let count: number;
  let crossed: boolean;
  try {
    if (config.state === "ready") {
      const result = await runUpstashCommand(config, [
        "EVAL", DISTINCT_WINDOW_SCRIPT, "1", key, String(input.windowMs), String(input.limit),
        revisit ? OVERFLOW_MARKER : "", ...input.values,
      ]);
      if (!Array.isArray(result) || result.length !== 2 || !Number.isSafeInteger(result[0]) ||
          result[0] < (input.values.length ? 1 : 0) || ![0, 1].includes(result[1])) {
        throw new Error("Invalid distinct counter response");
      }
      count = result[0];
      crossed = result[1] === 1;
    } else {
      if (config.state === "invalid" || (input.requireDistributedInProduction && process.env.VERCEL_ENV === "production")) {
        throw new Error("Distributed distinct counter is not configured");
      }
      const now = Date.now();
      for (const [id, entry] of instanceSets) if (entry.expires <= now) instanceSets.delete(id);
      const entry = instanceSets.get(key) ?? { expires: now + input.windowMs, values: new Set<string>() };
      const before = entry.values.size;
      if (revisit && before >= input.limit && entry.values.has(input.values[0]) &&
          (before === input.limit || entry.values.has(OVERFLOW_MARKER))) {
        return { allowed: true, mode, reason: "instance_fallback" };
      }
      for (const value of input.values) {
        if (entry.values.size > input.limit) break;
        entry.values.add(revisit && before === input.limit ? OVERFLOW_MARKER : value);
      }
      count = entry.values.size;
      if (count) instanceSets.set(key, entry);
      crossed = before <= input.limit && count > input.limit;
    }
  } catch (error) {
    console.error("[public-rate-limit] distinct counter unavailable", { namespace: input.namespace, name: (error as Error)?.name });
    return {
      allowed: false, mode: "distributed", retryAfterSeconds: 5,
      reason: config.state === "invalid" ? "distributed_limiter_misconfigured" : "distributed_limiter_unavailable",
    };
  }
  return {
    mode, reason: mode === "distributed" ? "distributed" : "instance_fallback",
    allowed: count <= input.limit,
    ...(count > input.limit ? { retryAfterSeconds: Math.ceil(input.windowMs / 1000) } : {}),
    ...(crossed ? { firstExceededCount: count } : {}),
  };
}

function buildConcurrencyKey(namespace: string): string {
  return `safeclaw:public-concurrency:${namespace}`;
}

async function runUpstashCommand(
  config: Extract<UpstashConfiguration, { state: "ready" }>,
  command: unknown[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`distributed concurrency returned HTTP ${response.status}`);
    const raw = await readBoundedResponseText(response, {
      label: "Upstash concurrency response",
      maxBytes: UPSTASH_RESPONSE_MAX_BYTES,
    });
    const payload = JSON.parse(raw) as { error?: unknown; result?: unknown };
    if (typeof payload.error === "string" && payload.error) {
      throw new Error("distributed concurrency rejected the atomic lease command");
    }
    return payload.result;
  } finally {
    clearTimeout(timer);
  }
}

export async function acquirePublicConcurrencyLease(input: {
  concurrency: number;
  keyTtlMs?: number;
  leaseMs: number;
  namespace: string;
  requireDistributedInProduction: boolean;
  weight?: number;
}): Promise<(() => Promise<void>) | null | undefined> {
  const weight = input.weight ?? 1;
  const keyTtlMs = input.keyTtlMs ?? input.leaseMs;
  if (!Number.isSafeInteger(input.concurrency) || input.concurrency < 1) {
    throw new Error("distributed concurrency capacity must be a positive safe integer");
  }
  if (!Number.isSafeInteger(weight) || weight < 1 || weight > input.concurrency) {
    throw new Error("distributed concurrency weight must fit within capacity");
  }
  if (!Number.isSafeInteger(input.leaseMs) || input.leaseMs < 1) {
    throw new Error("distributed concurrency lease must be a positive safe integer");
  }
  if (!Number.isSafeInteger(keyTtlMs) || keyTtlMs < input.leaseMs) {
    throw new Error("distributed concurrency key TTL must cover the lease duration");
  }
  const config = readUpstashConfiguration(process.env);
  if (config.state === "absent") {
    if (input.requireDistributedInProduction && process.env.VERCEL_ENV === "production") {
      throw new Error("distributed concurrency is required in production");
    }
    return undefined;
  }
  if (config.state === "invalid") throw new Error("distributed concurrency configuration is incomplete or unsafe");

  const owner = randomUUID();
  const now = Date.now();
  const result = await runUpstashCommand(config, [
    "EVAL",
    CONCURRENCY_ACQUIRE_SCRIPT,
    "1",
    buildConcurrencyKey(input.namespace),
    String(now),
    String(input.concurrency),
    String(now + input.leaseMs),
    owner,
    String(keyTtlMs),
    String(weight),
  ]);
  if (!Array.isArray(result) || result.length < 1 || ![0, 1].includes(Number(result[0]))) {
    throw new Error("distributed concurrency returned an invalid lease response");
  }
  if (Number(result[0]) === 0) return null;

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    try {
      await runUpstashCommand(config, [
        "EVAL",
        CONCURRENCY_RELEASE_SCRIPT,
        "1",
        buildConcurrencyKey(input.namespace),
        owner,
        String(weight),
      ]);
    } catch (error) {
      console.error("[public-rate-limit] distributed concurrency release failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

export function getPublicDistributedAdmissionReadiness(input: {
  environment?: Environment;
  requireDistributedInProduction: boolean;
}): PublicDistributedAdmissionReadiness {
  const environment = input.environment ?? process.env;
  const config = readUpstashConfiguration(environment);
  if (config.state === "ready") {
    return {
      configurationState: config.state,
      mode: "distributed",
      ready: true,
      reason: "distributed_configured",
    };
  }
  if (config.state === "invalid") {
    return {
      configurationState: config.state,
      mode: "unavailable",
      ready: false,
      reason: "distributed_limiter_misconfigured",
    };
  }
  if (input.requireDistributedInProduction && environment.VERCEL_ENV === "production") {
    return {
      configurationState: config.state,
      mode: "unavailable",
      ready: false,
      reason: "distributed_limiter_unavailable",
    };
  }
  return {
    configurationState: config.state,
    mode: "instance",
    ready: true,
    reason: "instance_fallback",
  };
}

async function acquireDocumentExportLease(): Promise<(() => Promise<void>) | null | undefined> {
  return acquirePublicConcurrencyLease({
    concurrency: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.concurrency,
    leaseMs: DOCUMENT_EXPORT_LEASE_MS,
    namespace: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.namespace,
    requireDistributedInProduction: true,
  });
}

async function acquirePhotoAnalysisLease(): Promise<(() => Promise<void>) | null | undefined> {
  return acquirePublicConcurrencyLease({
    concurrency: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.concurrency,
    leaseMs: PHOTO_ANALYSIS_LEASE_MS,
    namespace: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.namespace,
    requireDistributedInProduction: true,
  });
}

async function acquireSafetyReferenceStatusLease(): Promise<(() => Promise<void>) | null | undefined> {
  return acquirePublicConcurrencyLease({
    concurrency: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.concurrency,
    leaseMs: SAFETY_REFERENCE_STATUS_LEASE_MS,
    namespace: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.namespace,
    requireDistributedInProduction: true,
  });
}

function applyDocumentExportAdmissionHeaders<T extends Response>(
  response: T,
  decision: PublicRateLimitDecision,
): T {
  applyPublicRateLimitHeader(response, decision);
  response.headers.set("X-SafeClaw-Work-Unit", PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.workUnit);
  return response;
}

function documentExportConcurrencyResponse(decision: PublicRateLimitDecision): Response {
  return applyDocumentExportAdmissionHeaders(new Response(JSON.stringify({
    error: "문서 내보내기 작업이 많습니다. 잠시 후 다시 시도해 주세요.",
    code: "PUBLIC_EXPORT_CONCURRENCY_LIMIT",
    retryAfterSeconds: 1,
  }), {
    status: 503,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": "1",
    },
  }), decision);
}

export async function withPublicDocumentExportAdmission(
  request: Request,
  work: () => Promise<Response>,
): Promise<Response> {
  const decision = await checkPublicRateLimit({
    request,
    namespace: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.namespace,
    limit: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.limit,
    windowMs: PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.windowMs,
    instanceLimiter: documentExportLimiter,
    requireDistributedInProduction: true,
  });
  const limited = publicRateLimitResponse(decision);
  if (limited) {
    limited.headers.set("X-SafeClaw-Work-Unit", PUBLIC_DOCUMENT_EXPORT_ADMISSION_POLICY.workUnit);
    return limited;
  }

  let release: (() => void | Promise<void>) | null;
  try {
    const distributedRelease = await acquireDocumentExportLease();
    release = distributedRelease === undefined
      ? documentExportConcurrency.tryAcquire()
      : distributedRelease;
  } catch (error) {
    console.error("[public-rate-limit] distributed concurrency unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return documentExportConcurrencyResponse(decision);
  }
  if (!release) return documentExportConcurrencyResponse(decision);

  try {
    return applyDocumentExportAdmissionHeaders(await work(), decision);
  } finally {
    await release();
  }
}

function photoAnalysisConcurrencyResponse(decision: PublicRateLimitDecision): Response {
  const response = new Response(JSON.stringify({
    error: "사진 분석 작업이 많습니다. 잠시 후 다시 시도해 주세요.",
    code: "PHOTO_ANALYSIS_CONCURRENCY_LIMIT",
    retryAfterSeconds: 1,
  }), {
    status: 503,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": "1",
    },
  });
  applyPublicRateLimitHeader(response, decision);
  response.headers.set("X-SafeClaw-Work-Unit", PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.workUnit);
  return response;
}

export async function withPublicPhotoAnalysisAdmission(
  request: Request,
  work: () => Promise<Response | { response: Response; completed: Promise<void> }>,
): Promise<Response> {
  const decision = await checkPublicRateLimit({
    request,
    namespace: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.namespace,
    limit: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.limit,
    windowMs: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.windowMs,
    instanceLimiter: photoAnalysisLimiter,
    requireDistributedInProduction: true,
  });
  const limited = publicRateLimitResponse(decision);
  if (limited) {
    limited.headers.set("X-SafeClaw-Work-Unit", PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.workUnit);
    return limited;
  }

  let release: (() => void | Promise<void>) | null;
  try {
    const distributedRelease = await acquirePhotoAnalysisLease();
    release = distributedRelease === undefined
      ? photoAnalysisConcurrency.tryAcquire()
      : distributedRelease;
  } catch (error) {
    console.error("[public-rate-limit] photo analysis concurrency unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return photoAnalysisConcurrencyResponse(decision);
  }
  if (!release) return photoAnalysisConcurrencyResponse(decision);

  let streaming = false;
  try {
    const result = await work();
    const response = result instanceof Response ? result : result.response;
    if (!(result instanceof Response)) {
      streaming = true;
      void result.completed.finally(release).catch(error => {
        console.error("[public-rate-limit] photo stream cleanup failed", error);
      });
    }
    applyPublicRateLimitHeader(response, decision);
    response.headers.set("X-SafeClaw-Work-Unit", PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.workUnit);
    return response;
  } finally {
    if (!streaming) await release();
  }
}

function safetyReferenceStatusConcurrencyResponse(decision: PublicRateLimitDecision): Response {
  const response = new Response(JSON.stringify({
    error: "안전 지식 상태 확인 요청이 많습니다. 잠시 후 다시 시도해 주세요.",
    code: "SAFETY_REFERENCE_STATUS_CONCURRENCY_LIMIT",
    retryAfterSeconds: 1,
  }), {
    status: 503,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": "1",
    },
  });
  applyPublicRateLimitHeader(response, decision);
  response.headers.set("X-SafeClaw-Work-Unit", PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.workUnit);
  return response;
}

export async function withPublicSafetyReferenceStatusAdmission(
  request: Request,
  work: () => Promise<Response>,
): Promise<Response> {
  const decision = await checkPublicRateLimit({
    request,
    namespace: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.namespace,
    limit: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.limit,
    windowMs: PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.windowMs,
    instanceLimiter: safetyReferenceStatusLimiter,
    requireDistributedInProduction: true,
  });
  const limited = publicRateLimitResponse(decision);
  if (limited) {
    limited.headers.set("X-SafeClaw-Work-Unit", PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.workUnit);
    return limited;
  }

  let release: (() => void | Promise<void>) | null;
  try {
    const distributedRelease = await acquireSafetyReferenceStatusLease();
    release = distributedRelease === undefined
      ? safetyReferenceStatusConcurrency.tryAcquire()
      : distributedRelease;
  } catch (error) {
    console.error("[public-rate-limit] safety-reference status concurrency unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return safetyReferenceStatusConcurrencyResponse(decision);
  }
  if (!release) return safetyReferenceStatusConcurrencyResponse(decision);

  try {
    const response = await work();
    applyPublicRateLimitHeader(response, decision);
    response.headers.set("X-SafeClaw-Work-Unit", PUBLIC_SAFETY_REFERENCE_STATUS_ADMISSION_POLICY.workUnit);
    return response;
  } finally {
    await release();
  }
}

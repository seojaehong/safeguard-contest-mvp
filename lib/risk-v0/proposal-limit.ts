import { createHash } from "node:crypto";
import { kstDateKey } from "@/lib/ai-daily-cost-cap";
import { checkPublicDistinctLimit, checkPublicRateLimit, publicRateLimitResponse } from "@/lib/public-distributed-rate-limit";
import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";

export const PROPOSAL_LIMIT_MESSAGE = "짧은 시간에 너무 많이 불러왔어요. 잠시 뒤 다시 시도해 주세요.";
const SWEEP_MESSAGE = "오늘은 더 많은 업종을 불러올 수 없어요. 내일 다시 이용해 주세요.";
const DAY = 86_400_000;

function positive(raw: string | undefined, fallback: number): number {
  const value = raw?.trim() ?? "";
  return /^\d+$/u.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
}

export function proposalLimits(env: Record<string, string | undefined> = process.env) {
  return {
    user10min: positive(env.SAFECLAW_PROPOSAL_USER_10MIN, 30),
    userDaily: positive(env.SAFECLAW_PROPOSAL_USER_DAILY, 100),
    guest10min: positive(env.SAFECLAW_PROPOSAL_GUEST_10MIN, 20),
    guestDaily: positive(env.SAFECLAW_PROPOSAL_GUEST_DAILY, 30),
    industryDaily: positive(env.SAFECLAW_PROPOSAL_INDUSTRY_DAILY, 10),
    guestIndustryDaily: positive(env.SAFECLAW_PROPOSAL_GUEST_INDUSTRY_DAILY, 3),
  };
}

const limiters = new Map<string, { limit: number; limiter: RateLimiter }>();
function instanceLimiter(namespace: string, limit: number, windowMs: number) {
  const current = limiters.get(namespace);
  if (current?.limit === limit) return current.limiter;
  const limiter = createRateLimiter({ limit, windowMs });
  limiters.set(namespace, { limit, limiter });
  return limiter;
}

function industryKeys(body: unknown, query?: URLSearchParams): string[] {
  if (!query) {
    const business = (body as { answers?: { business?: unknown } } | null)?.answers?.business;
    return typeof business === "string" && business.length <= 40 && business.trim() ? [business.trim()] : [];
  }
  // Match the ledger router's last-value semantics for repeated query parameters.
  const { sclsfCd, serviceArea, sector, constructionType } = Object.fromEntries(query);
  const keys: string[] = [];
  if (sclsfCd?.trim()) keys.push(sclsfCd.trim());
  if (["service", "서비스", "서비스업"].includes(sector?.trim()) && serviceArea?.trim()) {
    keys.push("service:" + serviceArea.trim());
  }
  if (constructionType?.trim()) keys.push("construction:" + constructionType.trim().replace(/\s+/gu, " "));
  return keys;
}

type ProposalRequest = {
  request: Request;
  body: unknown;
  query?: URLSearchParams;
} & ({ userId: string } | { guestHash: string });

export async function checkProposalLimit(input: ProposalRequest): Promise<Response | null> {
  const limits = proposalLimits();
  const member = "userId" in input;
  const who = member ? createHash("sha256").update(input.userId).digest("hex").slice(0, 16) : input.guestHash;
  const actor = member ? "user" : "guest";
  const now = new Date();
  const day = kstDateKey(now);
  const untilMidnight = Date.parse(day + "T00:00:00+09:00") + DAY - now.getTime();
  const identifier = actor + ":" + who + ":" + day;

  async function checkCount(namespace: string, key: string, limit: number, windowMs: number) {
    const decision = await checkPublicRateLimit({
      request: input.request, identifier: key, namespace, limit, windowMs,
      instanceLimiter: instanceLimiter(namespace, limit, windowMs),
      requireDistributedInProduction: true,
    });
    if (!decision.allowed && windowMs === DAY && decision.reason !== "distributed_limiter_unavailable" &&
        decision.reason !== "distributed_limiter_misconfigured") {
      decision.retryAfterSeconds = Math.ceil(untilMidnight / 1000);
    }
    return publicRateLimitResponse(decision, PROPOSAL_LIMIT_MESSAGE);
  }

  const short = await checkCount("proposal-" + actor + "-10min", who, member ? limits.user10min : limits.guest10min, 600_000);
  if (short) return short;
  const daily = await checkCount("proposal-" + actor + "-daily", identifier, member ? limits.userDaily : limits.guestDaily, DAY);
  if (daily) return daily;

  // After overflow only a guest revisiting an admitted industry can proceed.
  const sweep = await checkPublicDistinctLimit({
    namespace: "proposal-industries", identifier, allowRevisit: !member, limit: member ? limits.industryDaily : limits.guestIndustryDaily,
    windowMs: untilMidnight, requireDistributedInProduction: true,
    values: industryKeys(input.body, input.query).map(key => createHash("sha256").update(key).digest("hex")),
  });
  if (sweep.firstExceededCount !== undefined) {
    console.warn("[anti-scrape] industry sweep", { who, count: sweep.firstExceededCount });
  }
  return publicRateLimitResponse(sweep, SWEEP_MESSAGE);
}

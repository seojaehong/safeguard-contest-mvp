import { checkPublicRateLimit, type PublicRateLimitDecision } from "@/lib/public-distributed-rate-limit";
import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";
import { kstDateKey } from "@/lib/ai-daily-cost-cap";

// 사진 분석 비용 상한(2026-12-18 재홍님 결정 — 월 총 $400, 1인 하루 20장).
// 호출 전에 사진 1장당 예상 비용(보수적으로 5센트)을 먼저 차감한다. 실제보다 일찍 멈추는 쪽으로 틀린다.
// 카운터를 확인하지 못하면(운영에서 Upstash 장애·미설정) 막는다 — 비용 쪽으로 닫는다.
export const PHOTO_MONTHLY_BUDGET_USD_ENV = "SAFECLAW_PHOTO_MONTHLY_BUDGET_USD";
export const PHOTO_CENTS_PER_PHOTO_ENV = "SAFECLAW_PHOTO_CENTS_PER_PHOTO";
export const PHOTO_DAILY_PER_USER_ENV = "SAFECLAW_PHOTO_DAILY_PER_USER";
export const PHOTO_ANALYSIS_OPEN_ENV = "SAFECLAW_PHOTO_ANALYSIS_OPEN";

const DAY_MS = 24 * 60 * 60 * 1_000;
type Environment = Record<string, string | undefined>;

function positiveInteger(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw?.trim());
  return raw?.trim() && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolvePhotoBudget(environment: Environment = process.env) {
  return {
    monthlyCents: positiveInteger(environment[PHOTO_MONTHLY_BUDGET_USD_ENV], 400) * 100,
    centsPerPhoto: positiveInteger(environment[PHOTO_CENTS_PER_PHOTO_ENV], 5),
    dailyPhotosPerUser: positiveInteger(environment[PHOTO_DAILY_PER_USER_ENV], 20),
  };
}

/** 초대 회원이거나, 회원 전체 공개 스위치가 켜져 있으면 사진 분석을 쓸 수 있다. */
export function canMemberAnalyzePhotos(invited: boolean, environment: Environment = process.env): boolean {
  return invited || environment[PHOTO_ANALYSIS_OPEN_ENV]?.trim().toLowerCase() === "true";
}

const limiters = new Map<string, RateLimiter>();
function instanceLimiter(key: string, limit: number, windowMs: number): RateLimiter {
  const id = `${key}:${limit}`;
  let limiter = limiters.get(id);
  if (!limiter) {
    limiter = createRateLimiter({ limit, windowMs });
    limiters.set(id, limiter);
  }
  return limiter;
}

export type PhotoBudgetDecision = {
  allowed: boolean;
  reason?: "user_daily" | "monthly_budget";
  decision?: PublicRateLimitDecision;
};

export async function checkPhotoAnalysisBudget(input: {
  request: Request;
  userId: string;
  photoCount: number;
  environment?: Environment;
  fetchImpl?: Parameters<typeof checkPublicRateLimit>[0]["fetchImpl"];
  now?: Date;
}): Promise<PhotoBudgetDecision> {
  const environment = input.environment ?? process.env;
  const budget = resolvePhotoBudget(environment);
  const today = kstDateKey(input.now);

  const daily = await checkPublicRateLimit({
    request: input.request,
    identifier: `user:${input.userId}:${today}`,
    namespace: "photo-user-daily",
    limit: budget.dailyPhotosPerUser,
    windowMs: DAY_MS + 60 * 60 * 1_000,
    increment: input.photoCount,
    instanceLimiter: instanceLimiter(`daily:${input.userId}:${today}`, budget.dailyPhotosPerUser, DAY_MS),
    environment,
    fetchImpl: input.fetchImpl,
    requireDistributedInProduction: true,
  });
  if (!daily.allowed) return { allowed: false, reason: "user_daily", decision: daily };

  const month = today.slice(0, 7);
  const monthly = await checkPublicRateLimit({
    request: input.request,
    identifier: `site:${month}`,
    namespace: "photo-monthly-cost",
    limit: budget.monthlyCents,
    windowMs: 32 * DAY_MS,
    increment: input.photoCount * budget.centsPerPhoto,
    instanceLimiter: instanceLimiter(`monthly:${month}`, budget.monthlyCents, 32 * DAY_MS),
    environment,
    fetchImpl: input.fetchImpl,
    requireDistributedInProduction: true,
  });
  if (!monthly.allowed) return { allowed: false, reason: "monthly_budget", decision: monthly };
  return { allowed: true };
}

export function photoBudgetMessage(reason: PhotoBudgetDecision["reason"]): string {
  return reason === "user_daily"
    ? "오늘 쓸 수 있는 사진 분석을 다 썼어요. 내일 다시 이용해 주세요."
    : "이번 달 사진 분석 제공량이 모두 소진됐어요. 다음 달에 다시 이용해 주세요.";
}

export function resetPhotoAnalysisBudgetInstanceForTests(): void {
  limiters.clear();
}

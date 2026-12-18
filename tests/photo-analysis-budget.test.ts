import { beforeEach, describe, expect, it } from "vitest";
import {
  checkPhotoAnalysisBudget,
  resetPhotoAnalysisBudgetInstanceForTests,
  resolvePhotoBudget,
  canMemberAnalyzePhotos,
} from "@/lib/photo-analysis-budget";

const request = () => new Request("https://www.safeclaw.kr/api/input-photos/hazard-analysis", { method: "POST" });
const env = { NODE_ENV: "test" } as Record<string, string | undefined>;
const now = new Date("2026-12-18T12:00:00Z");

describe("사진 분석 예산", () => {
  beforeEach(() => resetPhotoAnalysisBudgetInstanceForTests());

  it("기본값은 월 $400, 사진 1장 5센트로 잡고, 1인 하루 20장이다", () => {
    expect(resolvePhotoBudget({})).toEqual({ monthlyCents: 40_000, centsPerPhoto: 5, dailyPhotosPerUser: 20 });
    expect(resolvePhotoBudget({
      SAFECLAW_PHOTO_MONTHLY_BUDGET_USD: "10",
      SAFECLAW_PHOTO_CENTS_PER_PHOTO: "2",
      SAFECLAW_PHOTO_DAILY_PER_USER: "3",
    })).toEqual({ monthlyCents: 1_000, centsPerPhoto: 2, dailyPhotosPerUser: 3 });
    expect(resolvePhotoBudget({ SAFECLAW_PHOTO_MONTHLY_BUDGET_USD: "abc" }).monthlyCents).toBe(40_000);
  });

  it("한 사람이 하루 20장을 넘기면 막는다", async () => {
    const first = await checkPhotoAnalysisBudget({ request: request(), userId: "u1", photoCount: 10, environment: env, now });
    const second = await checkPhotoAnalysisBudget({ request: request(), userId: "u1", photoCount: 10, environment: env, now });
    const third = await checkPhotoAnalysisBudget({ request: request(), userId: "u1", photoCount: 1, environment: env, now });
    const other = await checkPhotoAnalysisBudget({ request: request(), userId: "u2", photoCount: 1, environment: env, now });
    expect([first.allowed, second.allowed, third.allowed, other.allowed]).toEqual([true, true, false, true]);
    expect(third.reason).toBe("user_daily");
  });

  it("그달 예상 비용 합계가 월 예산을 넘으면 모든 사람을 막는다", async () => {
    const small = { ...env, SAFECLAW_PHOTO_MONTHLY_BUDGET_USD: "1", SAFECLAW_PHOTO_CENTS_PER_PHOTO: "10" };
    const a = await checkPhotoAnalysisBudget({ request: request(), userId: "a", photoCount: 10, environment: small, now });
    const b = await checkPhotoAnalysisBudget({ request: request(), userId: "b", photoCount: 1, environment: small, now });
    expect(a.allowed).toBe(true);
    expect(b).toMatchObject({ allowed: false, reason: "monthly_budget" });
  });

  it("회원 전체 공개 스위치가 켜지면 초대 여부와 관계없이 쓸 수 있다", () => {
    expect(canMemberAnalyzePhotos(false, {})).toBe(false);
    expect(canMemberAnalyzePhotos(true, {})).toBe(true);
    expect(canMemberAnalyzePhotos(false, { SAFECLAW_PHOTO_ANALYSIS_OPEN: "true" })).toBe(true);
  });
});

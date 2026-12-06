import { restaurantDefinition } from "@/lib/risk-v0/first-time/industries";
import { resolveFit } from "@/lib/risk-v0/first-time/fit";
import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft, procCodesFor, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import fitData from "@/lib/risk-v0/first-time/industry-fit.json";

// 261201 — 운영 「처음 만들어요」에서 문장이 비어 「현장에서 확인」으로 남던 4쌍에 음식점 문장을 싣는다(운영 DB 변경 없음).
const TARGETS = [
  ["prep", "C-STRUCK_FALLING-HEAVY_LOAD-GENERAL", "맞음"],
  ["serving", "C-PSYCHOSOCIAL-PERSON-CUSTOMER_SERVICE", "심리사회"],
  ["serving", "C-SLIP_TRIP-STAIR_FLOOR-GENERAL", "넘어짐"],
  ["delivery", "C-CUT-NONE-GENERAL", "베임·찔림"]
] as const;

function item(id: string, harm: string): HazardSuggestion {
  return {
    source: "library", id, hazard: `공장 문장 ${id}`, measures: ["공장 대책"], harm: { code: "X", label: harm }, agent: null, task: null, hazardGroup: null,
    severity: 4, legalBasis: [{ law: "엉뚱한 법", article: "제1조" }], sources: [], status: "overlap_passed", statusLabel: null, restricted: null, weight: 1, libraryVersion: 3
  };
}

describe("음식점 전용 문장 — 「현장에서 확인」 4쌍", () => {
  it("4쌍은 표에 음식점 문장(위험요인·대책 3개·중대성)을 가진다", () => {
    for (const [job, concept] of TARGETS) {
      const pair = fitData.pairs.filter((p) => p.industry === "restaurant").find((p) => p.job === job && p.concept === concept) as { sentence?: { hazard: string; measures: string[]; severity: number } } | undefined;
      expect(pair?.sentence?.hazard.length).toBeGreaterThan(10);
      expect(pair?.sentence?.measures).toHaveLength(3);
      expect([1, 2, 3, 4]).toContain(pair?.sentence?.severity);
    }
  });

  it("초안에서 라이브러리 원문 대신 음식점 문장을 싣고, 현장 확인 행이 아니며, 추천값이 들어간다", () => {
    for (const [job, concept, harm] of TARGETS) {
      const byProc = new Map<string, HazardSuggestion[]>(procCodesFor("korean", job).map((proc) => [proc, [item(concept, harm)]]));
      const answers: FirstTimeAnswers = { business: "korean", jobs: [job], presence: {} };
      const draft = buildFirstTimeDraft(answers, byProc);
      const row = draft.rows.find((r) => r.conceptId === concept);
      expect(resolveFit(restaurantDefinition("korean")!, job, item(concept, harm)).useSentence).toBe(true);
      expect(row?.fields.hazard).not.toContain("공장 문장");
      expect(row?.fields.hazard).not.toContain("현장에서 확인");
      expect(row?.fields.controlMeasure?.split("\n")).toHaveLength(3);
      expect(row?.fields.legalRequirement ?? "").not.toContain("엉뚱한 법");
      expect(row?.recommended).toBeDefined();
      expect(row?.question.text).toBe(row?.fields.hazard);
    }
  });
});

// 같은 업종 안에서 한 개념이 두 공정에 있으면 질문 하나로 합쳐져 첫 공정 문장이 질문이 되고,
// 「없어요」 한 번에 두 공정의 검수 행이 함께 빠진다. 카탈로그는 업종마다 개념을 한 번만 쓴다.
import { expect, it } from "vitest";
import catalog from "@/lib/risk-v0/first-time/kosha-industries.json";

it("카탈로그는 같은 업종 안에서 위험 개념을 한 번만 쓴다", () => {
  const repeats: string[] = [];
  for (const industry of catalog.industries) {
    const seen = new Map<string, string>();
    for (const job of industry.jobs) for (const hazard of job.hazards) {
      const first = seen.get(hazard.concept);
      if (first) repeats.push(`${industry.id} ${hazard.concept} ${first}·${job.id}`);
      else seen.set(hazard.concept, job.id);
    }
  }
  expect(repeats).toEqual([]);
});

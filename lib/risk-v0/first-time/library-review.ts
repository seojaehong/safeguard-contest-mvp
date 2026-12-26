import { createHash } from "node:crypto";
import type { FirstTimeSuggestion } from "./kosha-industries";
import data from "./library-review.json";

// 업종별로 따로 검수하지 않은 업종이 쓰는 공용 위험 문장의 검수 결과(261224).
// copies = 고친 문장, drops = 그 업종의 그 일에서 일어나지 않거나 겹치는 위험, hidden = 그 업종이 하지 않는 일,
// initial = 처음부터 골라 둘 일(원래 골라 두던 일이 hidden 이 된 업종).
// levels = 문장마다 처음 제안할 수준, fills = 문장이 없던 줄에 채운 [위험, 대책, 수준](null 이면 그 줄을 뺀다),
// adds = 그 업종에 빠져 있던 큰 사고(261225).
type Level = "상" | "중" | "하";
type Row = { hazard: string; measure: string; level: string };
type Review = {
  copies: Record<string, string[]>;
  drops: Record<string, Record<string, string[]>>;
  hidden: Record<string, string[]>;
  initial: Record<string, string[]>;
  levels: Record<string, string>;
  fills: Record<string, string[] | null>;
  adds: Record<string, Record<string, Row[]>>;
};
const review: Review = data;

export const pairId = (hazard: string, measure: string) =>
  createHash("sha256").update(JSON.stringify([hazard, measure])).digest("hex").slice(0, 12);

export const hazardId = (hazard: string) => createHash("sha256").update(hazard).digest("hex").slice(0, 12);

export function libraryReview(business: string, typeId?: string) {
  const key = `${business}/${typeId ?? "all"}`;
  const drops = review.drops[key] ?? {};
  const hidden = new Set(review.hidden[key]);
  return {
    hidden,
    initial: review.initial[key] ?? [],
    level: (hazard: string) => review.levels[hazardId(hazard)] as Level | undefined,
    /** 문장이 없던 줄에 채운 것. 뺄 줄이면 null, 채운 것이 없으면 undefined */
    fill: (jobId: string, concept: string) => review.fills[`${jobId}:${concept}`],
    adds: (jobId: string): FirstTimeSuggestion[] => (review.adds[key]?.[jobId] ?? []).map(row => ({
      source: "supplement", id: "N-" + hazardId(jobId + ":" + row.hazard), hazard: row.hazard, measures: [row.measure],
      task: null, agent: null, harm: null, severity: row.level === "상" ? 4 : row.level === "중" ? 3 : 2, legalBasis: []
    })),
    /** 고친 [위험, 대책]. 뺄 문장이면 null, 그대로 쓰면 undefined */
    find(jobId: string, hazard: string, measure: string): readonly [string, string] | null | undefined {
      const id = pairId(hazard, measure);
      if (drops[jobId]?.includes(id)) return null;
      const copy = review.copies[id];
      if (copy && drops[jobId]?.includes(pairId(copy[0], copy[1]))) return null; // 고친 뒤 문장으로 적은 것
      return copy ? [copy[0], copy[1]] : undefined;
    }
  };
}

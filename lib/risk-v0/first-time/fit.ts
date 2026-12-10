import fitData from "@/lib/risk-v0/first-time/industry-fit.json";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import type { FirstTimeSuggestion } from "./kosha-industries";
import { restaurantDefinition, type IndustryDefinition } from "@/lib/risk-v0/first-time/industries";

// severity·task·agent·harm 은 검수에서 그 짝에만 바꾼 값이다(라이브러리 개념은 다른 업종에서 그대로 쓴다)
type FitSentence = Pick<HazardSuggestion, "hazard" | "measures" | "legalBasis">
  & Partial<Pick<HazardSuggestion, "severity" | "task" | "agent" | "harm">>;
const termFields = ["task", "agent", "harm"] as const;
type FitPair = {
  industry: string; job: string; concept: string; fit: boolean; sentence?: FitSentence;
  review?: string; judgedBy?: string; judgedAt?: string;
  tiebreak?: { decision: string; judgedBy: string; judgedAt: string };
};
const pairs = new Map<string, FitPair>(
  fitData.pairs.map((p) => [`${p.industry}:${p.job}:${p.concept}`, p])
);
const processAliases = new Map<string, string>();
for (const { industry, sourceDefinition } of fitData.reviewedProcessAliases) {
  const source = restaurantDefinition(sourceDefinition);
  if (!source?.fitGroup) throw new Error(`적합표에 연결할 업종 정의가 없습니다(${sourceDefinition})`);
  for (const job of source.jobs) {
    for (const proc of job.procCodes) processAliases.set(`${industry}:${proc}`, `${source.fitGroup}:${job.id}`);
  }
}

export function lookupFitPair(def: IndustryDefinition, job: string, concept: string): FitPair | undefined {
  const source = def.processSource ?? def.id;
  const alias = processAliases.get(`${source}:${job}`);
  return pairs.get(`${source}:${job}:${concept}`)
    ?? (def.fitGroup ? pairs.get(`${def.fitGroup}:${job}:${concept}`) : undefined)
    ?? (alias ? pairs.get(`${alias}:${concept}`) : undefined);
}

export function resolveFit(def: IndustryDefinition, job: string, item: FirstTimeSuggestion):
  { item: FirstTimeSuggestion; useSentence: boolean; reviewed: boolean; termsKey?: string } {
  if (item.source === "kosha") return { item, useSentence: true, reviewed: true };
  const pair = lookupFitPair(def, job, item.id);
  if (pair?.sentence) {
    const sentence = pair.sentence;
    // 낱말을 바꾼 짝은 같은 개념의 다른 공정과 질문을 나누어 쓰지 않도록 묶음 열쇠를 따로 준다
    const changed = termFields.filter((field) => field in sentence);
    const termsKey = changed.length
      ? changed.map((field) => `${field}=${sentence[field]?.code ?? "-"}`).join(",")
      : undefined;
    return { item: { ...item, ...sentence }, useSentence: true, reviewed: true, ...(termsKey ? { termsKey } : {}) };
  }
  const groupPolicies: Readonly<Record<string, string>> = fitData.unreviewed.groups;
  const policy = (def.fitGroup && groupPolicies[def.fitGroup]) || fitData.unreviewed.default;
  return { item, useSentence: pair?.fit ?? (policy === "use-library"), reviewed: pair !== undefined };
}

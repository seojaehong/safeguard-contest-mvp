import fitData from "@/lib/risk-v0/first-time/industry-fit.json";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import type { FirstTimeSuggestion } from "./kosha-industries";
import { restaurantDefinition, type IndustryDefinition } from "@/lib/risk-v0/first-time/industries";

type FitSentence = Pick<HazardSuggestion, "hazard" | "measures" | "legalBasis"> & Partial<Pick<HazardSuggestion, "severity">>;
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

export function resolveFit(def: IndustryDefinition, job: string, item: FirstTimeSuggestion) {
  if (item.source === "kosha") return { item, useSentence: true, reviewed: true };
  const pair = lookupFitPair(def, job, item.id);
  if (pair?.sentence) return { item: { ...item, ...pair.sentence }, useSentence: true, reviewed: true };
  const groupPolicies: Readonly<Record<string, string>> = fitData.unreviewed.groups;
  const policy = (def.fitGroup && groupPolicies[def.fitGroup]) || fitData.unreviewed.default;
  return { item, useSentence: pair?.fit ?? (policy === "use-library"), reviewed: pair !== undefined };
}

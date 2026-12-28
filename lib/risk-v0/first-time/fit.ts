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

function processAlias(def: IndustryDefinition, job: string) {
  return processAliases.get(`${def.processSource ?? def.id}:${job}`);
}

export function isRestaurantJob(def: IndustryDefinition, job: string) {
  return def.fitGroup === "restaurant" || processAlias(def, job)?.startsWith("restaurant:") === true;
}

/** 학교 급식용 라이브러리 문장 중 음식점에서 「주방」으로 읽을 개념 — C-MSD 는 PR C2(261211 운영 점검에서 발견) */
const KITCHEN_CONCEPTS = new Set(["C-OTHER-NONE-COOKING", "C-VISUAL-NONE-COOKING", "C-MSD-NONE-COOKING"]);

export function kitchenHazard(concept: string, hazard: string, restaurant: boolean): string {
  return restaurant && KITCHEN_CONCEPTS.has(concept)
    ? hazard.replaceAll("급식 조리실", "주방").replaceAll("급식 조리장", "주방") : hazard;
}

export function lookupFitPair(def: IndustryDefinition, job: string, concept: string): FitPair | undefined {
  const source = def.jobs.find(j => j.id === job)?.fitIndustry ?? def.processSource ?? def.id;
  const alias = processAlias(def, job);
  if (def.fitGroup === "restaurant" && alias) return pairs.get(`${alias}:${concept}`);
  return pairs.get(`${source}:${job}:${concept}`)
    ?? (def.fitGroup ? pairs.get(`${def.fitGroup}:${job}:${concept}`) : undefined)
    ?? (alias ? pairs.get(`${alias}:${concept}`) : undefined);
}

export function resolveFit(def: IndustryDefinition, job: string, item: FirstTimeSuggestion):
  { item: FirstTimeSuggestion; useSentence: boolean; reviewed: boolean; questionGroup?: string } {
  if (item.source === "kosha" || item.source === "supplement") return { item, useSentence: true, reviewed: true };
  const pair = lookupFitPair(def, job, item.id);
  if (pair?.sentence) {
    const sentence = pair.sentence;
    const resolved = { ...item, ...sentence };
    // 낱말을 바꾼 짝은 바뀐 뒤 낱말로 만든 개념 이름(C-재해-원인물-작업)을 질문 묶음으로 쓴다.
    // 원래 개념의 다른 공정과는 나뉘고, 같은 낱말의 라이브러리 개념과는 한 질문이 된다(같은 문구를 두 번 묻지 않는다).
    const changed = termFields.some((field) => field in sentence);
    const questionGroup = changed
      ? `C-${resolved.harm?.code ?? "OTHER"}-${resolved.agent?.code ?? "NONE"}-${resolved.task?.code ?? "GENERAL"}`
      : undefined;
    return { item: resolved, useSentence: true, reviewed: true, ...(questionGroup ? { questionGroup } : {}) };
  }
  const groupPolicies: Readonly<Record<string, string>> = fitData.unreviewed.groups;
  const policy = (def.fitGroup && groupPolicies[def.fitGroup]) || fitData.unreviewed.default;
  return { item, useSentence: pair?.fit ?? (policy === "use-library"), reviewed: pair !== undefined };
}

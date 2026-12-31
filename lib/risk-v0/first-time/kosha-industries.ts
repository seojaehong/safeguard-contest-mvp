import catalog from "./kosha-industries.json";
import type { IndustryDefinition } from "./industries";
import type { HazardSuggestion } from "../hazard-suggest";

export type FirstTimeSuggestion = HazardSuggestion | (Pick<HazardSuggestion,
  "id" | "hazard" | "measures" | "harm" | "task" | "agent" | "severity" | "legalBasis" | "libraryVersion"
> & ({ source: "kosha"; citation: string } | { source: "supplement"; citation?: string }));

export function koshaIndustry(code: string) {
  return catalog.industries.find(industry => industry.id === code);
}

export function withKoshaJobs(
  definition: IndustryDefinition | undefined,
  industry: ReturnType<typeof koshaIndustry>
): IndustryDefinition | undefined {
  if (!industry || (definition && definition.id !== industry.id)) return definition;
  const existing = definition?.jobs ?? [];
  const jobs = existing.length === 1 && existing[0].id === "unlisted" ? [] : existing;
  const ids = new Set(jobs.map(job => job.id));
  const additional = industry.jobs.filter(job => !ids.has(job.id))
    .map(({ id, label, procCodes }) => ({ id, label, procCodes }));
  return { ...definition, id: industry.id, jobs: [...jobs, ...additional] };
}

type KoshaJob = (typeof catalog.industries)[number]["jobs"][number];

export function koshaSuggestions(job: KoshaJob): FirstTimeSuggestion[] {
  return job.hazards.map(h => ({
    source: "kosha", citation: h.source, id: h.concept, hazard: h.hazard,
    measures: h.measures, harm: { code: h.harmCode, label: h.harmLabel },
    task: null, agent: null, severity: h.severity, legalBasis: []
  }));
}

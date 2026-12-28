import { FIRST_TIME_JOBS } from "@/lib/risk-v0/first-time/choices";
import { processIndustryCode } from "./industry-borrow";
import { displayProcessName } from "./process-names";
import restaurantCatalog from "@/lib/risk-v0/first-time/restaurant-industries.json";

type ReviewedChange = {
  concept: string; before: string;
  replacement?: { hazard: string; measure: string; level: string; basis: string; law: string[] };
};
export type IndustryJob = { reviewLabel?: string; changes?: ReviewedChange[]; id: string; label: string; displayLabel?: string; fitIndustry?: string; concepts?: string[]; procCodes: readonly string[] };
export type ReviewedSentence = {
  job: string; concept: string; beforeHazard: string; beforeMeasure: string;
  hazard: string; measure: string; alsoIn?: string[]; toJob?: string;
  /** 검수에서 바로잡은 처음 제안 수준(상·중·하) */
  level?: string;
};
export type IndustryDefinition = { id: string; reviewedIndustry?: string; wording?: readonly ReviewedSentence[]; jobs: readonly IndustryJob[]; fitGroup?: string; processSource?: string };
export type ReadFirstTimeIndustry = (code: string) => Promise<IndustryDefinition | undefined>;
export type IndustryRow = { sclsf_cd: string; sclsf_nm: string; unit_cd: string | null };
export type ProcessRow = { parent_kind: string; parent_cd: string; proc_cd: string; name: string; seq: number | null };

const restaurants = new Map<string, IndustryDefinition>(restaurantCatalog.map(({ id, fitGroup, jobs }) => [
  id,
  { id, fitGroup, jobs: FIRST_TIME_JOBS.map(job => ({ ...job, procCodes: jobs[job.id] })) }
]));

export function restaurantDefinition(id: string): IndustryDefinition | undefined {
  return restaurants.get(id);
}

export function krasIndustryDefinition(code: string, industries: readonly IndustryRow[], processes: readonly ProcessRow[]): IndustryDefinition | undefined {
  const source = processIndustryCode(code);
  const definition = krasSourceDefinition(source, industries, processes);
  return definition && source !== code ? { ...definition, id: code, processSource: source } : definition;
}

export function krasSourceDefinition(code: string, industries: readonly IndustryRow[], processes: readonly ProcessRow[]): IndustryDefinition | undefined {
  const rows = industries.filter(row => row.sclsf_cd === code);
  if (!rows.length) return undefined;
  const units = new Set(rows.map(row => row.unit_cd));
  const ordered = processes.filter(proc => proc.parent_kind === "sclsf" ? proc.parent_cd === code
    : (proc.parent_kind === "unit" || proc.parent_kind === "construction_unit") && units.has(proc.parent_cd));
  ordered.sort((a, b) => Number(b.parent_kind === "sclsf") - Number(a.parent_kind === "sclsf")
    || a.parent_cd.localeCompare(b.parent_cd) || (a.seq ?? Infinity) - (b.seq ?? Infinity) || a.proc_cd.localeCompare(b.proc_cd));
  const jobs = new Map<string, IndustryJob>();
  for (const proc of ordered) {
    if (jobs.has(proc.proc_cd)) continue;
    const label = displayProcessName(proc.name);
    const letters = [...label];
    jobs.set(proc.proc_cd, { id: proc.proc_cd, label: proc.name, procCodes: [proc.proc_cd],
      ...(letters.length > 20 ? { displayLabel: letters.slice(0, 19).join("") + "…" } : {}) });
  }
  if (!jobs.size) jobs.set("unlisted", { id: "unlisted", label: rows[0].sclsf_nm + " 현장 확인", procCodes: [] });
  return { id: code, jobs: [...jobs.values()] };
}

import "server-only";
import { createHash } from "node:crypto";
import { LedgerServiceError } from "../ledger-error";
import { libraryReview } from "./library-review";
import type { JobOption } from "./industry-search";
import type { IndustryDefinition } from "./industries";
import type { FirstTimeSuggestion } from "./kosha-industries";
import { restaurantDefinition } from "./industries";
import { BUILDING } from "./choices";
import { displayProcessName } from "./process-names";
import plans from "./type-processes.json";
import reviews from "./type-review.json";
import supplements from "./type-hazards.json";

const key = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

export function businessType(business: string, typeId: unknown) {
  if (business === BUILDING.id && typeId === undefined) typeId = BUILDING.typeId;
  if (typeId === undefined) return undefined;
  const plan = plans.find(p => p.industry === business);
  const type = plan?.types.find(t => t.id === typeId);
  if (!plan?.types.length || (!type && typeId !== "all")) {
    throw new LedgerServiceError(400, "BAD_INPUT", "사업 유형을 다시 골라 주세요.");
  }

  // An existing_codes reference is context, not permission to select an optional process.
  const supplement = supplements.find(f => f.industry === business && f.id === typeId);
  const extra = new Map<string, FirstTimeSuggestion[]>();
  const added = (supplement?.jobs ?? []).map(job => {
    // Renamed room-rental jobs keep their published keys, including hashes of new sentences.
    const id = "stableId" in job && typeof job.stableId === "string"
      ? job.stableId : "S-" + key([business, typeId, job.name].join(":"));
    extra.set(id, job.hazards.map(h => ({
      source: "supplement", citation: h.basis?.title ?? undefined,
      id: h.concept_id ?? "N-" + key(id + ":" + h.hazard),
      hazard: h.hazard, measures: [h.measure], task: null, agent: null, harm: null,
      severity: h.level === "상" ? 4 : h.level === "중" ? 3 : 2,
      legalBasis: h.law.map(law => ({ law }))
    })));
    return { id, label: job.name, procCodes: [id] };
  });
  const review = reviews.find(r => r.industry === business && r.typeId === typeId);
  const additions = new Map<string, FirstTimeSuggestion[]>();
  for (const row of review?.add ?? []) {
    const { job, hazard, measure, basis, level, law } = row;
    const items = additions.get(job) ?? [];
    items.push({ source: "supplement", citation: basis || undefined, id: "concept" in row && typeof row.concept === "string" ? row.concept : "N-" + key(job + ":" + hazard),
      hazard, measures: [measure], task: null, agent: null, harm: null, severity: level === "상" ? 4 : level === "중" ? 3 : 2,
      legalBasis: law.map(law => ({ law })) });
    additions.set(job, items);
  }
  // Keep old codes addressable for a carry, even when they no longer appear in the picker.
  const jobs = [...plan.jobs.map(job => ({ ...job, procCodes: [job.id] })), ...added];
  for (const choice of review?.menu ?? []) {
    for (const id of choice.codes) {
      if (!jobs.some(j => j.id === id) && additions.has(id)) jobs.push({ id, label: choice.label, procCodes: [id] });
    }
  }
  const definition: IndustryDefinition = {
    id: business, wording: review?.wording, fitGroup: type && restaurantDefinition(type.id)?.fitGroup,
    jobs: jobs.map(job => ({ ...job, reviewLabel: review?.menu.find(choice => choice.codes.includes(job.id))?.label,
      changes: review?.changes.filter(change => change.job === job.id) }))
  };
  const library = libraryReview(business, typeof typeId === "string" ? typeId : undefined);
  const initial = new Set(review ? review.menu.filter(j => j.initial).flatMap(j => j.codes)
    : [...(type?.processes ?? plan.order), ...extra.keys(), ...library.initial].filter(id => !library.hidden.has(id)));
  if (!initial.size) throw new LedgerServiceError(400, "BAD_INPUT", "하는 일을 골라 주세요.");
  return { definition, initial, also: new Set(type?.also), extra, additions, menu: review?.menu };
}

export function jobChoices(code: string, jobs: JobOption[], selected: ReturnType<typeof businessType>) {
  if (selected?.menu) return selected.menu.map(({ label, codes, initial }): JobOption => ({
    id: codes[0], label, initial, also: !initial, ...(codes.length > 1 ? { codes } : {})
  }));
  const plan = plans.find(p => p.industry === code);
  if (!plan || (!selected && plan.types.length)) return jobs;
  const options = new Map(jobs.map(job => [job.id, job]));
  const groups = new Map(plan.groups.flatMap(g => g.codes.map(id => [id, g] as const)));
  const seen = new Set<string>();
  const choices: JobOption[] = [];
  for (const id of [...plan.order, ...options.keys()]) {
    const job = options.get(id);
    if (!job || seen.has(id)) continue;
    const group = groups.get(id);
    const choice = group && group.codes.every(c => options.has(c))
      ? { id, label: displayProcessName(group.label), codes: group.codes } : job;
    for (const c of choice.codes ?? [id]) seen.add(c);
    choices.push(selected ? { ...choice, initial: (choice.codes ?? [id]).some(c => selected.initial.has(c)), also: selected.also.has(id) } : choice);
  }
  // Stable within each section. Only display order changes, never the draft's process keys.
  return choices.sort((a, b) => Number(!!b.also) - Number(!!a.also) || Number(!!b.initial) - Number(!!a.initial));
}

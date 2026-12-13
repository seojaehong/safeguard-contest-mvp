import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import { GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "./choices";
import { MAX_CONCEPT_QUESTIONS } from "./questions";
import { restaurantDefinition, type ReadFirstTimeIndustry } from "@/lib/risk-v0/first-time/industries";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import { koshaIndustry, koshaSuggestions, withKoshaJobs, type FirstTimeSuggestion } from "./kosha-industries";
import { isRestaurantJob, kitchenHazard, resolveFit } from "./fit";
import { displayProcessName } from "./process-names";
import {
  buildFirstTimeDraft,
  FirstTimeInputError,
  procCodesForAnswers,
  type DraftRow,
  type FirstTimeAnswers
} from "@/lib/risk-v0/first-time/draft";

export type FirstTimeSuggest = {
  (procCd: string): Promise<HazardSuggestion[]>;
  batch?(procCds: string[]): Promise<Map<string, HazardSuggestion[]>>;
};

/** Build the draft in the original process order. Input errors become HTTP 400. */
async function draftFor(answers: FirstTimeAnswers, suggest: FirstTimeSuggest, readIndustry?: ReadFirstTimeIndustry, guest = false) {
  try {
    const industry = koshaIndustry(answers.business);
    const definition = withKoshaJobs(restaurantDefinition(answers.business) ?? await readIndustry?.(answers.business), industry);
    if (!definition || definition.id !== answers.business) throw new FirstTimeInputError("모르는 업종 선택지");
    if (guest) {
      const catalogJobs = answers.customOnly ? 0 : answers.jobs.length || definition.jobs.length;
      if (catalogJobs + (answers.customJob ? 1 : 0) > GUEST_MAX_JOBS) {
        throw new LedgerServiceError(400, "TOO_MANY_JOBS", GUEST_JOB_LIMIT_MESSAGE);
      }
    }
    const byProc = new Map<string, FirstTimeSuggestion[]>();
    const processes = procCodesForAnswers(answers, definition).map(code => {
      const job = industry?.jobs.find(job => job.id === code);
      const reviewed = job ? koshaSuggestions(job) : [];
      return { code, reviewed, needsLibrary: !reviewed.length || !code.startsWith("K") };
    });
    const lookupCodes = processes.filter(proc => proc.needsLibrary).map(proc => proc.code);
    const batch = lookupCodes.length ? await suggest.batch?.(lookupCodes) : undefined;
    const lookup = batch ? (code: string) => batch.get(code) ?? [] : suggest;
    for (const { code, reviewed, needsLibrary } of processes) {
      const library = needsLibrary ? await lookup(code) : [];
      const ids = new Set(reviewed.map(item => item.id));
      byProc.set(code, [...reviewed, ...library.filter(item => !ids.has(item.id))]);
    }
    return { draft: buildFirstTimeDraft(answers, byProc, definition), definition, byProc };
  } catch (error) {
    if (error instanceof FirstTimeInputError) throw new LedgerServiceError(400, "BAD_INPUT", error.message);
    throw error;
  }
}

export async function firstTimeJobs(code: string, readIndustry?: ReadFirstTimeIndustry) {
  const definition = withKoshaJobs(
    restaurantDefinition(code) ?? (/^C?\d{5}$/u.test(code) ? await readIndustry?.(code) : undefined),
    koshaIndustry(code)
  );
  if (!definition || definition.id !== code) throw new LedgerServiceError(400, "BAD_INPUT", "업종을 다시 골라 주세요.");
  return definition.jobs.map(({ id, label: original, displayLabel }) => {
    const label = displayProcessName(original);
    return { id, label, displayLabel, ...(label !== original ? { originalLabel: original } : {}) };
  });
}

export type FirstTimeInput = {
  answers: FirstTimeAnswers;
  suggest: FirstTimeSuggest;
  guest?: true;
  readIndustry?: ReadFirstTimeIndustry;
  searchLibrary?: (term: string) => Promise<Array<{ concept: string; hazard: string }>>;
};

async function similarHazards(
  { draft, definition }: Awaited<ReturnType<typeof draftFor>>,
  customJob: string | undefined, search: FirstTimeInput["searchLibrary"]
) {
  if (!customJob || !search) return undefined;
  // 직접 입력한 일은 음식점 업종 정의(fitGroup)일 때만 주방으로 읽는다 — 다른 공정 선택으로 저장 문장이 바뀌지 않게(PR C 비평 2차).
  const restaurant = definition.fitGroup === "restaurant";
  return (await search(customJob)).map(({ concept, hazard }) => ({ concept, hazard: kitchenHazard(concept, hazard, restaurant) }));
}

export async function firstTimePreview(input: Omit<FirstTimeInput, "answers"> & {
  answers: Pick<FirstTimeAnswers, "business" | "jobs" | "customJob" | "customOnly">;
}) {
  const source = await draftFor({ ...input.answers, presence: {} }, input.suggest, input.readIndustry, input.guest);
  const customJobCandidates = await similarHazards(source, input.answers.customJob, input.searchLibrary);
  return previewOf(source, customJobCandidates);
}

function previewOf(
  { draft, definition, byProc }: Awaited<ReturnType<typeof draftFor>>,
  customJobCandidates: Array<{ concept: string; hazard: string }> | undefined
) {
  const offered = draft.rows.filter(r => !r.placeholder);
  const long = new Set(offered.map(r => r.question.group)).size > MAX_CONCEPT_QUESTIONS;
  // 행 열쇠(공정:개념)별 재해 코드 — 검수에서 짝의 재해를 바꿨으면 바꾼 코드로 묶는다(재해유형 칸과 같은 값)
  const harmCodes = new Map<string, string | null>();
  if (long) {
    for (const job of definition.jobs) {
      for (const proc of job.procCodes) {
        for (const item of byProc.get(proc) ?? []) {
          if (item.source === "safeclaw_taxonomy") continue;
          const key = `${job.id}:${item.id}`;
          if (!harmCodes.has(key)) harmCodes.set(key, resolveFit(definition, job.id, item).item.harm?.code ?? null);
        }
      }
    }
  }
  const jobs = new Map(definition.jobs.map(j => [j.id, j]));
  return {
    qsetVersion: draft.qsetVersion,
    ...(customJobCandidates ? { customJobCandidates } : {}),
    /** 이미 평가한 회차가 있으면 화면이 정기·수시를 묻는다(최초가 아니다) */
    hasEarlierCycles: false,
    rows: offered.map(r => {
      const job = jobs.get(r.jobId);
      const name = r.fields.process ?? "";
      return {
        key: `${r.jobId}:${r.conceptId}`, job: long ? name : job?.displayLabel ?? name,
        ...(job && job.label !== name ? { originalJob: job.label } : {}),
        group: r.question.group, question: r.question.text, hazard: r.fields.hazard ?? "", controlMeasure: r.fields.controlMeasure ?? "",
        ...(long ? { jobId: r.jobId, harmCode: harmCodes.get(`${r.jobId}:${r.conceptId}`) ?? null, harmLabel: r.fields.accidentType ?? "" } : {})
      };
    })
  };
}

// Merge only after applying all per-key answers. Preview and guest drafts keep every key.
function mergeJobHazards(rows: DraftRow[]): DraftRow[] {
  const unique = new Map<string, DraftRow>();
  for (const row of rows) {
    // Generic field-check prompts can stand for unrelated hazards.
    const key = JSON.stringify([row.jobId, row.fields.hazard?.trim(), row.origin.fieldCheck ? row.conceptId : null]);
    const first = unique.get(key);
    if (!first) {
      unique.set(key, row);
      continue;
    }
    (first.origin.mergedOrigins ??= [{ ...first.origin }]).push(row.origin);
    for (const field of ["controlMeasure", "legalRequirement", "accidentType"] as const) {
      const extra = row.fields[field];
      if (!extra || extra === first.fields[field]) continue;
      const lines = [first.fields[field], extra].flatMap(value => value?.split("\n") ?? []);
      first.fields[field] = [...new Set(lines)].join("\n");
    }
    if (row.origin.presence === "unknown") first.origin.presence = "unknown";
    first.needsCheck ||= row.needsCheck;
    if ((row.recommended?.severity ?? 0) > (first.recommended?.severity ?? 0)) first.recommended = row.recommended;
  }
  return [...unique.values()];
}

export async function firstTimeDraft(input: FirstTimeInput) {
  const source = await draftFor(input.answers, input.suggest, input.readIndustry, input.guest);
  const { draft } = source;
  if (input.answers.customConcept) {
    const candidates = await similarHazards(source, input.answers.customJob, input.searchLibrary);
    const chosen = candidates && candidates.slice(0, 5).find(item => item.concept === input.answers.customConcept);
    const row = draft.rows.find(item => item.jobId === "custom");
    if (!row || !chosen) throw new LedgerServiceError(400, "BAD_INPUT", "비슷한 위험이 바뀌었어요. 일을 다시 확인해 주세요.");
    row.conceptId = chosen.concept;
    row.origin.conceptId = chosen.concept;
    row.fields.hazard = chosen.hazard;
  }
  return input.guest ? draft : { ...draft, rows: mergeJobHazards(draft.rows) };
}

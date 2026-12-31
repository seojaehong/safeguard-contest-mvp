import { customNames } from "./custom-job";
import reviews from "./type-review.json";
import { businessType, jobChoices } from "./business-types";
import { libraryReview } from "./library-review";
import type { JobOption } from "./industry-search";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import { BUILDING, GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "./choices";
import { restaurantDefinition, type IndustryDefinition, type ReadFirstTimeIndustry } from "@/lib/risk-v0/first-time/industries";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import { koshaIndustry, koshaSuggestions, withKoshaJobs, type FirstTimeSuggestion } from "./kosha-industries";
import { resolveFit } from "./fit";
import { displayProcessName } from "./process-names";
import {
  buildFirstTimeDraft,
  FirstTimeInputError,
  procCodesForAnswers,
  type FirstTimeAnswers
} from "@/lib/risk-v0/first-time/draft";

export type FirstTimeSuggest = {
  (procCd: string): Promise<HazardSuggestion[]>;
  batch?(procCds: string[]): Promise<Map<string, HazardSuggestion[]>>;
};

/** Build the draft in the original process order. Input errors become HTTP 400. */
async function draftFor(answers: FirstTimeAnswers, suggest: FirstTimeSuggest, readIndustry?: ReadFirstTimeIndustry, guest = false) {
  try {
    if (answers.business === BUILDING.id && answers.typeId === undefined) answers = { ...answers, typeId: BUILDING.typeId };
    const industry = koshaIndustry(answers.business);
    const selected = businessType(answers.business, answers.typeId);
    if (selected && !answers.jobs.length && !answers.customOnly) answers = { ...answers, jobs: [...selected.initial] };
    const legacy = restaurantDefinition(answers.business);
    const manual = answers.customOnly && reviews.some(entry => entry.industry === answers.business);
    let definition: IndustryDefinition | undefined = selected?.definition ?? (manual ? { id: answers.business, jobs: [] }
      : withKoshaJobs(legacy ?? await readIndustry?.(answers.business), industry));
    if (!definition || definition.id !== answers.business) throw new FirstTimeInputError("모르는 업종 선택지");
    if (legacy || !answers.typeId || answers.typeId === "all") {
      // "other" is the retired Korean and Chinese combination, not a business type of its own.
      const typeIds = answers.business === "other" ? ["korean", "chinese"] : [answers.business];
      const reviewed = reviews.filter(entry => legacy ? entry.industry === "91002" && typeIds.includes(entry.typeId) : entry.industry === answers.business);
      const menu = reviewed.flatMap(entry => entry.menu);
      // Old answers name one process code. Read the whole reviewed menu entry, as the current picker does.
      if (reviewed.length) definition = { ...definition, reviewedIndustry: legacy ? "91002" : answers.business, wording: reviewed.flatMap(entry => entry.wording),
        jobs: definition.jobs.map(job => ({ ...job, procCodes: [...new Set(job.procCodes.flatMap(code =>
          [code, ...menu.filter(choice => choice.codes.includes(code)).flatMap(choice => choice.codes)]))] })) };
    }
    if (guest) {
      const catalogJobs = answers.customOnly ? 0 : answers.jobs.length || definition.jobs.length;
      if (catalogJobs + customNames(answers).length > GUEST_MAX_JOBS) {
        throw new LedgerServiceError(400, "TOO_MANY_JOBS", GUEST_JOB_LIMIT_MESSAGE);
      }
    }
    const byProc = new Map<string, FirstTimeSuggestion[]>();
    const missing = libraryReview(answers.business, typeof answers.typeId === "string" ? answers.typeId : undefined);
    const processes = procCodesForAnswers(answers, definition).map(code => {
      const job = industry?.jobs.find(job => job.id === code);
      const reviewed = selected?.extra.get(code) ?? (job ? koshaSuggestions(job) : []);
      return { code, reviewed, needsLibrary: !code.startsWith("S-") && (!reviewed.length || !code.startsWith("K")) };
    });
    const lookupCodes = processes.filter(proc => proc.needsLibrary).map(proc => proc.code);
    const batch = lookupCodes.length ? await suggest.batch?.(lookupCodes) : undefined;
    const lookup = batch ? (code: string) => batch.get(code) ?? [] : suggest;
    for (const { code, reviewed, needsLibrary } of processes) {
      const library = needsLibrary ? await lookup(code) : [];
      const additions = selected?.additions.get(code) ?? missing.adds(code);
      const ids = new Set([...reviewed, ...additions].map(item => item.id));
      byProc.set(code, [...reviewed, ...library.filter(item => !ids.has(item.id)), ...additions]);
    }
    // 같은 위험 문장은 어느 업종이든 표에 한 줄로 합친다. 화면은 이 값으로 표시를 문장에 붙인다
    const sharedHazards = true;
    const read = definition;
    const names = read.jobs.length ? distinctNames(read, await firstTimeJobs(read.id, async () => read, answers.typeId)) : undefined;
    const draft = buildFirstTimeDraft(answers, byProc, definition, sharedHazards, selected?.initial, names);
    return { draft, definition, byProc, sharedHazards };
  } catch (error) {
    if (error instanceof FirstTimeInputError) throw new LedgerServiceError(400, "BAD_INPUT", error.message);
    throw error;
  }
}

/** 고르기 화면에 「정비」와 「○○공장 · 정비」가 함께 있으면 뒤의 일은 온전한 이름을 쓴다. 「정비」로 줄이면 엉뚱한 일을 끄게 된다 */
function distinctNames(definition: IndustryDefinition, options: JobOption[]) {
  const picker = new Map(options.flatMap(option => [...(option.codes ?? [option.id]), ...(option.twins ?? [])].map(code => [code, option.label])));
  const names = new Map<string, string>();
  const owners = new Map([...picker.values()].map(name => [name, new Set([name])]));
  const jobs = definition.jobs.flatMap(job => {
    const own = picker.get(job.id);
    return own ? [{ id: job.id, own, short: job.reviewLabel ?? displayProcessName(job.label) }] : [];
  });
  for (const { own, short } of jobs) owners.set(short, (owners.get(short) ?? new Set()).add(own));
  // 짧은 이름을 두 일이 나눠 쓰게 되면 둘 다 고르기 이름을 쓴다
  for (const { id, own, short } of jobs) if (own !== short && owners.get(short)!.size > 1) names.set(id, own);
  return names;
}

export async function firstTimeJobs(code: string, readIndustry?: ReadFirstTimeIndustry, typeId?: unknown) {
  const selected = businessType(code, typeId);
  const definition = selected?.definition ?? withKoshaJobs(
    restaurantDefinition(code) ?? (/^C?\d{5}$/u.test(code) ? await readIndustry?.(code) : undefined),
    koshaIndustry(code)
  );
  if (!definition || definition.id !== code) throw new LedgerServiceError(400, "BAD_INPUT", "업종을 다시 골라 주세요.");
  const jobs = definition.jobs.map(({ id, label: original, displayLabel }) => {
    const label = displayProcessName(original);
    return { id, label, displayLabel, ...(label !== original ? { originalLabel: original } : {}) };
  });
  const choices = jobChoices(code, jobs, selected);
  if (selected?.menu) return choices;
  const { hidden } = libraryReview(code, typeof typeId === "string" ? typeId : undefined);
  // 하지 않는 일은 묶음 안에서도 빼고, 이름이 같은 일은 한 줄로 보여 준다(제안 화면도 이름으로 묶는다)
  const merged = new Map<string, JobOption>();
  for (const choice of choices) {
    const codes = (choice.codes ?? [choice.id]).filter(id => !hidden.has(id));
    if (!codes.length) continue;
    const name = choice.label;
    const same = merged.get(name);
    // 원래 이름으로도 찾을 수 있게 합친 일의 원래 이름을 함께 남긴다
    const original = [...new Set([same?.originalLabel, choice.originalLabel].filter(Boolean))].join(" / ");
    const before = same?.codes ?? (same ? [same.id] : []);
    // 기본으로 켜는 일과 이름이 같은 추가 일은 두 칸으로 두면 가릴 수 없다. 기본 일만 켜고, 끌 때는 함께 뺀다
    const mixed = same && Boolean(same.initial) !== Boolean(choice.initial);
    const all = !mixed ? [...before, ...codes] : choice.initial ? codes : before;
    const twins = [...(same?.twins ?? []), ...(!mixed ? [] : choice.initial ? before : codes)];
    merged.set(name, { ...(same && !(mixed && choice.initial) ? same : choice), id: all[0], codes: all.length > 1 ? all : undefined,
      twins: twins.length ? twins : undefined, ...(original && { originalLabel: original }) });
  }
  return [...merged.values()].map(({ codes, twins, ...choice }): JobOption => ({ ...choice, ...(codes && { codes }), ...(twins && { twins }) }));
}

export type FirstTimeInput = {
  answers: FirstTimeAnswers;
  suggest: FirstTimeSuggest;
  guest?: true;
  readIndustry?: ReadFirstTimeIndustry;
};

export async function firstTimePreview(input: Omit<FirstTimeInput, "answers"> & {
  answers: Pick<FirstTimeAnswers, "business" | "typeId" | "jobs" | "customJob" | "customJobs" | "customOnly">;
}) {
  const { draft, definition, byProc, sharedHazards } = await draftFor({ ...input.answers, presence: {} }, input.suggest, input.readIndustry, input.guest);
  const offered = draft.rows.filter(r => !r.placeholder);
  const long = new Set(offered.map(r => r.question.group)).size > 40;
  // 행 열쇠(공정:개념)별 재해 코드 — 검수에서 짝의 재해를 바꿨으면 바꾼 코드로 묶는다(재해유형 칸과 같은 값)
  const harmCodes = new Map<string, string | null>();
  if (long) {
    for (const job of definition.jobs) {
      for (const proc of job.procCodes) {
        for (const item of byProc.get(proc) ?? []) {
          if (item.source === "safeclaw_taxonomy") continue;
          const target = definition.wording?.find(row => row.job === job.id && row.concept === item.id)?.toJob ?? job.id;
          const key = `${target}:${item.id}`;
          if (!harmCodes.has(key)) harmCodes.set(key, resolveFit(definition, job.id, item).item.harm?.code ?? null);
        }
      }
    }
  }
  const jobs = new Map(definition.jobs.map(j => [j.id, j]));
  return {
    qsetVersion: draft.qsetVersion,
    /** 이미 평가한 회차가 있으면 화면이 정기·수시를 묻는다(최초가 아니다) */
    hasEarlierCycles: false,
    sharedHazards,
    // 실제로 만들어질 「현장 확인」 줄이 있는 일만 센다. 고른 일 수로 세면 빈 평가표를 만들 수 있다고 보인다
    fieldJobs: new Set(draft.rows.filter(row => row.placeholder && definition.jobs.some(job => job.id === row.jobId)).map(row => row.jobId)).size,
    rows: offered.map(r => {
      const job = jobs.get(r.jobId);
      const name = r.fields.process ?? "";
      return {
        key: `${r.jobId}:${r.conceptId}`, job: name,
        ...(r.alsoIn && { alsoIn: r.alsoIn }),
        ...(job && !job.reviewLabel && job.label !== name ? { originalJob: job.label } : {}),
        group: r.question.group, question: r.question.text, hazard: r.fields.hazard ?? "", controlMeasure: r.fields.controlMeasure ?? "",
        ...(long ? { jobId: r.jobId, harmCode: harmCodes.get(`${r.jobId}:${r.conceptId}`) ?? null, harmLabel: r.fields.accidentType ?? "" } : {})
      };
    })
  };
}

export async function firstTimeDraft(input: FirstTimeInput) {
  const { draft } = await draftFor(input.answers, input.suggest, input.readIndustry, input.guest);
  return draft;
}

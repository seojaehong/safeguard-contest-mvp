import type { FirstTimeSuggestion } from "./kosha-industries";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";
import { restaurantDefinition, type IndustryDefinition } from "@/lib/risk-v0/first-time/industries";
import { isRestaurantJob, kitchenHazard, resolveFit } from "@/lib/risk-v0/first-time/fit";
import { displayProcessName } from "./process-names";
import { parseCustomJob } from "@/lib/risk-v0/first-time/custom-job";
import { recommendedReason } from "@/lib/risk-v0/recommended-reason";

export type BusinessKind = string;
export type JobId = string;
export type Presence = "yes" | "no" | "unknown";

export type FirstTimeAnswers = {
  business: BusinessKind;
  /** 고른 일. 비었으면 해당 업종의 일 전부(「잘 모르겠어요」) */
  jobs: JobId[];
  customJob?: string;
  customOnly?: true;
  customConcept?: string;
  /** `${jobId}:${conceptId}` → 있음·없음·모르겠음. 답하지 않은 행은 「모르겠음」(현장 확인할 곳)으로 본다 */
  presence: Record<string, Presence>;
};

export const QSET_VERSION = "qset-kras-v3";

/** 행마다 원장 raw_values.origin 에 남기는 재현 기록 */
export type FirstTimeOrigin = {
  kind: "first_time";
  qsetVersion: string;
  business: BusinessKind;
  jobId: JobId;
  conceptId: string;
  libraryVersion: number | null;
  source?: string;
  presence: Presence;
  answered: boolean;
  fieldCheck?: true;
  /** 사람이 대책을 고쳤다 — 한 줄이 한 대책이라는 보장이 없어 덱에서 줄이지 않는다 */
  measureEdited?: true;
  /** 초안에 넣은 추천값(261201) — 지금 값과 같으면 「추천값 그대로(사람 확인 전)」 */
  recommended?: Pick<RecommendedRisk, "riskLevel" | "acceptable" | "severity">;
};

/** 처음 만든 평가표의 위험성·허용 여부 추천값(261201 재홍님 결정). 안내일 뿐 — 사용자가 바꿀 수 있다 */
export type RecommendedRisk = {
  riskLevel: "상" | "중" | "하";
  acceptable: "acceptable" | "unacceptable";
  severity: number;
  reason: string;
};

/** 라이브러리 중대성(1~4) → 상·중·하. 4 = 상, 3 = 중, 1~2 = 하. 상·중 = 허용 안 됨, 하 = 허용 */
export function recommendFromSeverity(severity: number | null | undefined): RecommendedRisk | null {
  if (typeof severity !== "number" || !Number.isInteger(severity) || severity < 1 || severity > 4) return null;
  const riskLevel = severity === 4 ? "상" : severity === 3 ? "중" : "하";
  const acceptable = riskLevel === "하" ? "acceptable" : "unacceptable";
  const reason = recommendedReason(riskLevel, severity);
  return { riskLevel, acceptable, severity, reason };
}

export type DraftRow = {
  jobId: JobId;
  conceptId: string;
  /** 위험성·허용 여부 추천값 — 맞는 라이브러리 문장에 중대성이 있을 때만 */
  recommended?: RecommendedRisk;
  /** 「모르겠음」이거나 답하지 않은 행 — 점검의 확인할 곳 */
  needsCheck: boolean;
  /** A field check may remain even after the pair has been reviewed. */
  pendingFit?: true;
  /** 고른 일에 준비된 질문이 없어 넣은 「현장 확인 필요」 행 — 질문으로 묻지 않는다 */
  placeholder?: boolean;
  /** 화면 질문 묶음 — 여러 일에 같은 위험이면 한 번만 묻는다. 맞는 문장은 개념 ID(검수에서 낱말을 바꾼 짝은 바뀐 낱말로 만든 `C-재해-원인물-작업`), 바꾼 문장은 `harm:<위험 이름>`. 자리 행은 "" */
  question: { group: string; text: string };
  fields: Partial<Record<LedgerField, string>>;
  origin: FirstTimeOrigin;
};

export type FirstTimeDraft = { qsetVersion: string; business: BusinessKind; jobs: JobId[]; rows: DraftRow[]; excluded: number };

export class FirstTimeInputError extends Error {}

/** 준비된 질문이 없는 일의 자리 행 개념 ID(라이브러리에 없는 값) */
export const NO_QUESTION_CONCEPT = "C-NO-QUESTION";

function definitionFor(business: BusinessKind, def = restaurantDefinition(business)): IndustryDefinition {
  if (!def || def.id !== business) throw new FirstTimeInputError("모르는 업종 선택지");
  return def;
}

function selectedJobs(ids: readonly string[], def: IndustryDefinition) {
  const selected = new Set(ids);
  const jobs = selected.size ? def.jobs.filter((job) => selected.has(job.id)) : def.jobs;
  if (selected.size && jobs.length !== selected.size) throw new FirstTimeInputError("모르는 일 선택지");
  return jobs;
}

export function procCodesFor(business: BusinessKind, jobId: JobId, def?: IndustryDefinition): string[] {
  const [job] = selectedJobs([jobId], definitionFor(business, def));
  return [...job.procCodes];
}

export function procCodesForAnswers(answers: Pick<FirstTimeAnswers, "business" | "jobs" | "customOnly">, def?: IndustryDefinition): string[] {
  if (answers.customOnly) return [];
  const jobs = selectedJobs(answers.jobs, definitionFor(answers.business, def));
  return [...new Set(jobs.flatMap((job) => job.procCodes))];
}

/** 「(참고) 법 조 — 제목」. 제목만 있으면 제목, 법·조만 있으면 그것 */
function legalText(item: FirstTimeSuggestion): string {
  const refs = item.legalBasis
    .map((ref) => {
      const cite = [ref.law, ref.article, ref.paragraph, ref.item].filter(Boolean).join(" ");
      return [cite, ref.title].filter((s) => s && s.trim()).join(" — ");
    })
    .filter((s) => s.trim());
  return refs.length > 0 ? `(참고) ${refs.join(" · ")}` : "";
}

// A concept can have a reviewed sentence in one process and none in another.
// Its shared question uses only the library vocabulary, never process-specific prose.
function conceptQuestion(item: FirstTimeSuggestion, hazard: string): string {
  // KOSHA rows carry no task·agent labels, so the reviewed sentence is the only thing that tells them apart.
  if (item.source === "kosha") return hazard;
  const labels = [item.task, item.agent, item.harm]
    .filter((term) => term && !["NONE", "GENERAL", "OTHER", "UNKNOWN"].includes(term.code))
    .map((term) => term?.label?.trim())
    .filter((label): label is string => Boolean(label && !["일반", "일반 작업", "없음", "특정 기인물 없음", "기타", "그 밖의"].includes(label)));
  return labels.length ? `${[...new Set(labels)].join(" · ")} 위험` : "이 일에서 따로 확인할 위험";
}

export function buildFirstTimeDraft(
  answers: FirstTimeAnswers,
  suggestionsByProc: ReadonlyMap<string, FirstTimeSuggestion[]>,
  definition?: IndustryDefinition
): FirstTimeDraft {
  const def = definitionFor(answers.business, definition);
  const jobs = answers.customOnly ? [] : selectedJobs(answers.jobs, def);
  const customJob = parseCustomJob(answers.customJob);
  const rows: DraftRow[] = [];
  const offered = new Set<string>();
  let excluded = 0;
  for (const job of jobs) {
    const jobId = job.id;
    const process = displayProcessName(job.label);
    const localizeProcess = (text: string) => process === job.label ? text : text.replaceAll(job.label.trim(), process);
    const restaurantJob = isRestaurantJob(def, jobId);
    const candidates = job.procCodes.flatMap((proc) => suggestionsByProc.get(proc) ?? [])
      .filter((item) => item.source !== "safeclaw_taxonomy")
      .map((item) => resolveFit(def, jobId, item));
    const seen = new Set<string>();
    const restaurant = def.fitGroup === "restaurant";
    // Preserve the legacy restaurant questionnaire's one generic row per named harm.
    const seenGeneric = new Set(["기타", "그 밖의", ...candidates
      .filter((entry) => entry.useSentence)
      .map(({ item }) => item.harm?.label ?? "그 밖의")]);
    let offeredInJob = 0;
    for (const { item, useSentence, reviewed, questionGroup } of candidates) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const unfit = !useSentence;
      const harmLabel = item.harm?.label ?? "그 밖의";
      const sentence = kitchenHazard(item.id, item.hazard, restaurantJob);
      const hazard = localizeProcess(sentence);
      const question = restaurant
        ? (unfit ? { group: `harm:${harmLabel}`, text: `${harmLabel} 위험` } : { group: item.id, text: hazard })
        : { group: questionGroup ?? item.id, text: localizeProcess(conceptQuestion(item, hazard)) };
      if (unfit && restaurant) {
        if (seenGeneric.has(harmLabel)) continue;
        seenGeneric.add(harmLabel);
      }
      offeredInJob += 1;
      const key = `${jobId}:${item.id}`;
      offered.add(key);
      const given = answers.presence[key];
      const presence: Presence = given ?? "unknown";
      if (presence === "no") {
        excluded += 1;
        continue;
      }
      // 맞지 않는 문장의 대책·법령은 다른 현장의 것이라 싣지 않는다
      const fields: Partial<Record<LedgerField, string>> = unfit
        ? { process, hazard: `${process} 중 ${question.text} — 어떤 상황인지 현장에서 확인해 적어 주세요`, identificationMethod: "체크리스트(정해진 질문)" }
        : { process, hazard, controlMeasure: item.measures.join("\n"), identificationMethod: "체크리스트(정해진 질문)" };
      if (item.harm?.label) fields.accidentType = item.harm.label;
      const legal = unfit ? "" : legalText(item);
      if (legal) fields.legalRequirement = legal;
      const recommended = unfit ? null : recommendFromSeverity(item.severity);
      rows.push({
        jobId,
        conceptId: item.id,
        ...(recommended ? { recommended } : {}),
        // 바꾼 문장 행은 「있어요」여도 위험요인 칸이 아직 「현장에서 확인해 적어 주세요」라 확인할 곳으로 남긴다
        needsCheck: unfit || presence === "unknown",
        ...(!restaurant && unfit && !reviewed ? { pendingFit: true as const } : {}),
        question,
        fields,
        origin: {
          kind: "first_time",
          qsetVersion: QSET_VERSION,
          business: answers.business,
          // 다른 업종 공정을 빌려 쓴 업종(industry-borrow)이면 그 출처를 남겨 전후 회차를 가른다
          ...(def.processSource && def.processSource !== answers.business ? { processSource: def.processSource } : {}),
          jobId,
          conceptId: item.id,
          libraryVersion: unfit ? null : item.libraryVersion ?? null,
          ...(item.source === "kosha" ? { source: item.citation } : {}),
          presence,
          answered: given !== undefined,
          ...(unfit && !restaurant ? { fieldCheck: true as const } : {})
        }
      });
    }
    if (offeredInJob === 0) rows.push(checkOnlyRow(answers.business, jobId, process));
  }
  if (customJob) rows.push(checkOnlyRow(answers.business, "custom", customJob));
  // 보여 주지 않은 행에 대한 답은 받지 않는다(열쇠 오타로 「없음」이 사라지는 것을 막는다)
  const stray = Object.keys(answers.presence).filter((k) => !offered.has(k));
  if (stray.length > 0) throw new FirstTimeInputError(`초안에 없는 행에 대한 답 ${stray.length}개`);
  return { qsetVersion: QSET_VERSION, business: answers.business, jobs: [...jobs.map((job) => job.id), ...(customJob ? ["custom"] : [])], rows, excluded };
}

function checkOnlyRow(business: BusinessKind, jobId: JobId, label: string): DraftRow {
  return {
    jobId,
    conceptId: NO_QUESTION_CONCEPT,
    needsCheck: true,
    placeholder: true,
    question: { group: "", text: "" },
    fields: { process: label, hazard: `${label} — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요` },
    origin: {
      kind: "first_time", qsetVersion: QSET_VERSION, business, jobId, conceptId: NO_QUESTION_CONCEPT,
      libraryVersion: null, presence: "unknown", answered: false
    }
  };
}

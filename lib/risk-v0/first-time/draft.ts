import { FIELD_GUIDE } from "./choices";
import type { FirstTimeSuggestion } from "./kosha-industries";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";
import { restaurantDefinition, type IndustryDefinition } from "@/lib/risk-v0/first-time/industries";
import { isRestaurantJob, kitchenHazard, resolveFit } from "@/lib/risk-v0/first-time/fit";
import { displayProcessName } from "./process-names";
import { libraryReview } from "./library-review";
import { customJobId, customNames, parseCustomJobs, type CustomSelection } from "@/lib/risk-v0/first-time/custom-job";
import { recommendedReason } from "@/lib/risk-v0/recommended-reason";

export type BusinessKind = string;
export type JobId = string;
export type Presence = "yes" | "no" | "unknown";

export type FirstTimeAnswers = CustomSelection & {
  business: BusinessKind;
  typeId?: string;
  /** 고른 일. 비었으면 해당 업종의 일 전부(「잘 모르겠어요」) */
  jobs: JobId[];
  customOnly?: true;
  /** `${jobId}:${conceptId}` → 있음·없음·모르겠음. 답하지 않은 행은 「모르겠음」(현장 확인할 곳)으로 본다 */
  presence: Record<string, Presence>;
};

export const QSET_VERSION = "qset-kras-v3";

/** 행마다 원장 raw_values.origin 에 남기는 재현 기록 */
export type FirstTimeOrigin = {
  kind: "first_time";
  qsetVersion: string;
  business: BusinessKind;
  typeId?: string;
  jobId: JobId;
  conceptId: string;
  libraryVersion: number | null;
  source?: string;
  presence: Presence;
  answered: boolean;
  fieldCheck?: true;
  /** 사람이 대책을 고쳤다 — 한 줄이 한 대책이라는 보장이 없어 덱에서 줄이지 않는다 */
  measureEdited?: true;
  defaultAssignment?: boolean;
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

const severityOf = (level: string) => level === "상" ? 4 : level === "중" ? 3 : 2;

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
  alsoIn?: string[];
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

// A reviewed move keeps the source process for evidence, even if only its destination is selected.
function sourceJobs(jobs: IndustryDefinition["jobs"], def: IndustryDefinition) {
  if (!def.wording?.some(row => row.toJob)) return jobs;
  const selected = new Set(jobs.map(job => job.id));
  const sources = new Set(def.wording.filter(row => row.toJob && selected.has(row.toJob)).map(row => row.job));
  return def.jobs.filter(job => selected.has(job.id) || sources.has(job.id));
}

export function procCodesFor(business: BusinessKind, jobId: JobId, def?: IndustryDefinition): string[] {
  const [job] = selectedJobs([jobId], definitionFor(business, def));
  return [...job.procCodes];
}

export function procCodesForAnswers(answers: Pick<FirstTimeAnswers, "business" | "jobs" | "customOnly">, def?: IndustryDefinition): string[] {
  if (answers.customOnly) return [];
  const industry = definitionFor(answers.business, def);
  const jobs = sourceJobs(selectedJobs(answers.jobs, industry), industry);
  return [...new Set(jobs.flatMap((job) => job.procCodes))];
}

/** 「(참고) 법 제43조 제1항·제2항(제목), 제44조(제목)」. 엑셀 칸이 좁아 같은 법과 같은 조 이름은 한 번만 적는다 */
export function legalText(item: Pick<FirstTimeSuggestion, "legalBasis">): string {
  const laws = new Map<string, Map<string, { title: string; parts: Set<string> }>>();
  for (const ref of item.legalBasis) {
    let [law, article, paragraph, sub, title] = [ref.law, ref.article, ref.paragraph, ref.item, ref.title].map(text => text?.trim() ?? "");
    // 검수 자료는 「법 이름 제619조의2 제1항」을 한 칸에 적는다
    const whole = article ? null : /^(.+?) (제\d+조(?:의\d+)?)((?: 제\d+[항호])*)$/u.exec(law);
    if (whole) [law, article, paragraph] = [whole[1], whole[2], [whole[3].trim(), paragraph].filter(Boolean).join(" ")];
    if (!law && !article && !paragraph && !sub && !title) continue;
    const articles = laws.get(law) ?? new Map<string, { title: string; parts: Set<string> }>();
    const key = JSON.stringify([article, title]);
    const entry = articles.get(key) ?? { title, parts: new Set<string>() };
    entry.parts.add([paragraph, sub].filter(Boolean).join(" "));
    articles.set(key, entry);
    laws.set(law, articles);
  }
  const text = [...laws].map(([law, articles]) => [law, [...articles].map(([key, { title, parts }]) => {
    const [article] = JSON.parse(key) as [string];
    const cite = [article, [...parts].filter(Boolean).sort((a, b) => a.localeCompare(b, "ko", { numeric: true })).join("·")].filter(Boolean).join(" ");
    return title && (cite || law) ? `${cite}(${title})` : cite || title;
  }).filter(Boolean).join(", ")].filter(Boolean).join(" ")).join(" / ");
  return text ? `(참고) ${text}` : "";
}

// A concept can have a reviewed sentence in one process and none in another.
// Its shared question uses only the library vocabulary, never process-specific prose.
function conceptQuestion(item: FirstTimeSuggestion): string {
  const labels = [item.task, item.agent, item.harm]
    .filter((term) => term && !["NONE", "GENERAL", "OTHER", "UNKNOWN"].includes(term.code))
    .map((term) => term?.label?.trim())
    .filter((label): label is string => Boolean(label && !["일반", "일반 작업", "없음", "특정 기인물 없음", "기타", "그 밖의"].includes(label)));
  return labels.length ? `${[...new Set(labels)].join(" · ")} 위험` : "이 일에서 따로 확인할 위험";
}

export function buildFirstTimeDraft(
  answers: FirstTimeAnswers,
  suggestionsByProc: ReadonlyMap<string, FirstTimeSuggestion[]>,
  definition?: IndustryDefinition,
  uniqueHazards = false,
  initial?: ReadonlySet<string>,
  /** 고르기 화면과 겹치지 않게 정한 일 이름. 제안·평가표·엑셀이 모두 이 이름을 쓴다 */
  names?: ReadonlyMap<string, string>
): FirstTimeDraft {
  const def = definitionFor(answers.business, definition);
  const jobs = answers.customOnly ? [] : selectedJobs(answers.jobs, def);
  const customJobs = parseCustomJobs(customNames(answers));
  const rows: DraftRow[] = [];
  const offered = new Set<string>();
  const proposed = new Map<string, DraftRow | undefined>();
  let excluded = 0;
  const library = def.wording ? undefined : libraryReview(answers.business, answers.typeId);
  const selected = new Map(jobs.map(job => [job.id, job]));
  for (const job of sourceJobs(jobs, def)) {
    if (library?.hidden.has(job.id)) continue; // 이 업종이 하지 않는 일. 옛 답에 남아 있어도 만들지 않는다
    const requireComplete = !!def.wording || initial?.has(job.id);
    const display = displayProcessName(job.label);
    const original = job.label.trim();
    // Only replace a leading process label. Ordinary nouns in hazard prose can be dictionary keys too.
    const localizeProcess = (text: string) => {
      if (display === job.label || !text.startsWith(original)) return text;
      const rest = text.slice(original.length);
      return !rest || /^ (중|작업|공정|설비|구역)/u.test(rest) ? display + rest : text;
    };
    const restaurantJob = isRestaurantJob(def, job.id);
    const candidates = job.procCodes.flatMap((proc) => (suggestionsByProc.get(proc) ?? [])
      .filter((item) => item.source !== "safeclaw_taxonomy" && (!job.concepts || job.concepts.includes(item.id)))
      // Old restaurant answers use job names. Reviews are stored by industry and process code.
      .map((item) => def.reviewedIndustry ? resolveFit({ ...def, id: def.reviewedIndustry }, proc, item) : resolveFit(def, job.id, item)));
    const seen = new Set<string>();
    const restaurant = def.fitGroup === "restaurant";
    // Preserve the legacy restaurant questionnaire's one generic row per named harm.
    const seenGeneric = new Set(["기타", "그 밖의", ...candidates
      .filter((entry) => entry.useSentence)
      .map(({ item }) => item.harm?.label ?? "그 밖의")]);
    let offeredInJob = 0;
    for (const { item: originalItem, useSentence: fits, reviewed, questionGroup } of candidates) {
      let item = originalItem;
      let useSentence = fits;
      const filled = fits ? undefined : library?.fill(job.id, item.id);
      if (filled === null) {
        // 그 일에서 일어나지 않거나 이미 있는 위험이라 뺀 줄
        // 예전 화면에서 이 줄에 남긴 답은 오류로 막지 않고 버린다
        seen.add(item.id);
        offered.add(`${job.id}:${item.id}`);
        continue;
      }
      if (filled) {
        useSentence = true;
        // 원래 문장의 법령·출처는 다른 현장의 것이라 싣지 않는다
        item = { ...item, source: "supplement", citation: undefined, hazard: filled[0], measures: [filled[1]], severity: severityOf(filled[2]), legalBasis: [] };
      }
      if (requireComplete && (!useSentence || !item.hazard.trim() || !item.measures.join("").trim()
        || item.hazard.includes("현장에서 확인해 적어 주세요"))) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const unfit = !useSentence;
      const harmLabel = item.harm?.label ?? "그 밖의";
      const sentence = kitchenHazard(item.id, item.hazard, restaurantJob);
      let hazard = item.source === "kosha" ? sentence : localizeProcess(sentence);
      const change = job.changes?.find(row => row.concept === item.id && row.before === hazard);
      if (change) {
        if (!("replacement" in change) || !change.replacement) {
          if (!proposed.has(hazard)) proposed.set(hazard, undefined);
          continue;
        }
        const next = change.replacement;
        if (!proposed.has(hazard)) proposed.set(hazard, undefined);
        hazard = next.hazard;
        item = { ...item, source: "supplement", citation: next.basis || undefined, hazard, measures: [next.measure],
          severity: severityOf(next.level), legalBasis: next.law.map(law => ({ law })) };
      }
      // Match both original fields before reserving a sentence or applying a row answer.
      // A shared concept alone does not certify the wording or its use in this job.
      const copy = def.wording?.find(row => row.concept === item.id &&
        (job.procCodes.includes(row.job) || row.alsoIn?.includes(job.id)) &&
        row.beforeHazard === hazard && row.beforeMeasure === item.measures.join("\n"));
      if (def.wording && !copy) {
        // A rejected sentence must not hide a reviewed one that shares its concept.
        seen.delete(item.id);
        continue;
      }
      const fixed = useSentence ? library?.find(job.id, hazard, item.measures.join("\n")) : undefined;
      if (fixed === null) {
        seen.delete(item.id);
        continue;
      }
      if (fixed) {
        hazard = fixed[0];
        item = { ...item, measures: [fixed[1]] };
      }
      const level = useSentence && !restaurant ? library?.level(hazard) : undefined;
      if (level) item = { ...item, severity: severityOf(level) };
      const jobId = copy?.toJob ?? job.id;
      const destination = selected.get(jobId);
      if (!destination) continue;
      // 다른 일로 옮겨 담는 위험은 옮겨 간 일의 이름으로 보인다. 그 일을 꺼야 빠진다
      const process = names?.get(destination.id) ?? destination.reviewLabel ?? displayProcessName(destination.label);
      if (copy) {
        hazard = copy.hazard;
        item = { ...item, measures: [copy.measure], ...(copy.level ? { severity: severityOf(copy.level) } : {}) };
      }
      const question = restaurant
        ? (unfit ? { group: `harm:${harmLabel}`, text: `${harmLabel} 위험` } : { group: item.id, text: hazard })
        : { group: questionGroup ?? item.id, text: item.source === "kosha" || item.source === "supplement" ? hazard : localizeProcess(conceptQuestion(item)) };
      if (unfit && restaurant) {
        if (seenGeneric.has(harmLabel)) continue;
        seenGeneric.add(harmLabel);
      }
      offeredInJob += 1;
      const key = `${jobId}:${item.id}`;
      // A linked table can repeat a sentence across several process codes.
      // Reserve it before applying "no" so it cannot return under another key on save.
      const description = unfit ? `${process} 중 ${question.text} — 어떤 상황인지 현장에서 확인해 적어 주세요` : hazard;
      if (uniqueHazards && proposed.has(description)) {
        const first = proposed.get(description);
        if (first && first.jobId !== jobId && !first.alsoIn?.includes(jobId)) (first.alsoIn ??= []).push(jobId);
        continue;
      }
      offered.add(key);
      const given = answers.presence[key];
      const presence: Presence = given ?? "unknown";
      if (presence === "no") {
        if (uniqueHazards) proposed.set(description, undefined);
        excluded += 1;
        continue;
      }
      // 맞지 않는 문장의 대책·법령은 다른 현장의 것이라 싣지 않는다
      const fields: Partial<Record<LedgerField, string>> = unfit
        ? { process, hazard: description, identificationMethod: "체크리스트(정해진 질문)" }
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
          ...("citation" in item && item.citation ? { source: item.citation } : {}),
          presence,
          answered: given !== undefined,
          ...(unfit && !restaurant ? { fieldCheck: true as const } : {})
        }
      });
      if (uniqueHazards) proposed.set(description, rows[rows.length - 1]);
    }
    if (!requireComplete && offeredInJob === 0) rows.push(checkOnlyRow(answers.business, job.id, names?.get(job.id) ?? job.reviewLabel ?? display));
  }
  customJobs.forEach((name, index) => rows.push(checkOnlyRow(answers.business, customJobId(index), name)));
  // 보여 주지 않은 행에 대한 답은 받지 않는다(열쇠 오타로 「없음」이 사라지는 것을 막는다)
  const stray = Object.keys(answers.presence).filter((k) => !offered.has(k));
  if (stray.some(key => answers.presence[key] === "no")) throw new FirstTimeInputError("화면을 새로고침해 주세요");
  if (stray.length > 0) throw new FirstTimeInputError(`초안에 없는 행에 대한 답 ${stray.length}개`);
  // 번호가 달라도 이름이 같은 일은 처음 나온 자리에 모은다. 표와 엑셀에서 같은 일이 두 번 나오지 않는다
  const order = new Map<string, number>();
  for (const row of rows) if (!order.has(row.fields.process ?? "")) order.set(row.fields.process ?? "", order.size);
  rows.sort((a, b) => order.get(a.fields.process ?? "")! - order.get(b.fields.process ?? "")!);
  if (answers.typeId) for (const row of rows) row.origin.typeId = answers.typeId;
  return { qsetVersion: QSET_VERSION, business: answers.business, jobs: [...jobs.map((job) => job.id), ...customJobs.map((_, index) => customJobId(index))], rows, excluded };
}

function checkOnlyRow(business: BusinessKind, jobId: JobId, label: string): DraftRow {
  return {
    jobId,
    conceptId: NO_QUESTION_CONCEPT,
    needsCheck: true,
    placeholder: true,
    question: { group: "", text: "" },
    fields: { process: label, hazard: FIELD_GUIDE },
    origin: {
      kind: "first_time", qsetVersion: QSET_VERSION, business, jobId, conceptId: NO_QUESTION_CONCEPT,
      libraryVersion: null, presence: "unknown", answered: false
    }
  };
}

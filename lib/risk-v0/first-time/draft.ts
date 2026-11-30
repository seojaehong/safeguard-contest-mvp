// 「처음 만들어요」 — 정해진 질문의 답(선택지 코드) → 평가표 초안 행. 순수 함수다.
// 초안 = F(답 코드, 질문 목록 판, 라이브러리 제안). 같은 입력이면 같은 행·같은 순서(연구 문서 2-2절).
// 위험요인·대책 문장은 021 라이브러리 원문 그대로 쓰고, 위험성 수준·담당·기한은 사람이 정하므로 비워 둔다.
// 서버 전용 — 공정 코드(내부 연결용)가 들어 있으므로 화면 번들에서 import 하지 않는다. 화면 선택지는 FIRST_TIME_CHOICES.
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";
import { FIRST_TIME_BUSINESSES, jobLabel, type FirstTimeBusinessId, type FirstTimeJobId } from "@/lib/risk-v0/first-time/choices";

export type BusinessKind = FirstTimeBusinessId;
export type JobId = FirstTimeJobId;
export type Presence = "yes" | "no" | "unknown";

export type FirstTimeAnswers = {
  business: BusinessKind;
  /** 고른 일. 비었으면 일곱 가지 전부(「잘 모르겠어요」) */
  jobs: JobId[];
  /** `${jobId}:${conceptId}` → 있음·없음·모르겠음. 답하지 않은 행은 「모르겠음」(현장 확인할 곳)으로 본다 */
  presence: Record<string, Presence>;
};

/** 공정 코드는 내부 연결용이다. 화면에는 우리 이름(label)만 낸다(021 원칙 ②). 순서 = 질문 목록 순서(고정) */
export const RESTAURANT_QSET = {
  version: "qset-restaurant-v0",
  businesses: Object.fromEntries(FIRST_TIME_BUSINESSES.map((b) => [b.id, { label: b.label }])) as Record<BusinessKind, { label: string }>,
  jobs: [
    { id: "storage", label: jobLabel("storage"), proc: { korean: "T07285", chinese: "T07278" } },
    { id: "prep", label: jobLabel("prep"), proc: { korean: "T07286", chinese: "T07279" } },
    { id: "cooking", label: jobLabel("cooking"), proc: { korean: "T07287", chinese: "T07280" } },
    { id: "serving", label: jobLabel("serving"), proc: { korean: "T07288", chinese: "T07281" } },
    { id: "washing", label: jobLabel("washing"), proc: { korean: "T07289", chinese: "T07282" } },
    { id: "waste", label: jobLabel("waste"), proc: { korean: "T07290", chinese: "T07283" } },
    { id: "delivery", label: jobLabel("delivery"), proc: { korean: "T07291", chinese: "T07284" } }
  ]
} as const satisfies {
  version: string;
  businesses: Record<BusinessKind, { label: string }>;
  jobs: ReadonlyArray<{ id: JobId; label: string; proc: { korean: string; chinese: string } }>;
};

/** 행마다 원장 raw_values.origin 에 남기는 재현 기록 */
export type FirstTimeOrigin = {
  kind: "first_time";
  qsetVersion: string;
  business: BusinessKind;
  jobId: JobId;
  conceptId: string;
  libraryVersion: number | null;
  presence: Presence;
  answered: boolean;
};

export type DraftRow = {
  jobId: JobId;
  conceptId: string;
  /** 「모르겠음」이거나 답하지 않은 행 — 점검의 확인할 곳 */
  needsCheck: boolean;
  fields: Partial<Record<LedgerField, string>>;
  origin: FirstTimeOrigin;
};

export type FirstTimeDraft = { qsetVersion: string; business: BusinessKind; jobs: JobId[]; rows: DraftRow[]; excluded: number };

export class FirstTimeInputError extends Error {}

function isBusiness(value: unknown): value is BusinessKind {
  return typeof value === "string" && Object.hasOwn(RESTAURANT_QSET.businesses, value);
}

function jobOf(id: string) {
  const job = RESTAURANT_QSET.jobs.find((j) => j.id === id);
  if (!job) throw new FirstTimeInputError("모르는 일 선택지");
  return job;
}

/** 업종·일 → 조회할 공정 코드. 그 밖의 음식점은 한식 → 중식 순으로 합친다 */
export function procCodesFor(business: BusinessKind, jobId: JobId): string[] {
  const job = jobOf(jobId);
  if (business === "korean") return [job.proc.korean];
  if (business === "chinese") return [job.proc.chinese];
  if (business === "other") return [job.proc.korean, job.proc.chinese];
  throw new FirstTimeInputError("모르는 업종 선택지");
}

/** 초안에 필요한 공정 코드 전체(중복 없이, 조회 순서 고정) */
export function procCodesForAnswers(answers: Pick<FirstTimeAnswers, "business" | "jobs">): string[] {
  if (!isBusiness(answers.business)) throw new FirstTimeInputError("모르는 업종 선택지");
  return [...new Set(normalizeJobs(answers.jobs).flatMap((j) => procCodesFor(answers.business, j)))];
}

function normalizeJobs(jobs: JobId[]): JobId[] {
  for (const j of jobs) jobOf(j);
  const picked = jobs.length === 0 ? RESTAURANT_QSET.jobs.map((j) => j.id) : jobs;
  return RESTAURANT_QSET.jobs.map((j) => j.id).filter((id) => picked.includes(id));
}

/** 「(참고) 법 조 — 제목」. 제목만 있으면 제목, 법·조만 있으면 그것 */
function legalText(item: HazardSuggestion): string {
  const refs = item.legalBasis
    .map((ref) => {
      const cite = [ref.law, ref.article, ref.paragraph, ref.item].filter(Boolean).join(" ");
      return [cite, ref.title].filter((s) => s && s.trim()).join(" — ");
    })
    .filter((s) => s.trim());
  return refs.length > 0 ? `(참고) ${refs.join(" · ")}` : "";
}

export function buildFirstTimeDraft(answers: FirstTimeAnswers, suggestionsByProc: ReadonlyMap<string, HazardSuggestion[]>): FirstTimeDraft {
  if (!isBusiness(answers.business)) throw new FirstTimeInputError("모르는 업종 선택지");
  const jobs = normalizeJobs(answers.jobs);
  const rows: DraftRow[] = [];
  const offered = new Set<string>();
  let excluded = 0;
  for (const jobId of jobs) {
    const job = jobOf(jobId);
    const seen = new Set<string>();
    for (const proc of procCodesFor(answers.business, jobId)) {
      for (const item of suggestionsByProc.get(proc) ?? []) {
        // 초안 문장은 021 라이브러리 원문만 — 분류표 확인대기 행(「확인 중」)은 넣지 않는다
        if (item.source !== "library" || seen.has(item.id)) continue;
        seen.add(item.id);
        const key = `${jobId}:${item.id}`;
        offered.add(key);
        const given = answers.presence[key];
        const presence: Presence = given ?? "unknown";
        if (presence === "no") {
          excluded += 1;
          continue;
        }
        const fields: Partial<Record<LedgerField, string>> = {
          process: job.label,
          hazard: item.hazard,
          controlMeasure: item.measures.join("\n"),
          identificationMethod: "체크리스트(정해진 질문)"
        };
        if (item.harm?.label) fields.accidentType = item.harm.label;
        const legal = legalText(item);
        if (legal) fields.legalRequirement = legal;
        rows.push({
          jobId,
          conceptId: item.id,
          needsCheck: presence === "unknown",
          fields,
          origin: {
            kind: "first_time",
            qsetVersion: RESTAURANT_QSET.version,
            business: answers.business,
            jobId,
            conceptId: item.id,
            libraryVersion: item.libraryVersion ?? null,
            presence,
            answered: given !== undefined
          }
        });
      }
    }
  }
  // 보여 주지 않은 행에 대한 답은 받지 않는다(열쇠 오타로 「없음」이 사라지는 것을 막는다)
  const stray = Object.keys(answers.presence).filter((k) => !offered.has(k));
  if (stray.length > 0) throw new FirstTimeInputError(`초안에 없는 행에 대한 답 ${stray.length}개`);
  return { qsetVersion: RESTAURANT_QSET.version, business: answers.business, jobs, rows, excluded };
}

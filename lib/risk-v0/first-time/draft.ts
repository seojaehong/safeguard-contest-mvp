// 「처음 만들어요」 — 정해진 질문의 답(선택지 코드) → 평가표 초안 행. 순수 함수다.
// 초안 = F(답 코드, 질문 목록 판, 라이브러리 제안). 같은 입력이면 같은 행·같은 순서(연구 문서 2-2절).
// 위험요인·대책 문장은 021 라이브러리 원문 그대로 쓰고, 위험성 수준·담당·기한은 사람이 정하므로 비워 둔다.
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";

export type BusinessKind = "korean" | "chinese" | "other";
export type JobId = "storage" | "prep" | "cooking" | "serving" | "washing" | "waste" | "delivery";
export type Presence = "yes" | "no" | "unknown";

export type FirstTimeAnswers = {
  business: BusinessKind;
  /** 고른 일. 비었으면 일곱 가지 전부(「잘 모르겠어요」) */
  jobs: JobId[];
  /** `${jobId}:${conceptId}` → 있음·없음·모르겠음. 답이 없으면 있음으로 본다 */
  presence: Record<string, Presence>;
};

/** 공정 코드는 내부 연결용이다. 화면에는 우리 이름(label)만 낸다(021 원칙 ②). 순서 = 질문 목록 순서(고정) */
export const RESTAURANT_QSET = {
  version: "qset-restaurant-v0",
  businesses: {
    korean: { label: "한식 음식점" },
    chinese: { label: "중식 음식점" },
    other: { label: "그 밖의 음식점" }
  },
  jobs: [
    { id: "storage", label: "재료 받아 보관", proc: { korean: "T07285", chinese: "T07278" } },
    { id: "prep", label: "다듬기·썰기", proc: { korean: "T07286", chinese: "T07279" } },
    { id: "cooking", label: "조리", proc: { korean: "T07287", chinese: "T07280" } },
    { id: "serving", label: "음식 나르기", proc: { korean: "T07288", chinese: "T07281" } },
    { id: "washing", label: "설거지·세척", proc: { korean: "T07289", chinese: "T07282" } },
    { id: "waste", label: "쓰레기 버리기", proc: { korean: "T07290", chinese: "T07283" } },
    { id: "delivery", label: "배달", proc: { korean: "T07291", chinese: "T07284" } }
  ]
} as const satisfies {
  version: string;
  businesses: Record<BusinessKind, { label: string }>;
  jobs: ReadonlyArray<{ id: JobId; label: string; proc: { korean: string; chinese: string } }>;
};

export type DraftRow = {
  jobId: JobId;
  conceptId: string;
  /** 「모르겠음」으로 남긴 행 — 점검의 확인할 곳 */
  needsCheck: boolean;
  fields: Partial<Record<LedgerField, string>>;
  /** 위험성 수준은 사람이 정한다 — 늘 빈 값 */
  scale: Record<string, never>;
};

export type FirstTimeDraft = { qsetVersion: string; business: BusinessKind; jobs: JobId[]; rows: DraftRow[] };

function jobOf(id: string) {
  const job = RESTAURANT_QSET.jobs.find((j) => j.id === id);
  if (!job) throw new Error(`모르는 일 코드: ${id}`);
  return job;
}

/** 업종·일 → 조회할 공정 코드. 그 밖의 음식점은 한식 → 중식 순으로 합친다 */
export function procCodesFor(business: BusinessKind, jobId: JobId): string[] {
  const job = jobOf(jobId);
  if (business === "korean") return [job.proc.korean];
  if (business === "chinese") return [job.proc.chinese];
  if (business === "other") return [job.proc.korean, job.proc.chinese];
  throw new Error(`모르는 업종 코드: ${String(business)}`);
}

/** 초안에 필요한 공정 코드 전체(중복 없이, 조회 순서 고정) */
export function procCodesForAnswers(answers: Pick<FirstTimeAnswers, "business" | "jobs">): string[] {
  return [...new Set(normalizeJobs(answers.jobs).flatMap((j) => procCodesFor(answers.business, j)))];
}

function normalizeJobs(jobs: JobId[]): JobId[] {
  for (const j of jobs) jobOf(j);
  const picked = jobs.length === 0 ? RESTAURANT_QSET.jobs.map((j) => j.id) : jobs;
  return RESTAURANT_QSET.jobs.map((j) => j.id).filter((id) => picked.includes(id));
}

function legalText(item: HazardSuggestion): string {
  const refs = item.legalBasis
    .map((ref) => (ref.title ? ref.title : [ref.law, ref.article, ref.paragraph, ref.item].filter(Boolean).join(" ")))
    .filter((s) => s.trim());
  return refs.length > 0 ? `(참고) ${refs.join(" · ")}` : "";
}

export function buildFirstTimeDraft(answers: FirstTimeAnswers, suggestionsByProc: ReadonlyMap<string, HazardSuggestion[]>): FirstTimeDraft {
  if (!(answers.business in RESTAURANT_QSET.businesses)) throw new Error(`모르는 업종 코드: ${String(answers.business)}`);
  const jobs = normalizeJobs(answers.jobs);
  const rows: DraftRow[] = [];
  for (const jobId of jobs) {
    const job = jobOf(jobId);
    const seen = new Set<string>();
    for (const proc of procCodesFor(answers.business, jobId)) {
      for (const item of suggestionsByProc.get(proc) ?? []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const presence = answers.presence[`${jobId}:${item.id}`] ?? "yes";
        if (presence === "no") continue;
        const fields: Partial<Record<LedgerField, string>> = {
          process: job.label,
          hazard: item.hazard,
          controlMeasure: item.measures.join("\n")
        };
        if (item.harm?.label) fields.accidentType = item.harm.label;
        const legal = legalText(item);
        if (legal) fields.legalRequirement = legal;
        rows.push({ jobId, conceptId: item.id, needsCheck: presence === "unknown", fields, scale: {} });
      }
    }
  }
  return { qsetVersion: RESTAURANT_QSET.version, business: answers.business, jobs, rows };
}

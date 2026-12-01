// 「처음 만들어요」 — 정해진 질문의 답(선택지 코드) → 평가표 초안 행. 순수 함수다.
// 초안 = F(답 코드, 질문 목록 판, 라이브러리 제안). 같은 입력이면 같은 행·같은 순서(연구 문서 2-2절).
// 위험요인·대책 문장은 021 라이브러리 원문 그대로 쓰고, 위험성 수준·담당·기한은 사람이 정하므로 비워 둔다.
// 서버 전용 — 공정 코드(내부 연결용)가 들어 있으므로 화면 번들에서 import 하지 않는다. 화면 선택지는 FIRST_TIME_CHOICES.
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";
import { FIRST_TIME_BUSINESSES, jobLabel, type FirstTimeBusinessId, type FirstTimeJobId } from "@/lib/risk-v0/first-time/choices";
import restaurantFit from "@/lib/risk-v0/first-time/restaurant-fit.json";
import { recommendedReason } from "@/lib/risk-v0/recommended-reason";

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
  version: "qset-restaurant-v2",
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
  /** 고른 일에 준비된 질문이 없어 넣은 「현장 확인 필요」 행 — 질문으로 묻지 않는다 */
  placeholder?: boolean;
  /** 화면 질문 묶음 — 여러 일에 같은 위험이면 한 번만 묻는다. 맞는 문장은 개념 ID, 바꾼 문장은 `harm:<위험 이름>`. 자리 행은 "" */
  question: { group: string; text: string };
  fields: Partial<Record<LedgerField, string>>;
  origin: FirstTimeOrigin;
};

export type FirstTimeDraft = { qsetVersion: string; business: BusinessKind; jobs: JobId[]; rows: DraftRow[]; excluded: number };

export class FirstTimeInputError extends Error {}

/** 준비된 질문이 없는 일의 자리 행 개념 ID(라이브러리에 없는 값) */
export const NO_QUESTION_CONCEPT = "C-NO-QUESTION";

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

/**
 * 음식점 일 × 개념 적합표(restaurant-fit.json) — 공정 연결은 맞지만 021 대표 문장이 제조·건설·돌봄 현장이거나
 * 다른 일의 문장이라(예: 「식자재 창고 입구」는 보관에는 맞고 다듬기에는 안 맞음) 사장님이 답할 수 없는 쌍.
 * 같은 개념도 일에 따라 갈리므로 일 × 개념으로 본다(261201 운영 고치기 화면: 원료 포대·히터 단자함·장비 연료 주입).
 * 음식점용 문장이 라이브러리에 생기면 그 쌍을 fit 으로 바꾼다.
 *
 * 위험 자체는 빼지 않는다(261201 interrogate 3인 — 배달의 교통사고, 다듬기의 끼임 등이 통째로 사라졌다).
 * 문장·대책·법령만 싣지 않고 「일 중 위험 이름 — 현장 확인」 행으로 묻는다.
 */
/** 라이브러리 원문 대신 싣는 음식점 문장(261201 재홍님 B안 — 운영 DB 변경 없이 코드 표로) */
type RestaurantSentence = { hazard: string; measures: string[]; severity: number; legalBasis: HazardSuggestion["legalBasis"] };
const RESTAURANT_SENTENCE: ReadonlyMap<string, RestaurantSentence> = new Map(
  (restaurantFit.pairs as Array<{ job: string; concept: string; fit: boolean; sentence?: RestaurantSentence }>)
    .filter((p) => p.sentence)
    .map((p) => [`${p.job}:${p.concept}`, p.sentence!])
);
const RESTAURANT_UNFIT: ReadonlySet<string> = new Set(
  restaurantFit.pairs.filter((p) => !p.fit && !RESTAURANT_SENTENCE.has(`${p.job}:${p.concept}`)).map((p) => `${p.job}:${p.concept}`)
);

export function isRestaurantUnfit(jobId: JobId, conceptId: string): boolean {
  return RESTAURANT_UNFIT.has(`${jobId}:${conceptId}`);
}

/** 라이브러리 항목에 음식점 문장이 있으면 그 문장으로 바꾼 항목을 돌려준다 */
function withRestaurantSentence(jobId: JobId, item: HazardSuggestion): HazardSuggestion {
  const s = RESTAURANT_SENTENCE.get(`${jobId}:${item.id}`);
  return s ? { ...item, hazard: s.hazard, measures: s.measures, severity: s.severity, legalBasis: s.legalBasis } : item;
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
    // 이 일에 맞는 문장이 이미 있는 위험 이름은 「현장 확인」 행을 따로 만들지 않는다
    const fitHarms = new Set(
      procCodesFor(answers.business, jobId)
        .flatMap((proc) => suggestionsByProc.get(proc) ?? [])
        .filter((it) => it.source === "library" && !isRestaurantUnfit(jobId, it.id))
        .map((it) => it.harm?.label ?? "그 밖의")
    );
    // 「기타」는 질문으로 뜻이 없다(261201 재홍님) — 이름 없는 위험은 묻지 않는다
    const seenGeneric = new Set<string>([...fitHarms, "기타", "그 밖의"]);
    let offeredInJob = 0;
    for (const proc of procCodesFor(answers.business, jobId)) {
      for (const raw of suggestionsByProc.get(proc) ?? []) {
        const item = withRestaurantSentence(jobId, raw);
        // 초안 문장은 021 라이브러리 원문만 — 분류표 확인대기 행(「확인 중」)은 넣지 않는다
        if (item.source !== "library" || seen.has(item.id)) continue;
        seen.add(item.id);
        const unfit = isRestaurantUnfit(jobId, item.id);
        const harmLabel = item.harm?.label ?? "그 밖의";
        if (unfit) {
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
          ? { process: job.label, hazard: `${job.label} 중 ${harmLabel} 위험 — 어떤 상황인지 현장에서 확인해 적어 주세요`, identificationMethod: "체크리스트(정해진 질문)" }
          : { process: job.label, hazard: item.hazard, controlMeasure: item.measures.join("\n"), identificationMethod: "체크리스트(정해진 질문)" };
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
          question: unfit ? { group: `harm:${harmLabel}`, text: `${harmLabel} 위험` } : { group: item.id, text: item.hazard },
          fields,
          origin: {
            kind: "first_time",
            qsetVersion: RESTAURANT_QSET.version,
            business: answers.business,
            jobId,
            conceptId: item.id,
            libraryVersion: unfit ? null : item.libraryVersion ?? null,
            presence,
            answered: given !== undefined
          }
        });
      }
    }
    // 고른 일이 조용히 사라지지 않게 — 준비된 질문이 없으면 「현장 확인 필요」 한 행을 남긴다(묻지 않으므로 offered 에 넣지 않는다)
    if (offeredInJob === 0) {
      rows.push({
        jobId,
        conceptId: NO_QUESTION_CONCEPT,
        needsCheck: true,
        placeholder: true,
        question: { group: "", text: "" },
        fields: {
          process: job.label,
          hazard: `${job.label} — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요`
        },
        origin: {
          kind: "first_time",
          qsetVersion: RESTAURANT_QSET.version,
          business: answers.business,
          jobId,
          conceptId: NO_QUESTION_CONCEPT,
          libraryVersion: null,
          presence: "unknown",
          answered: false
        }
      });
    }
  }
  // 보여 주지 않은 행에 대한 답은 받지 않는다(열쇠 오타로 「없음」이 사라지는 것을 막는다)
  const stray = Object.keys(answers.presence).filter((k) => !offered.has(k));
  if (stray.length > 0) throw new FirstTimeInputError(`초안에 없는 행에 대한 답 ${stray.length}개`);
  return { qsetVersion: RESTAURANT_QSET.version, business: answers.business, jobs, rows, excluded };
}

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
  version: "qset-restaurant-v1",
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
 * 음식점에 맞지 않는 대표 문장을 가진 개념 — 공정 연결은 맞지만(일반 개념) 021 대표 문장이 제조·건설·돌봄 현장이라
 * 음식점 사장님이 「있어요/없어요」를 답할 수 없다(261201 운영 드라이런: 재료 보관에 곤돌라·원목·지게차가 나옴).
 * 음식점용 문장이 라이브러리에 생기면 이 목록에서 뺀다.
 *
 * 위험 자체는 빼지 않는다(261201 interrogate 3인 — 배달의 교통사고, 다듬기의 끼임 등이 통째로 사라졌다).
 * 문장·대책·법령만 싣지 않고 「일 중 위험 이름 — 현장 확인」 행으로 묻는다.
 */
export const RESTAURANT_UNFIT_CONCEPTS: ReadonlySet<string> = new Set([
  "C-BURN-HOT_SURFACE-CHEM_HANDLING", // 주조 용탕
  "C-BURN-NONE-GENERAL", // 알루미늄 용탕
  "C-BURN-NONE-MATERIAL_HANDLING", // 산·알칼리 시약
  "C-CAUGHT_IN-NONE-GENERAL", // 윈치 드럼
  "C-COLLISION-STRUCTURE-GENERAL", // 파일 더미·지게차
  "C-COLLISION-VEHICLE-GENERAL", // 덤프트럭
  "C-CUT-HAND_TOOL-CHEM_HANDLING", // 세척 탱크 찌꺼기·드라이버
  "C-CUT-HAND_TOOL-GENERAL", // 가죽 다듬기
  "C-CUT-NONE-GENERAL", // 원자재 철제 밴드
  "C-ELECTRIC-NONE-GENERAL", // 배수 펌프
  "C-FALL_HEIGHT-LIFT-GENERAL", // 곤돌라·리프트
  "C-MSD-NONE-CHEM_HANDLING", // 염료·약품 통
  "C-MSD-NONE-GENERAL", // 부품 상자
  "C-OTHER-NONE-CHEM_HANDLING", // 그라우팅 약액
  "C-OTHER-NONE-GENERAL", // 가정 방문 돌봄
  "C-PSYCHOSOCIAL-PERSON-CUSTOMER_SERVICE", // 상담 창구 민원인
  "C-SLIP_TRIP-HEAVY_LOAD-MATERIAL_HANDLING", // 가설 통로
  "C-STRUCK_FALLING-HEAVY_LOAD-GENERAL", // 천장크레인
  "C-STRUCK_FALLING-STRUCTURE-MATERIAL_HANDLING", // 원목 묶음
  "C-TRAFFIC-NONE-GENERAL" // 택배 집하장
]);

export function buildFirstTimeDraft(answers: FirstTimeAnswers, suggestionsByProc: ReadonlyMap<string, HazardSuggestion[]>): FirstTimeDraft {
  if (!isBusiness(answers.business)) throw new FirstTimeInputError("모르는 업종 선택지");
  const jobs = normalizeJobs(answers.jobs);
  const rows: DraftRow[] = [];
  const offered = new Set<string>();
  let excluded = 0;
  for (const jobId of jobs) {
    const job = jobOf(jobId);
    const seen = new Set<string>();
    const seenGeneric = new Set<string>();
    let offeredInJob = 0;
    for (const proc of procCodesFor(answers.business, jobId)) {
      for (const item of suggestionsByProc.get(proc) ?? []) {
        // 초안 문장은 021 라이브러리 원문만 — 분류표 확인대기 행(「확인 중」)은 넣지 않는다
        if (item.source !== "library" || seen.has(item.id)) continue;
        seen.add(item.id);
        const unfit = RESTAURANT_UNFIT_CONCEPTS.has(item.id);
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
        rows.push({
          jobId,
          conceptId: item.id,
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

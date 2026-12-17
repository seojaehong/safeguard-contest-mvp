// 법정 기록(FR-13) — 근로자 참여(ra_participation)·공유(ra_sharing) 입력의 값 목록과 검사.
// 값 목록은 013 의 check 와 같고, 표시 이름은 013 주석(2026-11-23 법제처 원문 대조)의 구절이다.
//   · 참여 단계: 고시 제6조① 1~4호 · 참여 방법: 시행규칙 제37조의2(사업장 순회 점검이 기본, 설문·면담·그 밖의 방법)
//   · 공유 시점: 시행규칙 제37조의3(실시 전 = 일정, 실시 후 = 결과) · 공유 방법: 고시 제17조① 1~7호 · ② 신규·작업 변경 근로자
// ★ 근로자 실명은 받지 않는다(PRD §13-3 미결 — 이번엔 역할·인원수만). 이름 칸으로 보이는 키가 오면 거절한다.
import { NO_FURTHER_ACTION, parseLooseDate, PARTICIPATION_STAGES } from "@/lib/risk-v0/quality";

export const PARTICIPATION_METHODS = [
  { key: "site_walkthrough", label: "사업장 순회 점검" },
  { key: "survey", label: "설문조사" },
  { key: "interview", label: "면담" },
  { key: "other", label: "그 밖의 방법" }
] as const;

export const COURSE_LABEL = { regular: "정기교육", hire: "채용 시 교육", change: "작업내용 변경 시 교육" } as const;

export const SHARING_TIMINGS = [
  { key: "before", label: "실시 전(일정)" },
  { key: "after", label: "실시 후(결과)" }
] as const;

export const SHARING_METHODS = [
  { key: "safety_education", label: "안전보건교육" },
  { key: "briefing_session", label: "설명회" },
  { key: "posting", label: "사업장 게시" },
  { key: "document", label: "문서 전달" },
  { key: "periodic_meeting", label: "작업 전 안전점검회의(TBM) 등 정기 회의" },
  { key: "electronic", label: "전자적 방법(문자·SNS 등)" },
  { key: "other_explicit", label: "그 밖에 입증 가능한 명시적 방법" }
] as const;

export { PARTICIPATION_STAGES };

/** 실명·명부로 보이는 입력 키 — 받지 않는다 */
export const NAME_KEYS = ["participantNames", "participants", "names", "workerNames", "rosterRef", "roster", "audienceNames"] as const;

const keys = <T extends readonly { key: string }[]>(list: T) => list.map((x) => x.key) as string[];

export type RecordError = { field: string; message: string };

function dateTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const day = text.slice(0, 10);
  const instant = new Date(day + "T00:00:00Z");
  if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== day) return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return `${text}T00:00:00+09:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/u.test(text) && !Number.isNaN(Date.parse(text))) return text;
  return null;
}

function count(value: unknown, required: boolean): number | null | undefined {
  if (value === undefined || value === null || value === "") return required ? undefined : null;
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/u.test(value.trim()))) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : undefined;
}

function tri(value: unknown): boolean | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

const short = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export function nameKeysIn(body: Record<string, unknown>): string[] {
  return NAME_KEYS.filter((k) => k in body);
}

export type ParticipationInput = {
  stage: string;
  method: string;
  method_detail: string;
  walkthrough_exception_reason: string | null;
  held_at: string;
  participant_count: number;
  participant_roles: string;
  /** 도급인·수급인 소속별 인원(020). 보낸 때만 싣는다 — 020 을 적용하지 않은 DB 에 모르는 칸을 보내지 않게 */
  principal_worker_count?: number;
  contractor_worker_count?: number;
  worker_rep_requested: boolean | null;
  worker_rep_participated: boolean | null;
  note: string;
};

/** 도급인·수급인 위험성평가 실시 방식(고시 제5조②~④) — joint = 공동 실시, separate = 각각 실시. 빈칸 = 도급 관계 기록 안 함 */
export const CONTRACT_ASSESSMENT_MODES = [
  { key: "joint", label: "도급인·수급인 공동 실시" },
  { key: "separate", label: "도급인·수급인 각각 실시" }
] as const;
export type ContractAssessmentMode = (typeof CONTRACT_ASSESSMENT_MODES)[number]["key"];

export function parseContractAssessmentMode(value: unknown): { value: ContractAssessmentMode | null } | { error: RecordError } {
  if (value === undefined || value === null || String(value).trim() === "") return { value: null };
  const text = String(value).trim();
  if ((keys(CONTRACT_ASSESSMENT_MODES) as string[]).includes(text)) return { value: text as ContractAssessmentMode };
  return { error: { field: "contractAssessmentMode", message: "도급 평가 방식은 joint(공동)·separate(각각)·빈칸" } };
}

export function parseParticipation(body: Record<string, unknown>): { value: ParticipationInput } | { errors: RecordError[] } {
  const errors: RecordError[] = [];
  if (!keys(PARTICIPATION_STAGES).includes(String(body.stage))) errors.push({ field: "stage", message: "참여 단계는 고시 제6조① 네 단계 중 하나" });
  if (!keys(PARTICIPATION_METHODS).includes(String(body.method))) errors.push({ field: "method", message: "참여 방법은 순회 점검·설문조사·면담·그 밖의 방법" });
  const heldAt = dateTime(body.heldAt);
  if (!heldAt) errors.push({ field: "heldAt", message: "일시는 YYYY-MM-DD 또는 시간대가 붙은 ISO 시각" });
  const participants = count(body.participantCount, true);
  if (participants === undefined || participants === null) errors.push({ field: "participantCount", message: "참여 인원(0 이상 정수)이 필요하다" });
  const principal = count(body.principalWorkerCount, false);
  const contractor = count(body.contractorWorkerCount, false);
  if (principal === undefined) errors.push({ field: "principalWorkerCount", message: "도급인 소속 인원은 0 이상 정수 또는 빈칸" });
  if (contractor === undefined) errors.push({ field: "contractorWorkerCount", message: "수급인 소속 인원은 0 이상 정수 또는 빈칸" });
  else if (typeof participants === "number" && (principal ?? 0) + (contractor ?? 0) > participants)
    errors.push({ field: "contractorWorkerCount", message: "도급인·수급인 소속 인원의 합이 참여 인원보다 많다" });
  const requested = tri(body.workerRepRequested);
  const participated = tri(body.workerRepParticipated);
  if (requested === undefined) errors.push({ field: "workerRepRequested", message: "근로자대표 요구 여부는 true·false·빈칸" });
  if (participated === undefined) errors.push({ field: "workerRepParticipated", message: "근로자대표 참여 여부는 true·false·빈칸" });
  // MOEL guide pp. 28–29: preserve the evidence reference alongside the consultation.
  if (body.consultation != null && typeof body.consultation !== "string") errors.push({ field: "consultation", message: "근로자대표 협의 내용은 글자로 적어 주세요." });
  const consultation = typeof body.consultation === "string" ? body.consultation.trim() : "";
  const note = [String(body.note ?? "").trim(), consultation && `대표 협의(일정·범위·방법) · ${consultation}`].filter(Boolean).join("\n");
  if (note.length > 2000) errors.push({ field: "note", message: "참여 증빙 위치와 대표 협의 기록을 합쳐 2000자 이내로 적어 주세요." });
  const detail = short(body.methodDetail, 500);
  if (body.method === "other" && !detail) errors.push({ field: "methodDetail", message: "그 밖의 방법이면 방법을 적는다" });
  if (errors.length) return { errors };
  return {
    value: {
      stage: String(body.stage),
      method: String(body.method),
      method_detail: detail,
      walkthrough_exception_reason: short(body.walkthroughExceptionReason, 1000) || null,
      held_at: heldAt!,
      participant_count: participants as number,
      participant_roles: short(body.participantRoles, 200),
      ...(typeof principal === "number" ? { principal_worker_count: principal } : {}),
      ...(typeof contractor === "number" ? { contractor_worker_count: contractor } : {}),
      worker_rep_requested: requested as boolean | null,
      worker_rep_participated: participated as boolean | null,
      note
    }
  };
}

export const RESULT_TOPICS = "유해·위험 요인, 위험성 수준, 개선대책, 이행 결과";

export function evidenceStrings(refs: unknown): string[] {
  if (!Array.isArray(refs)) return [];
  return refs.flatMap((ref: unknown) => typeof ref === "string" && ref.trim() ? [ref.trim()] : []);
}

export type SharingInput = {
  timing: string;
  method: string;
  method_detail: string;
  shared_at: string;
  audience: string;
  audience_count: number | null;
  for_new_or_changed_workers: boolean;
  evidence_refs: (string | { resultConfirmed: true })[];
  note: string;
};

export function parseSharing(body: Record<string, unknown>, educationRecord = false): { value: SharingInput } | { errors: RecordError[] } {
  const errors: RecordError[] = [];
  if (typeof body.timing !== "string" || !keys(SHARING_TIMINGS).includes(body.timing)) errors.push({ field: "timing", message: "공유 시점은 실시 전·실시 후 중 하나입니다." });
  if (typeof body.method !== "string" || !keys(SHARING_METHODS).includes(body.method)) errors.push({ field: "method", message: "공유 방법은 고시 제17조① 일곱 가지 중 하나" });
  const sharedAt = dateTime(body.sharedAt);
  if (!sharedAt) errors.push({ field: "sharedAt", message: "일시는 YYYY-MM-DD 또는 시간대가 붙은 ISO 시각" });
  const audience = typeof body.audience === "string" ? short(body.audience, 200) : "";
  if (!audience) errors.push({ field: "audience", message: "대상(직무·부서 등, 이름 아님)이 필요하다" });
  const audienceCount = count(body.audienceCount, false);
  if (audienceCount === undefined) errors.push({ field: "audienceCount", message: "대상 인원은 0 이상 정수" });
  let detail = short(body.methodDetail, 500);
  let note = short(body.note, 2000);
  if (body.method === "other_explicit" && !detail) errors.push({ field: "methodDetail", message: "그 밖의 방법이면 방법을 적는다" });
  const refs: unknown[] = Array.isArray(body.evidenceRefs) ? body.evidenceRefs : [];
  if (refs.some(ref => typeof ref !== "string"))
    errors.push({ field: "evidenceRefs", message: "증빙 위치는 글자로 적어 주세요." });
  const evidence = evidenceStrings(refs);
  if (body.timing === "after" && body.resultConfirmed !== undefined && typeof body.resultConfirmed !== "boolean")
    errors.push({ field: "resultConfirmed", message: "네 항목을 모두 공유했는지 확인해 주세요." });
  if (educationRecord || body.course !== undefined || body.instructorRole !== undefined || body.materialId !== undefined) {
    const course = body.course;
    if (body.method !== "safety_education" || typeof course !== "string" || !Object.hasOwn(COURSE_LABEL, course)) {
      errors.push({ field: "course", message: "안전보건교육의 교육 종류를 골라 주세요." });
    } else detail = COURSE_LABEL[course as keyof typeof COURSE_LABEL];
    const role = typeof body.instructorRole === "string" ? body.instructorRole.trim() : "";
    if (!role || role.length > 200) errors.push({ field: "instructorRole", message: "교육자 역할을 200자 이내로 적어 주세요." });
    note = `교육자 역할 · ${role}`;
    if (!audienceCount) errors.push({ field: "audienceCount", message: "교육을 받은 인원을 1명 이상 적어 주세요." });
    if (typeof body.materialId === "string" && body.materialId.trim()) evidence.push(`사용 교안 · ${body.materialId.trim()}`);
    else if (body.materialId != null && typeof body.materialId !== "string") errors.push({ field: "materialId", message: "교육 교안을 다시 골라 주세요." });
  }
  if (body.artifactId !== undefined) {
    if (body.timing !== "after" || body.method === "safety_education" || typeof body.artifactId !== "string" || !body.artifactId.trim())
      errors.push({ field: "artifactId", message: "결과 공유 기록에 사용할 전파본을 골라 주세요." });
    else evidence.push(`사용 전파본 · ${body.artifactId.trim()}`);
  }
  if (evidence.length > 10 || evidence.some((v) => v.length > 500)) errors.push({ field: "evidenceRefs", message: "증빙은 10개, 각 500자 이내" });
  if (errors.length) return { errors };
  return {
    value: {
      timing: String(body.timing),
      method: String(body.method),
      method_detail: detail,
      shared_at: sharedAt!,
      audience,
      audience_count: audienceCount as number | null,
      for_new_or_changed_workers: body.forNewOrChangedWorkers === true || body.forNewOrChangedWorkers === "true",
      // Only a structured marker can confirm results. Legacy free text stays evidence.
      evidence_refs: body.timing === "after" && body.resultConfirmed === true ? [...evidence, { resultConfirmed: true }] : evidence,
      note
    }
  };
}

export const TBM_LOG_LABEL = "작업 전 안전회의 일지";

export function isResultSharingMethod(record: { timing: string; method: string; evidence_refs?: unknown }): boolean {
  return record.timing === "after" && keys(SHARING_METHODS).includes(record.method)
    && Array.isArray(record.evidence_refs) && record.evidence_refs.some((ref: unknown) =>
      typeof ref === "object" && ref !== null && "resultConfirmed" in ref && ref.resultConfirmed === true);
}

export function parseTbmLog(body: Record<string, unknown>, task: string, hazard: string): ReturnType<typeof parseSharing> {
  const invalid = (field: string, message: string) => ({ errors: [{ field, message }] });
  if (!task || !hazard || body.taskLabel !== task || body.hazard !== hazard)
    return invalid("assessmentId", "작업이나 위험 내용이 달라졌습니다. 평가표를 다시 확인해 주세요.");
  const date = typeof body.workDate === "string" ? body.workDate : "";
  const instant = new Date(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || !Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== date)
    return invalid("workDate", "작업일을 확인해 주세요.");
  const validCount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const { principalCount, contractorCount } = body;
  if (!validCount(principalCount) || !validCount(contractorCount) || principalCount + contractorCount < 1 || principalCount + contractorCount > 2147483647)
    return invalid("audienceCount", "참석 인원을 소속별로 적어 주세요. 참석자가 한 명 이상이어야 합니다.");
  const role = typeof body.facilitator === "string" ? body.facilitator.trim() : "";
  if (!role || role.length > 100 || body.confirmed !== true)
    return invalid("confirmed", "진행 역할을 적고 실제로 공유한 내용을 확인해 주세요.");
  const audience = `도급인 ${principalCount}명 · 수급인 ${contractorCount}명`;
  const parsed = parseSharing({ timing: "after", method: "periodic_meeting", sharedAt: date, audience,
    audienceCount: principalCount + contractorCount, resultConfirmed: body.resultConfirmed, evidenceRefs: [`평가 행 ${body.assessmentId}`] });
  if ("errors" in parsed) return parsed;
  return { value: { ...parsed.value, method_detail: TBM_LOG_LABEL, note: `${task} — ${hazard} · 진행 ${role} · 공유 확인` } };
}

// ── 노동부 안내서(2026.12.) 61쪽 — 평가 결과로 남길 다섯 항목 입력 확인 ──
// 저장된 칸이 채워졌는지만 본다(명단·서명부 등 사람 확인은 하지 않는다). 기존 「참여·공유·교육 3가지」 세기와 별개다.
type RecordPerson = {
  stage: string; participant_count: number; participant_roles: string; held_at: string;
  worker_rep_requested?: boolean | null; worker_rep_participated?: boolean | null;
};
type RecordAssessment = {
  id: string; fields: Record<string, string | undefined>; scale: Record<string, unknown>;
  acceptable: string; ops?: { needsImprovement?: string | null };
};
type RecordAction = { assessment_id: string; measure: string; status: string };

export function recordProgress(
  cycle: { conducted_from?: string | null; person_in_charge?: string | null } | null,
  participation: RecordPerson[], rows: RecordAssessment[], actions: RecordAction[], today: string
): { label: string; recorded: boolean }[] {
  const people = participation.filter((p) => p.participant_count > 0 && p.participant_roles?.trim() && p.held_at);
  // 대표 요구 여부를 한 번이라도 적었고, 요구했는데 참여가 확인되지 않은 기록이 없어야 한다(RQ-P04·P05 와 같은 기준)
  const represented = people.some((p) => typeof p.worker_rep_requested === "boolean")
    && !participation.some((p) => p.worker_rep_requested && p.worker_rep_participated !== true);
  const byRow = new Map<string, RecordAction[]>();
  for (const action of actions) byRow.set(action.assessment_id, [...(byRow.get(action.assessment_id) ?? []), action]);
  const every = (predicate: (row: RecordAssessment) => boolean) => rows.length > 0 && rows.every(predicate);
  const pastDate = (value: unknown) => { const date = parseLooseDate(value); return date !== null && date <= today; };
  return [
    { label: "실시 시기·담당자", recorded: Boolean(cycle?.conducted_from?.trim() && cycle.person_in_charge?.trim()) },
    { label: "참여 근로자·근로자대표", recorded: represented && PARTICIPATION_STAGES.every((s) => people.some((p) => p.stage === s.key)) },
    { label: "유해·위험 요인", recorded: every((r) => Boolean(r.fields.hazard?.trim())) },
    { label: "위험성 수준 결정 결과", recorded: every((r) => Boolean(String(r.scale.riskLevel ?? "").trim() || r.ops?.needsImprovement)) },
    { label: "개선대책 수립 내용·이행 결과", recorded: every((r) => {
      const group = byRow.get(r.id);
      if (group) return group.every((a) => Boolean(a.measure.trim()) && ["evidence_submitted", "effect_verified"].includes(a.status));
      const measure = r.fields.controlMeasure?.trim();
      if (!measure) return false;
      if (NO_FURTHER_ACTION.test(measure)) return r.acceptable === "acceptable" || r.ops?.needsImprovement === "no";
      return pastDate(r.fields.completedDate) || pastDate(r.fields.verificationDate);
    }) }
  ];
}

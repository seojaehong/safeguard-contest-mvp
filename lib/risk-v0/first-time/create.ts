// 「처음 만들어요」 초안 → 새 최초 회차. 원장 서비스의 기존 동작(회차 만들기·행 추가·회차 척도)만 이어 부른다.
// 행은 원본 파일이 없으므로 앵커 없이 들어가고, 확정 때 위험요인 id 를 받는다(addAssessment 와 같은 길).
import type { HazardSuggestResult, HazardSuggestQuery } from "@/lib/risk-v0/hazard-suggest";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-service";
import type { ScaleId } from "@/lib/risk-v0/scale-registry";
import {
  buildFirstTimeDraft,
  procCodesForAnswers,
  RESTAURANT_QSET,
  type BusinessKind,
  type FirstTimeAnswers,
  type JobId,
  type Presence
} from "@/lib/risk-v0/first-time/draft";

/** 처음 하는 소규모 사업장 기본 척도 — 3단계 판단(상·중·하). 결과 화면에서 바꿀 수 있다(연구 문서 6절 3번) */
export const FIRST_TIME_SCALE: ScaleId = "three_level_v1";

type Scope = { organizationId: string; siteId: string };
type ServicePart = {
  createCycle(userId: string, scope: Scope, input: { cycleLabel: string; assessmentType: string }): Promise<{ cycle: { id: string } }>;
  addAssessment(userId: string, scope: Scope, input: { cycleId: string; fields: Record<string, unknown> }): Promise<unknown>;
  setCycleScale(userId: string, scope: Scope, input: { cycleId: string; choice: unknown }): Promise<unknown>;
};
type Suggest = (query: HazardSuggestQuery) => Promise<HazardSuggestResult>;

const PRESENCE: readonly Presence[] = ["yes", "no", "unknown"];
const MAX_KEY = 120;

function bad(message: string): never {
  throw new LedgerServiceError(400, "BAD_INPUT", message);
}

/** 요청 본문 → 답. 선택지 코드만 받고 글자는 받지 않는다(이름·연락처 칸 없음) */
export function parseFirstTimeAnswers(raw: unknown): FirstTimeAnswers {
  const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const business = body.business;
  if (typeof business !== "string" || !(business in RESTAURANT_QSET.businesses)) bad("업종을 골라 주세요");
  if (!Array.isArray(body.jobs)) bad("하는 일 목록이 없다");
  const jobIds = RESTAURANT_QSET.jobs.map((j) => j.id) as readonly string[];
  const jobs = body.jobs.map((j) => (typeof j === "string" && jobIds.includes(j) ? (j as JobId) : bad(`모르는 일: ${String(j)}`)));
  const presence: Record<string, Presence> = {};
  const rawPresence = typeof body.presence === "object" && body.presence !== null ? (body.presence as Record<string, unknown>) : {};
  for (const [key, value] of Object.entries(rawPresence)) {
    if (key.length > MAX_KEY || !/^[a-z]+:[A-Za-z0-9_.:-]+$/u.test(key)) bad("있음·없음 답의 열쇠가 올바르지 않다");
    if (!PRESENCE.includes(value as Presence)) bad("있음·없음·모르겠음 중 하나여야 한다");
    presence[key] = value as Presence;
  }
  return { business: business as BusinessKind, jobs, presence };
}

export async function createFirstTimeCycle(
  service: ServicePart,
  suggest: Suggest,
  userId: string,
  scope: Scope,
  input: { answers: FirstTimeAnswers; today: string }
): Promise<{ cycleId: string; rowCount: number; needsCheck: number; qsetVersion: string }> {
  const byProc = new Map<string, HazardSuggestResult["items"]>();
  // 공정마다 한 번, 순서 고정(재현)
  for (const procCd of procCodesForAnswers(input.answers)) byProc.set(procCd, (await suggest({ procCd })).items);
  const draft = buildFirstTimeDraft(input.answers, byProc);
  if (draft.rows.length === 0) bad("고른 일에 맞는 위험요인이 없어요. 하는 일을 다시 골라 주세요.");

  const year = input.today.slice(0, 4);
  const { cycle } = await service.createCycle(userId, scope, { cycleLabel: `${year} 최초 위험성평가`, assessmentType: "initial" });
  for (const row of draft.rows) {
    const identificationMethod = row.needsCheck ? "정해진 질문 목록(있는지 모르겠음 — 현장 확인 필요)" : "정해진 질문 목록(있음)";
    await service.addAssessment(userId, scope, { cycleId: cycle.id, fields: { ...row.fields, identificationMethod } });
  }
  await service.setCycleScale(userId, scope, { cycleId: cycle.id, choice: { kind: "builtin", id: FIRST_TIME_SCALE } });
  return { cycleId: cycle.id, rowCount: draft.rows.length, needsCheck: draft.rows.filter((r) => r.needsCheck).length, qsetVersion: draft.qsetVersion };
}

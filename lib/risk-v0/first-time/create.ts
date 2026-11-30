// 「처음 만들어요」 요청 본문 → 답. 선택지 코드만 받고 글자는 받지 않는다(이름·연락처 칸 없음).
// 회차 만들기 자체는 원장 서비스(createFirstTimeCycle)가 한다 — 범위 확인 먼저, 행은 한 번에.
import { LedgerServiceError } from "@/lib/risk-v0/ledger-service";
import { RESTAURANT_QSET, type BusinessKind, type FirstTimeAnswers, type JobId, type Presence } from "@/lib/risk-v0/first-time/draft";

const PRESENCE: readonly Presence[] = ["yes", "no", "unknown"];
const MAX_KEY = 120;
const MAX_ANSWERS = 400;

function bad(message: string): never {
  throw new LedgerServiceError(400, "BAD_INPUT", message);
}

export function parseFirstTimeAnswers(raw: unknown, opts: { presenceRequired?: boolean } = {}): FirstTimeAnswers {
  const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const business = body.business;
  if (typeof business !== "string" || !Object.hasOwn(RESTAURANT_QSET.businesses, business)) bad("업종을 골라 주세요");
  if (!Array.isArray(body.jobs)) bad("하는 일 목록이 없다");
  const jobIds = RESTAURANT_QSET.jobs.map((j) => j.id) as readonly string[];
  const jobs = body.jobs.map((j) => (typeof j === "string" && jobIds.includes(j) ? (j as JobId) : bad("모르는 일 선택지")));
  const presence: Record<string, Presence> = {};
  const given = body.presence;
  if (given !== undefined && (typeof given !== "object" || given === null || Array.isArray(given))) bad("있음·없음 답 형식이 올바르지 않다");
  if (opts.presenceRequired && given === undefined) bad("있음·없음 답이 없다");
  const entries = Object.entries((given ?? {}) as Record<string, unknown>);
  if (entries.length > MAX_ANSWERS) bad("답이 너무 많다");
  for (const [key, value] of entries) {
    if (key.length > MAX_KEY || !/^[a-z]+:[A-Za-z0-9_.:-]+$/u.test(key)) bad("있음·없음 답의 열쇠가 올바르지 않다");
    if (!PRESENCE.includes(value as Presence)) bad("있음·없음·모르겠음 중 하나여야 한다");
    presence[key] = value as Presence;
  }
  return { business: business as BusinessKind, jobs: [...new Set(jobs)], presence };
}

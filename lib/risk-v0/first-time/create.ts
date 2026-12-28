// Parse answer codes and the optional short name of an unlisted job.
// 회차 만들기 자체는 원장 서비스(createFirstTimeCycle)가 한다 — 범위 확인 먼저, 행은 한 번에.
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import type { FirstTimeAnswers, Presence } from "@/lib/risk-v0/first-time/draft";
import { restaurantDefinition } from "@/lib/risk-v0/first-time/industries";
import { businessType } from "./business-types";
import { koshaIndustry } from "./kosha-industries";
import { parseCustomJob, parseCustomJobs } from "@/lib/risk-v0/first-time/custom-job";

const PRESENCE: readonly Presence[] = ["yes", "no", "unknown"];
const MAX_KEY = 120;
const MAX_RESTAURANT_ANSWERS = 400;
const MAX_INDUSTRY_ANSWERS = 1024;

function bad(message: string): never {
  throw new LedgerServiceError(400, "BAD_INPUT", message);
}

export function parseFirstTimeAnswers(raw: unknown, opts: { presenceRequired?: boolean; allIndustries?: boolean; saving?: boolean } = {}): FirstTimeAnswers {
  const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const business = body.business;
  if (typeof business !== "string") bad("업종을 골라 주세요");
  const restaurant = restaurantDefinition(business);
  if (!restaurant && (!opts.allIndustries || !/^C?\d{5}$/u.test(business))) bad("업종을 골라 주세요");
  if (!Array.isArray(body.jobs)) bad("하는 일 목록이 없다");
  const selected = businessType(business, body.typeId);
  const jobIds = new Set((selected?.definition ?? restaurant ?? koshaIndustry(business))?.jobs.map(j => j.id));
  const jobs = body.jobs.map((j: unknown) =>
    typeof j === "string" && (jobIds.has(j) || (!selected && !restaurant && /^(T\d{5}|unlisted)$/u.test(j))) ? j : bad("모르는 일 선택지"));
  const presence: Record<string, Presence> = {};
  const given = body.presence;
  if (given !== undefined && (typeof given !== "object" || given === null || Array.isArray(given))) bad("있음·없음 답 형식이 올바르지 않다");
  if (opts.presenceRequired && given === undefined) bad("있음·없음 답이 없다");
  const entries = Object.entries((given ?? {}) as Record<string, unknown>);
  if (entries.length > (restaurant ? MAX_RESTAURANT_ANSWERS : MAX_INDUSTRY_ANSWERS)) bad("답이 너무 많다");
  for (const [key, value] of entries) {
    const match = /^([^:]+):[A-Za-z0-9_.:-]+$/u.exec(key);
    if (key.length > MAX_KEY || !match || (!jobIds.has(match[1]) && !/^(?:[a-z]+|T\d{5})$/u.test(match[1]))) {
      bad("있음·없음 답의 열쇠가 올바르지 않다");
    }
    if (!PRESENCE.includes(value as Presence)) bad("있음·없음·모르겠음 중 하나여야 한다");
    presence[key] = value as Presence;
  }
  const customJob = parseCustomJob(body.customJob);
  const { customOnly } = body;
  // 배포 전부터 열려 있던 화면만 보낸다. 고른 위험을 말없이 버리고 저장하지 않는다
  if (opts.saving && body.customConcept !== undefined) bad("화면이 새로 바뀌었어요. 새로고침한 뒤 다시 골라 주세요.");
  if (body.customJobs !== undefined && (!opts.allIndustries || customJob)) bad("직접 적은 일을 다시 확인해 주세요.");
  const customJobs = body.customJobs === undefined ? undefined : parseCustomJobs(body.customJobs);
  if (customOnly !== undefined && (!opts.allIndustries || customOnly !== true || (!customJob && !customJobs?.length) || jobs.length)) bad("직접 적은 일만 선택했는지 확인해 주세요.");
  return { business, ...(typeof body.typeId === "string" ? { typeId: body.typeId } : {}), jobs: [...new Set(jobs)], presence, ...(customJob ? { customJob } : {}),
    ...(customJobs?.length ? { customJobs } : {}),
    ...(customOnly === true ? { customOnly } : {}) };
}

import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";
import { createFirstTimeSuggest, type HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "./assessment";
import { parseFirstTimeAnswers } from "./create";

export type GuestRequest = { method: string; action: string; body: unknown; clientKey: string };
export type GuestExtras = {
  enabled: boolean;
  allIndustries: boolean;
  hazards?: HazardSuggestionReader;
  limiter?: RateLimiter;
};
export const GUEST_MAX_BODY_BYTES = 32 * 1024;
const limiter = createRateLimiter({ limit: 60, windowMs: 10 * 60_000 });

function failure(status: number, code: string, message?: string) {
  return { status, body: { ok: false, code, ...(message ? { message } : {}) } };
}

export async function handleGuestFirstTime(req: GuestRequest, extras: GuestExtras): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!extras.enabled) return failure(404, "NOT_FOUND");
  if (req.method !== "POST") return failure(405, "METHOD_NOT_ALLOWED");
  if (!["jobs", "preview", "draft"].includes(req.action) || (req.action === "jobs" && !extras.allIndustries)) {
    return failure(404, "NO_ROUTE");
  }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return failure(400, "BAD_INPUT");
  const body = req.body as Record<string, unknown>;
  try {
    if (Buffer.byteLength(JSON.stringify(body)) > GUEST_MAX_BODY_BYTES) return failure(413, "BODY_TOO_LARGE");
  } catch {
    return failure(400, "BAD_INPUT");
  }
  const rate = (extras.limiter ?? limiter).check(req.clientKey);
  if (!rate.allowed) return { status: 429, body: { ok: false, code: "RATE_LIMITED", retryAfterSeconds: rate.retryAfterSeconds, message: "잠시 뒤에 다시 시도해 주세요." } };
  try {
    const hazards = extras.hazards;
    if (req.action === "jobs") {
      const jobs = await firstTimeJobs(typeof body.business === "string" ? body.business : "", hazards?.firstTimeIndustry, body.typeId);
      return { status: 200, body: { ok: true, jobs } };
    }
    const typed = extras.allIndustries && body.answers && typeof body.answers === "object" && ("typeId" in body.answers || "customOnly" in body.answers && body.answers.customOnly === true);
    if (!hazards && !typed) return failure(503, "UNCONFIGURED", "위험요인 참고표 연결 전입니다.");
    const input = {
      answers: parseFirstTimeAnswers(body.answers, { allIndustries: extras.allIndustries, presenceRequired: req.action === "draft" }),
      readIndustry: extras.allIndustries ? hazards?.firstTimeIndustry : undefined,
      guest: true as const,
      suggest: hazards ? createFirstTimeSuggest(hazards, { excludeNoncommercial: true }) : async () => { throw new LedgerServiceError(503, "UNCONFIGURED", "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요."); }
    };
    if (req.action === "preview") return { status: 200, body: { ok: true, ...await firstTimePreview(input) } };
    const draft = await firstTimeDraft(input);
    const rows = draft.rows.map(({ fields, needsCheck }) => ({
      job: fields.process ?? "", hazard: fields.hazard ?? "", controlMeasure: fields.controlMeasure ?? "", needsCheck
    }));
    return { status: 200, body: { ok: true, rowCount: rows.length, needsCheck: rows.filter(r => r.needsCheck).length, rows } };
  } catch (error) {
    if (error instanceof LedgerServiceError) return failure(error.status, error.code, error.message);
    console.error("Guest first-time reference lookup failed", { action: req.action, name: error instanceof Error ? error.name : "unknown" });
    return failure(500, "INTERNAL", "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요.");
  }
}

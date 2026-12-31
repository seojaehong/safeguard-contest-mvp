// /api/risk-v0/ledger/[...action] 라우터 — Next 와 분리해 시험한다. 인증(사용자 id)은 route.ts 가 끝낸 뒤 들어온다.
import { createFirstTimeSuggest, parseHazardSuggestQuery, suggestHazards, type HazardSuggestDefaults, type HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { LedgerScopeError } from "@/lib/risk-v0/ledger-scope";
import { LedgerServiceError, toErrorResponse, type LedgerService, type SaveBindingInput } from "@/lib/risk-v0/ledger-service";
import { OfficeJobError } from "@/lib/risk-v0/office-worker-client";
import { parseUsageEvent, type UsageRecorder } from "@/lib/risk-v0/usage-events";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { headcountBand, normalizeBizNo, restaurantHint, type LookupResult } from "@/lib/risk-v0/first-time/workplace-lookup";
import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";

export type LedgerApiRequest = { method: string; segments: string[]; query: URLSearchParams; body: unknown };
export type LedgerApiResponse = { status: number; body: Record<string, unknown> };
/** 원장 밖 참고 조회(service role 전용 표). 없으면 그 경로는 503. lookupWorkplaces = 공단 사업장 조회(키는 route.ts 가 넣는다) */
export type LedgerApiExtras = {
  hazards?: HazardSuggestionReader;
  reports?: ReturnType<typeof import("./worker-reports").workerReports>;
  allIndustries?: boolean;
  canAnalyzePhotos?: boolean;
  hazardDefaults?: HazardSuggestDefaults;
  usage?: UsageRecorder | null;
  lookupWorkplaces?: (bizNo: string) => Promise<LookupResult>;
  /** 공단 사업장 조회 요청 제한(사용자별). 없으면 기본값(시간당 20회) */
  workplaceLimiter?: RateLimiter;
};

// 공공데이터 키 일일 한도를 지키는 사용자별 상한(인스턴스마다 — 비용·남용 방지용, 분산 한도 아님)
const defaultWorkplaceLimiter = createRateLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });

export { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// Serialize each member's name and quota checks within this instance.
const pendingWorkspaces = new Map<string, Promise<void>>();

async function addWorkspace(service: LedgerService, userId: string, body: Record<string, unknown>) {
  const previous = pendingWorkspaces.get(userId);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  pendingWorkspaces.set(userId, pending);
  try {
    await previous;
    return await service.addWorkspace(userId, body);
  } finally {
    release();
    if (pendingWorkspaces.get(userId) === pending) pendingWorkspaces.delete(userId);
  }
}

function scopeOf(source: Record<string, unknown>) {
  return { organizationId: str(source.organizationId), siteId: str(source.siteId) };
}

/** The start screen must not wait on extras. Late means none. */
function inTime<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<undefined>(resolve => { timer = setTimeout(resolve, ms, undefined); })]).finally(() => clearTimeout(timer));
}

export async function handleLedgerApi(service: LedgerService, userId: string, request: LedgerApiRequest, extras: LedgerApiExtras = {}): Promise<LedgerApiResponse> {
  const body = record(request.body);
  const query = Object.fromEntries(request.query.entries());
  const [action, id] = request.segments;
  const route = `${request.method} ${action ?? ""}${id ? "/:id" : ""}`;
  try {
    switch (route) {
      case "POST report-links":
      case "GET report-links":
      case "DELETE report-links/:id":
      case "GET worker-reports":
      case "POST worker-reports/:id": {
        if (!extras.reports || request.segments.length > 2) throw new LedgerServiceError(404, "NO_ROUTE", "경로를 확인해 주세요.");
        const scope = scopeOf(request.method === "POST" ? body : query);
        const result = await extras.reports.manager(userId, scope, route, id, body);
        return { status: route === "POST report-links" ? 201 : 200, body: { ok: true, ...result } };
      }
      case "POST usage": {
        // 사용 측정 — 정해진 낱말·숫자만(usage-events). 내 범위인지 확인한 뒤 기록하고, 기록 실패·미설정은 조용히 202
        const row = parseUsageEvent(body);
        if (!row) return { status: 400, body: { ok: false, code: "BAD_INPUT", message: "모르는 이벤트" } };
        const scope = scopeOf(body);
        const { cycles } = (await service.listCycles(userId, scope)) as { cycles: { id: string }[] };
        // 회차는 내 범위 안의 것만 해시로 남긴다(남의 회차 id 를 보내면 버린다)
        const cycleId = str(body.cycleId);
        const mine = cycleId && cycles.some((c) => c.id === cycleId) ? cycleId : null;
        if (extras.usage) await extras.usage.record({ userId, scope, cycleId: mine, sessionId: str(body.sessionId) || null }, row);
        return { status: 202, body: { ok: true } };
      }
      case "GET hazard-suggestions":
        if (!extras.hazards) return { status: 503, body: { ok: false, code: "UNCONFIGURED", message: "위험요인 참고표 연결 전입니다." } };
        return { status: 200, body: { ok: true, ...(await suggestHazards(extras.hazards, parseHazardSuggestQuery(query), extras.hazardDefaults)) } };
      case "GET context":
        return { status: 200, body: { ok: true, ...(await service.context(userId)) } };
      case "POST context":
        return { status: 200, body: { ok: true, ...(await service.startWorkspace(userId, str(body.companyName), str(body.siteName))) } };
      case "POST workspaces":
        return { status: 200, body: { ok: true, ...(await addWorkspace(service, userId, body)) } };
      case "PATCH workspaces":
        return { status: 200, body: { ok: true, ...(await service.renameWorkspace(userId, scopeOf(body), body.companyName, body.siteName)) } };
      case "DELETE workspaces":
        return { status: 200, body: { ok: true, ...(await service.deleteWorkspace(userId, scopeOf(body))) } };
      case "GET cycles": {
        const listed = await service.listCycles(userId, scopeOf(query));
        const deadline = Date.now() + 1_500;
        // 받은 위험 수는 덤이다. 읽지 못해도 평가표는 연다
        const waitingReports = await extras.reports?.waiting(scopeOf(query)).catch((error: unknown) => {
          console.error("waiting report count failed", { message: (error as Error)?.message });
          return undefined;
        });
        const todayTasks = query.today === "1" && listed.cycles.length && (waitingReports !== undefined || !extras.reports)
          ? await inTime(service.todayTasks(userId, scopeOf(query), listed.cycles, waitingReports), Math.max(0, deadline - Date.now())).catch((error: unknown) => {
            console.error("today tasks failed", { message: (error as Error)?.message });
            return undefined;
          }) : undefined;
        return { status: 200, body: { ok: true, ...listed, ...(waitingReports === undefined ? {} : { waitingReports }), ...(todayTasks ? { todayTasks } : {}) } };
      }
      case "POST cycles":
        return {
          status: 201,
          body: { ok: true, ...(await service.createCycle(userId, scopeOf(body), { cycleLabel: str(body.cycleLabel), assessmentType: str(body.assessmentType), previousCycleId: str(body.previousCycleId) || null })) }
        };
      case "PATCH cycles/:id":
        return {
          status: 200,
          body: { ok: true, ...(await service.updateCycle(userId, scopeOf(body), { cycleId: id, assessmentType: body.assessmentType, conductedFrom: body.conductedFrom, conductedTo: body.conductedTo, personInCharge: body.personInCharge })) }
        };
      case "POST carryover":
        return {
          status: 201,
          body: { ok: true, ...(await service.carryOver(userId, scopeOf(body), { cycleId: str(body.cycleId), fromCycleId: str(body.fromCycleId) || null, hazardIds: body.hazardIds })) }
        };
      case "POST decisions":
        return {
          status: 201,
          body: {
            ok: true,
            ...(await service.addDecision(userId, scopeOf(body), {
              cycleId: str(body.cycleId),
              assessmentId: str(body.assessmentId) || null,
              meetingKind: body.meetingKind,
              meetingOn: body.meetingOn,
              status: body.status,
              decision: body.decision,
              confirmedByName: body.confirmedByName,
              basis: body.basis
            }))
          }
        };
      case "POST actions":
        return {
          status: 201,
          body: {
            ok: true,
            ...(await service.addAction(userId, scopeOf(body), {
              assessmentId: str(body.assessmentId),
              measure: body.measure,
              controlStage: body.controlStage,
              owner: body.owner,
              dueOn: body.dueOn,
              previousActionId: str(body.previousActionId) || null,
              note: body.note
            }))
          }
        };
      case "GET actions":
        return { status: 200, body: { ok: true, ...(await service.listActions(userId, scopeOf(query), str(query.cycleId))) } };
      case "POST action-events":
        return {
          status: 201,
          body: {
            ok: true,
            ...(await service.changeActionStatus(userId, scopeOf(body), {
              actionId: str(body.actionId),
              toStatus: body.toStatus,
              evidenceRefs: body.evidenceRefs,
              checkedBy: body.checkedBy,
              checkedOn: body.checkedOn,
              note: body.note,
              expectedFrom: body.expectedFrom
            }))
          }
        };
      case "POST participation":
        return { status: 201, body: { ok: true, ...(await service.addParticipation(userId, scopeOf(body), str(body.cycleId), body)) } };
      case "POST tbm-logs":
        return { status: 201, body: { ok: true, ...(await service.addSharing(userId, scopeOf(body), str(body.cycleId), body, "tbm")) } };
      case "POST sharing":
        return { status: 201, body: { ok: true, ...(await service.addSharing(userId, scopeOf(body), str(body.cycleId), body)) } };
      case "DELETE participation/:id":
      case "DELETE sharing/:id": {
        if (request.segments.length !== 2) return { status: 404, body: { ok: false, code: "NO_ROUTE" } };
        await service.deleteRecord(userId, scopeOf(query), str(query.cycleId), action === "participation" ? "participation" : "sharing", id);
        return { status: 200, body: { ok: true } };
      }
      case "GET records":
        return { status: 200, body: { ok: true, ...(await service.listRecords(userId, scopeOf(query), str(query.cycleId))) } };
      case "GET decisions":
        return { status: 200, body: { ok: true, ...(await service.listDecisions(userId, scopeOf(query), str(query.cycleId))) } };
      case "PATCH scales/:id":
        return { status: 200, body: { ok: true, ...(await service.updateScaleBoundary(userId, scopeOf(body), str(body.cycleId), id, body.boundary)) } };
      case "GET scales":
        return { status: 200, body: { ok: true, ...(await service.listScaleOptions(userId, scopeOf(query), str(query.cycleId))) } };
      case "POST cycle-scale":
        return { status: 200, body: { ok: true, ...(await service.setCycleScale(userId, scopeOf(body), { cycleId: str(body.cycleId), choice: body.choice })) } };
      case "GET quality": {
        // 업종(소분류)·공정 코드는 내용 점검 누락 후보(RQ-Q01)에만 쓴다 — 위험요인 제안과 같은 검사(길이)를 거친다
        const { sclsfCd, procCd } = parseHazardSuggestQuery({ sclsfCd: query.sclsfCd, procCd: query.procCd });
        return { status: 200, body: { ok: true, ...(await service.quality(userId, scopeOf(query), str(query.cycleId), { sclsfCd, procCd })) } };
      }
      case "POST uploads":
        return { status: 200, body: { ok: true, ...(await service.createUpload(userId, scopeOf(body), { cycleId: str(body.cycleId), fileName: str(body.fileName) })) } };
      case "POST sources":
        return { status: 201, body: { ok: true, ...(await service.registerSource(userId, scopeOf(body), { cycleId: str(body.cycleId), path: str(body.path), fileName: str(body.fileName) })) } };
      case "POST preview":
        return {
          status: 200,
          body: { ok: true, ...(await service.previewSheet(userId, scopeOf(body), { sourceFileId: str(body.sourceFileId), sheet: str(body.sheet), headerRows: Array.isArray(body.headerRows) ? body.headerRows.map(Number) : [],
            review: body.columns === undefined ? undefined : {
              columns: Array.isArray(body.columns) ? body.columns : [],
              dataStartRow: Number(body.dataStartRow), dataEndRow: Number(body.dataEndRow),
              excludedRows: body.excludedRows as number[] | undefined
            } })) }
        };
      case "POST bindings":
        return { status: 201, body: { ok: true, ...(await service.saveBinding(userId, scopeOf(body), body as unknown as SaveBindingInput)) } };
      case "GET assessments":
        return { status: 200, body: { ok: true, ...(await service.listAssessments(userId, scopeOf(query), str(query.cycleId))) } };
      case "POST assessments":
        return {
          status: 201,
          body: { ok: true, ...(await service.addAssessment(userId, scopeOf(body), { cycleId: str(body.cycleId), defaultAssignment: body.defaultAssignment === true, fields: record(body.fields), scale: record(body.scale) })) }
        };
      case "PATCH assessments/:id":
        return { status: 200, body: { ok: true, ...(await service.updateAssessment(userId, scopeOf(body), { assessmentId: id, bulkAssignment: body.bulkAssignment === true, expectedAssignment: record(body.expectedAssignment), fields: record(body.fields), scale: record(body.scale), acceptable: body.acceptable, ops: record(body.ops) })) } };
      case "POST confirm":
        return {
          status: 200,
          body: { ok: true, ...(await service.confirmCycle(userId, scopeOf(body), { cycleId: str(body.cycleId), measuresCompletedOn: str(body.measuresCompletedOn), confirmedByName: str(body.confirmedByName), overrideReason: str(body.overrideReason) || null })) }
        };
      case "GET export-preview":
        return { status: 200, body: { ok: true, ...(await service.previewExport(userId, scopeOf(query), str(query.cycleId))) } };
      case "POST exports":
        return { status: 201, body: { ok: true, ...(await service.exportWorkbook(userId, scopeOf(body), { cycleId: str(body.cycleId), strict: body.strict === true })) } };
      case "POST meeting-exports":
        return { status: 201, body: { ok: true, ...(await service.exportMeeting(userId, scopeOf(body), { cycleId: str(body.cycleId), kind: body.kind, siteName: str(body.siteName) })) } };
      case "POST tbm-exports":
        return { status: 201, body: { ok: true, ...(await service.exportTbm(userId, scopeOf(body), { cycleId: str(body.cycleId), workDate: body.workDate, siteName: str(body.siteName) })) } };
      case "POST education-exports":
        return { status: 201, body: { ok: true, ...(await service.exportEducation(userId, scopeOf(body), { cycleId: str(body.cycleId), educationDate: body.educationDate, course: body.course, siteName: str(body.siteName) })) } };
      case "POST standard-exports":
        return { status: 201, body: { ok: true, ...(await service.exportStandardWorkbook(userId, scopeOf(body), { cycleId: str(body.cycleId), siteName: str(body.siteName) })) } };
      case "POST workplace": {
        // 처음 만들어요 Q0 — 로그인한 사용자만, 사용자별 시간당 상한. 번호는 본문으로 받고 저장·기록하지 않는다.
        // 조회 실패는 「직접 고르기」로 넘어가게 사유만 돌려준다
        const bizNo = normalizeBizNo(str(body.bizNo));
        if (!bizNo) return { status: 400, body: { ok: false, code: "BAD_INPUT", message: "사업자등록번호 10자리를 확인해 주세요" } };
        if (!extras.lookupWorkplaces) return { status: 200, body: { ok: false, reason: "no-key" } };
        const gate = (extras.workplaceLimiter ?? defaultWorkplaceLimiter).check(userId);
        if (!gate.allowed) return { status: 429, body: { ok: false, code: "RATE_LIMITED", message: "조회가 너무 잦아요. 잠시 뒤에 다시 하거나 직접 골라 주세요.", retryAfterSeconds: gate.retryAfterSeconds ?? null } };
        const result = await extras.lookupWorkplaces(bizNo);
        if (!result.ok) {
          console.warn("risk workplace lookup failed", { reason: result.reason });
          return { status: 200, body: { ok: false, reason: result.reason } };
        }
        return {
          status: 200,
          body: { ok: true, rows: result.rows.map((r) => ({ ...r, band: headcountBand(r.headcount), restaurant: restaurantHint(r.industry, r.ksicCode) })) }
        };
      }
      case "POST first-time-jobs": {
        if (!extras.allIndustries) return { status: 404, body: { ok: false, code: "NO_ROUTE" } };
        const jobs = await service.firstTimeJobs(userId, scopeOf(body), str(body.business), extras.hazards?.firstTimeIndustry, body.typeId);
        return { status: 200, body: { ok: true, jobs } };
      }
      case "POST first-time-preview": {
        if (!extras.hazards && !(extras.allIndustries && (record(body.answers).typeId || record(body.answers).customOnly === true))) return { status: 503, body: { ok: false, code: "UNCONFIGURED", message: "위험요인 참고표 연결 전입니다." } };
        const reader = extras.hazards;
        const answers = parseFirstTimeAnswers(body.answers, { allIndustries: extras.allIndustries });
        const out = await service.previewFirstTime(userId, scopeOf(body), {
          answers, requestId: body.requestId,
          readIndustry: extras.allIndustries ? reader?.firstTimeIndustry : undefined,
          suggest: reader ? createFirstTimeSuggest(reader, extras.hazardDefaults) : async () => { throw new LedgerServiceError(503, "UNCONFIGURED", "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요."); }
        });
        return { status: 200, body: { ok: true, ...out } };
      }
      case "POST first-time": {
        if (!extras.hazards && !(extras.allIndustries && (record(body.answers).typeId || record(body.answers).customOnly === true))) return { status: 503, body: { ok: false, code: "UNCONFIGURED", message: "위험요인 참고표 연결 전입니다." } };
        const reader = extras.hazards;
        const out = await service.createFirstTimeCycle(userId, scopeOf(body), {
          answers: parseFirstTimeAnswers(body.answers, { presenceRequired: true, saving: true, allIndustries: extras.allIndustries }),
          requestId: body.requestId,
          defaults: body.defaults,
          assessmentType: body.assessmentType,
          hasPhotoCandidates: extras.canAnalyzePhotos === true && body.hasPhotoCandidates === true,
          readIndustry: extras.allIndustries ? reader?.firstTimeIndustry : undefined,
          suggest: reader ? createFirstTimeSuggest(reader, extras.hazardDefaults) : async () => { throw new LedgerServiceError(503, "UNCONFIGURED", "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요."); }
        });
        return { status: 201, body: { ok: true, ...out } };
      }
      default:
        return { status: 404, body: { ok: false, code: "NO_ROUTE", message: `없는 경로: ${route}` } };
    }
  } catch (error) {
    const mapped = toErrorResponse(error);
    if (mapped) return { status: mapped.status, body: mapped.body };
    if (error instanceof OfficeJobError) {
      const status = error.code === "TIMEOUT" ? 504 : error.status >= 500 ? 502 : 422;
      return { status, body: { ok: false, code: error.code, message: error.message } };
    }
    if (error instanceof LedgerScopeError || error instanceof LedgerServiceError) throw error; // toErrorResponse 가 이미 처리
    console.error("risk ledger api failed", { route, name: (error as Error)?.name, message: (error as Error)?.message });
    return { status: 500, body: { ok: false, code: "INTERNAL", message: "처리 중 오류가 났습니다." } };
  }
}

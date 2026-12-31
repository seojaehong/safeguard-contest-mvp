// 위험성평가 원장 수직 조각 API(경로 A). 기능 플래그 SAFECLAW_RISK_LEDGER_ENABLED=true 일 때만 열린다.
// 인증 = Supabase Bearer 토큰 → 사용자 id. 조직·사업장 확인과 모든 처리는 lib/risk-v0/ledger-service.ts.
// 이 경로는 고객 파일을 열지 않는다 — 파일은 서명 URL 로 저장소↔브라우저·작업자 사이에서만 오간다.
import { isInvitedAdmin } from "@/lib/admin-invite";
import { canMemberAnalyzePhotos } from "@/lib/photo-analysis-budget";
import { ledgerWorkspaceWriter } from "@/lib/risk-v0/ledger-workspace";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient, getWorkspaceUser } from "@/lib/supabase-admin";
import { supabaseRiskFileStore, type StorageBucketApi } from "@/lib/risk-v0/file-store";
import { hazardSuggestDefaultsFromEnv, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi, riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";
import { fetchWorkplaces } from "@/lib/risk-v0/first-time/workplace-lookup";
import { supabaseLedgerScopeReader } from "@/lib/risk-v0/ledger-scope";
import { buildContentReference } from "@/lib/risk-v0/content-reference";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { supabaseLedgerStore } from "@/lib/risk-v0/ledger-store";
import { workerReports } from "@/lib/risk-v0/worker-reports";
import { qualityPolicyFromEnv } from "@/lib/risk-v0/quality";
import { checkProposalLimit } from "@/lib/risk-v0/proposal-limit";
import { supabaseUsageSink, usageRecorder } from "@/lib/risk-v0/usage-events";
import { OfficeJobError, officeWorkerConfigFromEnv, runOfficeJob, type OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BODY_BYTES = 256 * 1024;

async function handle(request: NextRequest, context: { params: Promise<{ action: string[] }> }) {
  if (!riskLedgerEnabled(process.env)) return NextResponse.json({ ok: false, code: "NOT_FOUND" }, { status: 404 });
  const client = createSupabaseAdminClient();
  if (!client) return NextResponse.json({ ok: false, code: "UNCONFIGURED", message: "저장소 연결 전입니다." }, { status: 503 });
  const user = await getWorkspaceUser(client, request.headers, true);
  if (!user) return NextResponse.json({ ok: false, code: "LOGIN_REQUIRED", message: "로그인이 필요합니다." }, { status: 401 });

  let body: unknown = {};
  if (request.method !== "GET") {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ ok: false, code: "BODY_TOO_LARGE" }, { status: 413 });
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return NextResponse.json({ ok: false, code: "BAD_JSON" }, { status: 400 });
    }
  }

  const worker = officeWorkerConfigFromEnv(process.env);
  const bucket = process.env.RISK_FILES_BUCKET || "ra-files";
  const hazards = supabaseHazardSuggestionReader(client);
  const { action } = await context.params;
  const suggest = request.method === "GET" && action[0] === "hazard-suggestions";
  if (!action[1] && (suggest || (request.method === "POST" && action[0] === "first-time-preview"))) {
    const limited = await checkProposalLimit({
      request, userId: user.id, body, query: suggest ? request.nextUrl.searchParams : undefined,
    });
    if (limited) {
      limited.headers.set("cache-control", "no-store");
      return limited;
    }
  }
  const service = createLedgerService({
    workspace: (action[0] === "context" || action[0] === "workspaces") && request.method === "POST" ? ledgerWorkspaceWriter(request.headers) : undefined,
    store: supabaseLedgerStore(client),
    files: supabaseRiskFileStore(() => client.storage.from(bucket) as unknown as StorageBucketApi),
    runJob: <T,>(job: OfficeJobRequest) => {
      if (!worker) throw new OfficeJobError("MISCONFIGURED", 503, "변환·파싱 작업자(OFFICE_CONVERT_URL·OFFICE_CONVERT_TOKEN)가 설정되지 않았다");
      return runOfficeJob<T>(worker, job);
    },
    scopeReader: supabaseLedgerScopeReader(client),
    newId: randomUUID,
    qualityPolicy: qualityPolicyFromEnv(process.env),
    contentReference: (codes) => buildContentReference(hazards, codes)
  });
  const result = await handleLedgerApi(service, user.id, { method: request.method, segments: action, query: request.nextUrl.searchParams, body }, {
    reports: workerReports(client),
    hazards,
    canAnalyzePhotos: canMemberAnalyzePhotos(isInvitedAdmin(user)),
    allIndustries: process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true",
    hazardDefaults: hazardSuggestDefaultsFromEnv(process.env),
    // 공공데이터 키는 서버에서만 쓴다. 없으면 조회는 no-key 로 끝나고 화면은 직접 고르기로 넘어간다
    lookupWorkplaces: (bizNo) => fetchWorkplaces(bizNo, process.env.DATA_GO_KR_SERVICE_KEY ?? ""),
    usage: usageRecorder(supabaseUsageSink(client as unknown as Parameters<typeof supabaseUsageSink>[0]), process.env.RISK_USAGE_HASH_KEY)
  });
  const response = action[0] === "context" && result.status === 200
    ? { ...result.body, canAnalyzePhotos: canMemberAnalyzePhotos(isInvitedAdmin(user)) }
    : result.body;
  return NextResponse.json(response, { status: result.status, headers: { "cache-control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;

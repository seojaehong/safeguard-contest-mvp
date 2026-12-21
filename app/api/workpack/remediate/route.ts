import { NextRequest, NextResponse } from "next/server";
import {
  publicSafetyDocumentRubric,
  rubricCategoryLabel,
  rubricStatusLabel,
  type RubricDocumentKey
} from "@/lib/safety-document-rubric";
import { matchSafetyKnowledge } from "@/lib/safety-knowledge";
import { isInvitedWorkspaceUser } from "@/lib/ask-mode-admission";
import { generateKnowledgeText } from "@/lib/ai";
import { createRateLimiter } from "@/lib/rate-limit";
import {
  applyPublicRateLimitHeader,
  checkPublicRateLimit,
  publicRateLimitResponse
} from "@/lib/public-distributed-rate-limit";
import {
  acquirePublicAskWorkLease,
  applyPublicAskWorkHeaders,
  publicAskConcurrencyResponse,
  type PublicAskWorkLease
} from "@/lib/public-ask-admission";
import {
  getSafetyReferenceDisplaySummary,
  getSafetyReferenceDisplayTitle,
  type SafetyReferenceItem
} from "@/lib/safety-reference-catalog";
import { searchSafetyReferences } from "@/lib/safety-reference-catalog-server";
import {
  enforcePublicJsonRequestBodyBudget,
  isOverCharBudget,
  publicWorkBudgetExceeded,
  PUBLIC_REMEDIATION_DOCUMENT_MAX_CHARS,
  PUBLIC_REMEDIATION_QUESTION_MAX_CHARS,
  PUBLIC_REMEDIATION_REQUEST_MAX_BYTES
} from "@/lib/public-work-budget";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2min — single Vertex call with 1 retry

const REMEDIATION_RATE_LIMIT = 12;
const REMEDIATION_RATE_WINDOW_MS = 60_000;
const limiter = createRateLimiter({
  limit: REMEDIATION_RATE_LIMIT,
  windowMs: REMEDIATION_RATE_WINDOW_MS
});

const documentLabels: Record<RubricDocumentKey, string> = {
  workpackSummaryDraft: "점검결과 요약",
  riskAssessmentDraft: "위험성평가표",
  workPlanDraft: "작업계획서",
  tbmBriefing: "TBM/작업 전 안전점검회의",
  tbmLogDraft: "TBM 기록",
  safetyEducationRecordDraft: "안전보건교육 기록",
  emergencyResponseDraft: "비상대응 절차",
  photoEvidenceDraft: "사진/증빙",
  foreignWorkerBriefing: "외국인 근로자 출력본",
  foreignWorkerTransmission: "외국인 근로자 전송본",
  kakaoMessage: "현장 공유 메시지"
};

type RemediationRequest = {
  question: string;
  documentKey: RubricDocumentKey;
  documentText: string;
  rubricItemId: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function readRequest(value: unknown): { ok: true; request: RemediationRequest } | { ok: false; message: string } {
  if (!isRecord(value)) {
    return { ok: false, message: "JSON object body is required" };
  }

  const question = readString(value, "question");
  const documentKey = readString(value, "documentKey") as RubricDocumentKey;
  const documentText = readString(value, "documentText");
  const rubricItemId = readString(value, "rubricItemId");

  if (!question) return { ok: false, message: "question is required" };
  if (!documentKey || !(documentKey in documentLabels)) return { ok: false, message: "valid documentKey is required" };
  if (!rubricItemId) return { ok: false, message: "rubricItemId is required" };
  if (isOverCharBudget(question, PUBLIC_REMEDIATION_QUESTION_MAX_CHARS)) {
    return { ok: false, message: "question exceeds the public remediation work budget" };
  }
  if (isOverCharBudget(documentText, PUBLIC_REMEDIATION_DOCUMENT_MAX_CHARS)) {
    return { ok: false, message: "documentText exceeds the public remediation work budget" };
  }

  return {
    ok: true,
    request: {
      question,
      documentKey,
      documentText,
      rubricItemId
    }
  };
}

function trimForPrompt(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildFallbackText(itemTitle: string, improvementAction: string): string {
  return [
    `[보완 제안: ${itemTitle}]`,
    `- ${improvementAction}`,
    "- 현장 확인: 작업반장 또는 관리감독자가 작업 전 확인 후 서명합니다.",
    "- 반영 근거: 관련 법령·KOSHA 자료는 상세 원문이 아니라 확인 항목과 조치 기준으로만 문서에 반영합니다."
  ].join("\n");
}

function mapCatalogEvidence(items: SafetyReferenceItem[]) {
  return items.map((item, index) => ({
    order: index + 1,
    title: getSafetyReferenceDisplayTitle(item),
    type: item.item_type,
    category: item.category,
    role: item.evidence_role,
    roleLabel: item.evidence_role_label,
    reflectionLabel: item.document_reflection_label,
    documents: item.reflected_documents || item.primary_documents,
    controls: item.controls.slice(0, 3),
    keywords: item.keywords.slice(0, 5),
    sourceUrl: item.source_url,
    summary: getSafetyReferenceDisplaySummary(item)
  }));
}

function labelCatalogAgency(itemType: string) {
  if (itemType.includes("technical")) return "Supabase 지식 DB · KOSHA";
  if (itemType.includes("sif")) return "Supabase 지식 DB · 재해사례";
  if (itemType.includes("manual") || itemType.includes("training")) return "Supabase 지식 DB · 교육자료";
  return "Supabase 지식 DB";
}

async function buildPrompt(request: RemediationRequest, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const rubricItem = publicSafetyDocumentRubric.find((item) => item.id === request.rubricItemId);
  if (!rubricItem) return null;

  const matches = matchSafetyKnowledge(request.question, 4);
  const catalogQuery = [
    request.question,
    rubricItem.title,
    rubricItem.improvementAction,
    rubricItem.researchAction
  ].join(" ");
  const catalog = await searchSafetyReferences({ query: catalogQuery, limit: 6, signal });
  const evidence = matches.map((match, index) => ({
    order: index + 1,
    title: match.title,
    documents: match.primaryDocuments,
    role: match.evidenceRole,
    roleLabel: match.roleLabel,
    reflectionLabel: match.documentReflectionLabel,
    controls: match.controls.slice(0, 3),
    summary: match.shortSummary,
    sources: match.sources.slice(0, 2).map((source) => ({
      agency: source.agency,
      title: source.title,
      url: source.url,
      summary: source.summary
    })),
    legalMappings: match.legalMappings.slice(0, 2).map((mapping) => ({
      title: mapping.title,
      plainLanguage: mapping.plainLanguage,
      caution: mapping.caution
    }))
  }));

  return {
    rubricItem,
    matches,
    prompt: [
      "당신은 산업안전 문서팩 보완 편집자다.",
      "목표는 사용자가 이미 생성한 문서에 덧붙일 수 있는 짧은 보완 문단 또는 체크리스트를 만드는 것이다.",
      "절대 기존 문서를 통째로 다시 쓰지 말라. 보완 삽입용 블록만 작성하라.",
      "법적 효력 보장, 확률, 점수, 적중률 표현은 쓰지 말라.",
      "불확실한 내용은 '현장 확인 필요'로 표시하라.",
      "출력은 바로 문서에 삽입 가능한 한국어 텍스트만 반환하라.",
      "형식은 [보완 제안: 항목명] 제목 1줄, 체크리스트 3~5줄, 확인자/근거 확인 1줄로 제한하라.",
      "법령·KOSHA·지식 DB 원문이나 긴 요약을 붙여넣지 말라. 문서 본문에는 '반영 근거' 1줄로 실제 확인 항목만 설명하라.",
      "근거 목록은 citation appendix가 아니라 편집 힌트다. roleLabel, reflectionLabel, short summary만 사용하고 원문 인용은 하지 말라.",
      "근거는 사용자에게 바로 이해되는 실무 표현으로 바꿔라. 예: '보호구 착용 확인란에 반영', '작업중지 기준으로 공유'.",
      `작업 조건: ${trimForPrompt(request.question, 700)}`,
      `대상 문서: ${documentLabels[request.documentKey]}`,
      `현재 문서 일부: ${trimForPrompt(request.documentText, 1200) || "현재 문서 본문 없음"}`,
      `루브릭 분류: ${rubricCategoryLabel(rubricItem.category)}`,
      `루브릭 항목: ${rubricItem.title}`,
      `현재 상태 설명: ${rubricStatusLabel("needs-improvement")}`,
      `보완 방향: ${rubricItem.improvementAction}`,
      `리서치 방향: ${rubricItem.researchAction}`,
      `내장 서식/루브릭 지식 근거: ${JSON.stringify(evidence)}`,
      `마이그레이션된 안전 지식 DB 근거: ${JSON.stringify(mapCatalogEvidence(catalog.items))}`,
      `안전 지식 DB 상태: ${catalog.configured ? catalog.message : "Supabase 지식 DB 미설정. 내장 지식만 사용."}`
    ].join("\n"),
    catalog
  };
}

export async function POST(request: NextRequest) {
  const rateLimit = await checkPublicRateLimit({
    request,
    namespace: "workpack-remediation",
    limit: REMEDIATION_RATE_LIMIT,
    windowMs: REMEDIATION_RATE_WINDOW_MS,
    instanceLimiter: limiter,
    requireDistributedInProduction: true
  });
  const limited = publicRateLimitResponse(rateLimit);
  if (limited) return limited;

  const bodyBudget = await enforcePublicJsonRequestBodyBudget(
    request,
    PUBLIC_REMEDIATION_REQUEST_MAX_BYTES,
    "request body exceeds the public remediation byte budget",
  );
  if (!bodyBudget.ok) return applyPublicRateLimitHeader(bodyBudget.response, rateLimit);

  const body = await bodyBudget.request.json().catch(() => null) as unknown;
  const parsed = readRequest(body);
  if (!parsed.ok) {
    const limit = parsed.message.startsWith("question exceeds")
      ? PUBLIC_REMEDIATION_QUESTION_MAX_CHARS
      : parsed.message.startsWith("documentText exceeds")
        ? PUBLIC_REMEDIATION_DOCUMENT_MAX_CHARS
        : null;
    if (limit !== null) {
      return applyPublicRateLimitHeader(publicWorkBudgetExceeded(parsed.message, limit), rateLimit);
    }
    return applyPublicRateLimitHeader(
      NextResponse.json({ ok: false, message: parsed.message }, { status: 400 }),
      rateLimit
    );
  }

  if (!(await isInvitedWorkspaceUser(request))) {
    // Reference search can call a paid embedding provider, too.
    const item = publicSafetyDocumentRubric.find(item => item.id === parsed.request.rubricItemId);
    if (!item) {
      return applyPublicRateLimitHeader(
        NextResponse.json({ ok: false, message: "rubric item not found" }, { status: 404 }), rateLimit
      );
    }
    return applyPublicRateLimitHeader(NextResponse.json({
      ok: true, configured: false, providerLabel: null, catalogStatus: null,
      policyNote: "내장 점검 기준으로 보완 문구를 만들었습니다.",
      rubricItem: { id: item.id, title: item.title, category: item.category, categoryLabel: rubricCategoryLabel(item.category) },
      documentKey: parsed.request.documentKey,
      text: buildFallbackText(item.title, item.improvementAction), sources: []
    }), rateLimit);
  }

  let workLease: PublicAskWorkLease | null;
  try {
    workLease = await acquirePublicAskWorkLease("enhanced");
  } catch (error) {
    console.error("Workpack remediation admission unavailable", error);
    return applyPublicRateLimitHeader(publicAskConcurrencyResponse("enhanced"), rateLimit);
  }
  if (!workLease) {
    return applyPublicRateLimitHeader(publicAskConcurrencyResponse("enhanced"), rateLimit);
  }

  try {
    const promptBundle = await buildPrompt(parsed.request, request.signal);
    if (!promptBundle) {
      return applyPublicRateLimitHeader(
        NextResponse.json({ ok: false, message: "rubric item not found" }, { status: 404 }),
        rateLimit
      );
    }

    const generated = await generateKnowledgeText(
      promptBundle.prompt,
      request.signal,
      "workpack-remediation",
    );
    const fallbackText = buildFallbackText(promptBundle.rubricItem.title, promptBundle.rubricItem.improvementAction);
    const text = generated.text.trim() || fallbackText;
    const sources = promptBundle.matches.flatMap((match) => (
      match.sources.slice(0, 1).map((source) => ({
        title: source.title,
        agency: `${source.agency} · 내장 서식/루브릭`,
        url: source.url,
        sourceType: "seed",
        roleLabel: match.roleLabel,
        reflectionLabel: match.documentReflectionLabel
      }))
    ));
    const catalogSources = mapCatalogEvidence(promptBundle.catalog.items).map((source) => ({
      title: source.title,
      agency: labelCatalogAgency(source.type),
      url: source.sourceUrl || `/knowledge?reference=${encodeURIComponent(source.title)}`,
      sourceType: "catalog",
      roleLabel: source.roleLabel || (source.role === "direct" ? "문서 문구 직접 근거" : "현장 판단 보조 근거"),
      reflectionLabel: source.reflectionLabel || source.summary
    }));
    const catalogStatus = {
      configured: promptBundle.catalog.configured,
      ok: promptBundle.catalog.ok,
      count: promptBundle.catalog.count,
      message: promptBundle.catalog.message
    };
    const catalogNotice = promptBundle.catalog.ok
      ? `Supabase 지식 DB ${promptBundle.catalog.count.toLocaleString("ko-KR")}건을 보완 근거 후보로 확인했습니다.`
      : `Supabase 지식 DB 검색 실패 또는 미설정: ${promptBundle.catalog.message} 내장 법령·KOSHA seed 기준으로 보완했습니다.`;
    const response = NextResponse.json({
      ok: true,
      configured: generated.configured,
      providerLabel: generated.providerLabel,
      policyNote: generated.text
        ? `${generated.policyNote} ${catalogNotice}`
        : `AI 제공자 응답이 없어 규칙 기반 보완 제안을 반환했습니다. ${catalogNotice}`,
      catalogStatus,
      rubricItem: {
        id: promptBundle.rubricItem.id,
        title: promptBundle.rubricItem.title,
        category: promptBundle.rubricItem.category,
        categoryLabel: rubricCategoryLabel(promptBundle.rubricItem.category)
      },
      documentKey: parsed.request.documentKey,
      text,
      sources: [...sources.slice(0, 3), ...catalogSources.slice(0, 2)]
    });

    applyPublicAskWorkHeaders(response, "enhanced", workLease.weight);
    return applyPublicRateLimitHeader(response, rateLimit);
  } finally {
    await workLease.release();
  }
}

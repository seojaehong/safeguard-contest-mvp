import { resolvePositiveIntEnv } from "@/lib/ai-deliverables-policy";
import { DEFAULT_ANTHROPIC_MODEL } from "@/lib/ai-provider-policy";
import { anthropicKeyCandidates, createAnthropicMessage } from "@/lib/anthropic-client";
import { buildDbHarnessPacket } from "@/lib/db-harness";
import { createLogger } from "@/lib/logger";
import { MAX_INPUT_HAZARD_PHOTO_FILES } from "@/lib/operation-improvements";
import {
  AllPhotoCandidatesExcluded,
  PhotoOutputError,
  type PhotoOutputDiagnostic,
  HAZARD_PHOTO_SIGNATURE_MIME_TYPES,
  HAZARD_PHOTO_MODEL_LIMITS,
  HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA,
  buildHazardCandidateReferenceQuery,
  canFallbackFromClaudePhotoError,
  createPendingHazardPhotoUserDecision,
  filterPositivelyRelevantHazardReferences,
  hasMatchingHazardPhotoSignature,
  parseHazardPhotoModelPayload,
  type HazardPhotoSignatureMimeType,
  type HazardPhotoUserDecision
} from "@/lib/photo-vision-analysis-policy";
import {
  deriveSafetyReferenceOperationalView,
  getSafetyReferenceDisplaySummary,
  getSafetyReferenceDisplayTitle,
  isKoshaTechnicalReference,
  isSafetyReferenceDirectEligible,
  type SafetyReferenceItem,
  type SafetyReferenceSearchResult
} from "@/lib/safety-reference-catalog";
import { searchSafetyReferences } from "@/lib/safety-reference-catalog-server";
import { readBoundedResponseText } from "@/lib/server/upstream-http";

const log = createLogger("photo-vision");
const PHOTO_VISION_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;

function isControlExtractableFromBody(item: SafetyReferenceItem, control: string): boolean {
  if (!isKoshaTechnicalReference(item)) return true;
  const body = (item.body ?? "").normalize("NFC").replace(/\s+/gu, "");
  const extract = control.normalize("NFC").replace(/\s+/gu, "").trim();
  return Boolean(body && extract && body.includes(extract));
}

export type ImprovementVisionAnalysis = {
  status: "analyzed" | "unconfigured" | "failed";
  provider: "openai";
  model: string;
  summary: string;
  detectedHazards: string[];
  observedImprovement: string;
  ocrText: string;
  reflectedDocuments: string[];
  errorMessage?: string;
};

export type ImprovementAnalysisMode = "vision_ocr" | "photo_pair_unanalyzed" | "manual_text";

export type ImprovementAnalysisPayload = {
  status: ImprovementVisionAnalysis["status"];
  provider: ImprovementVisionAnalysis["provider"];
  model: string;
  candidateText: string;
  summary: string;
  detectedHazards: string[];
  observedImprovement: string;
  ocrText: string;
  reflectedDocuments: string[];
  sourcePhotoNames: string[];
  photoCount: number;
  siteSignals: string[];
  visionEvidence: string;
  errorMessage: string | null;
  photoPairAttached: boolean;
  analysisMode: ImprovementAnalysisMode;
  userLabel: string;
  exportable: boolean;
};

type ResponsesApiContent = {
  type: string;
  text?: string;
  image_url?: string;
};

type ResponsesApiResponse = {
  id?: string;
  model?: string;
  created_at?: number;
  output_text?: string;
  output?: Array<{
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
};

const DEFAULT_MODEL = "gpt-4.1-mini";
const VISION_TIMEOUT_MS = resolvePositiveIntEnv(process.env.OPENAI_VISION_TIMEOUT_MS, 20_000);
export const MAX_HAZARD_PHOTO_FILES = MAX_INPUT_HAZARD_PHOTO_FILES;
export const MAX_HAZARD_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_HAZARD_PHOTO_TOTAL_BYTES = 40 * 1024 * 1024;
export const MAX_HAZARD_PHOTO_REQUEST_BYTES = MAX_HAZARD_PHOTO_TOTAL_BYTES + 1024 * 1024;
export const HAZARD_PHOTO_PROVIDER_CONCURRENCY = 5;
export const HAZARD_PHOTO_HARNESS_CONCURRENCY = 2;
export const HAZARD_PHOTO_MIME_TYPES = HAZARD_PHOTO_SIGNATURE_MIME_TYPES;

export type HazardPhotoFileValidation = {
  mode: "signature_only";
  decodesPixels: false;
  signatureBytes: 12;
  description: string;
};

export const HAZARD_PHOTO_FILE_VALIDATION: HazardPhotoFileValidation = {
  mode: "signature_only",
  decodesPixels: false,
  signatureBytes: 12,
  description: "JPEG/PNG/WebP 파일-family 시그니처만 확인하며 실제 pixel decode는 vision provider 단계에서 수행합니다."
};

export type HazardPhotoSeverity = "high" | "medium" | "low" | "review";

export type HazardPhotoObservation = {
  kind: "visual" | "ocr";
  text: string;
};

export type HazardPhotoVisionProvider = {
  name: string;
  model: string;
  mode: "live" | "mock";
  analyze: (input: {
    question: string;
    prompt: string;
    photo: File;
    photoIndex: number;
    signal?: AbortSignal;
  }) => Promise<string | HazardPhotoProviderOutput>;
};

export type HazardPhotoProviderOutput = {
  outputText: string;
  stopReason?: string | null;
  responseId: string | null;
  model: string;
  createdAt: number | null;
};

export type HazardPhotoProviderResponse = {
  responseId: string;
  model: string;
  createdAt: number | null;
};

export type HazardPhotoHarnessEvidence = {
  sourceId: string;
  sourceType: "safeclaw-db" | "mcp";
  title: string;
  excerpt: string;
  catalogSourceId?: string;
  sourceUrl?: string | null;
  itemType?: string;
  evidenceRole?: "direct" | "supporting";
  stableDocumentKey?: string;
  anchor?: { page: number; excerpt: string };
  quality?: "accepted" | "review_required";
  lifecycle?: "current" | "stale" | "retired";
  directEligible?: boolean;
  reviewRequired?: boolean;
  retrievals?: HazardPhotoReferenceRetrieval[];
};

export type HazardPhotoReferenceRetrieval = {
  channel: "direct" | "sif" | "supporting";
  query: string;
  mode: SafetyReferenceSearchResult["retrievalMode"];
  source: NonNullable<SafetyReferenceItem["retrieval_source"]> | null;
  vectorAttempted: boolean;
  vectorOk: boolean;
  vectorModel: string;
};

export type HazardPhotoHarnessControl = {
  text: string;
  evidenceSourceIds: string[];
};

export type HazardPhotoVisionCandidate = {
  id: string;
  label: string;
  detail: string;
  severity: HazardPhotoSeverity;
  evidence: string;
  reflectedDocuments: string[];
  sourcePhotoNames: string[];
  observation: string;
  inference: string;
  modelRole: "hazard_candidate";
  harness: {
    authority: "safeclaw-db-mcp";
    status: "pending" | "confirmed" | "insufficient";
    evidence: HazardPhotoHarnessEvidence[];
    confirmedControls: HazardPhotoHarnessControl[];
    confirmedAt: string | null;
    errorMessage: string | null;
  };
  userDecision: HazardPhotoUserDecision;
};

type ParsedHazardPhotoVisionOutput = {
  provider: string;
  model: string;
  summary: string;
  observations: HazardPhotoObservation[];
  candidates: HazardPhotoVisionCandidate[];
  ocrText: string;
  siteSignals: string[];
  photoCount: number;
  excludedCandidateCount: number;
  excludedCandidates: string[];
  errorMessage?: string;
} & (
  | { status: "analyzed"; failure?: never }
  | { status: "failed"; failure: {
    code: "all_candidates_excluded" | "invalid_model_output";
    diagnostic: PhotoOutputDiagnostic;
  } }
);

export type HazardPhotoAnalysisErrorCode =
  | "empty_file"
  | "unsupported_mime"
  | "invalid_signature"
  | "file_too_large"
  | "provider_unconfigured"
  | "provider_error"
  | "invalid_model_output"
  | "all_candidates_excluded";

export type HazardPhotoAnalysisError = {
  code: HazardPhotoAnalysisErrorCode;
  message: string;
  retryable: boolean;
  diagnostic?: PhotoOutputDiagnostic;
};

export type HazardPhotoImageAnalysis = {
  id: string;
  index: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  status: "analyzed" | "rejected" | "failed" | "unconfigured";
  provider: string;
  fallbackUsed?: boolean;
  providerMode: "live" | "mock" | "unconfigured";
  model: string;
  providerResponse: HazardPhotoProviderResponse | null;
  summary: string;
  observations: HazardPhotoObservation[];
  candidates: HazardPhotoVisionCandidate[];
  ocrText: string;
  siteSignals: string[];
  // Includes candidates excluded from images with no surviving candidate.
  excludedCandidateCount: number;
  error: HazardPhotoAnalysisError | null;
};

export type HazardPhotoHarnessResolution = {
  lookupFailed?: true;
  candidateId: string;
  status: "confirmed" | "insufficient";
  evidence: HazardPhotoHarnessEvidence[];
  confirmedControls: HazardPhotoHarnessControl[];
  confirmedAt: string | null;
  errorMessage: string | null;
};

export type HazardPhotoHarnessResolver = {
  name: string;
  resolve: (input: {
    question: string;
    candidates: HazardPhotoVisionCandidate[];
    images: HazardPhotoImageAnalysis[];
    signal?: AbortSignal;
  }) => Promise<HazardPhotoHarnessResolution[]>;
};

export type HazardPhotoVisionAnalysis = {
  status: "analyzed" | "partial" | "unconfigured" | "failed";
  provider: string;
  fallbackUsed?: boolean;
  providerMode: "live" | "mock" | "unconfigured";
  model: string;
  providerResponses: Array<HazardPhotoProviderResponse & { photoId: string }>;
  fileValidation: HazardPhotoFileValidation;
  summary: string;
  observations: HazardPhotoObservation[];
  candidates: HazardPhotoVisionCandidate[];
  ocrText: string;
  siteSignals: string[];
  photoCount: number;
  images: HazardPhotoImageAnalysis[];
  counts: {
    submitted: number;
    analyzed: number;
    rejected: number;
    failed: number;
    unconfigured: number;
    candidates: number;
    harnessConfirmed: number;
    harnessInsufficient: number;
  };
  harness: {
    modelRole: "candidate_only";
    authority: "safeclaw-db-mcp";
    status: "pending" | "confirmed" | "insufficient";
    confirms: ["evidence", "confirmedControls"];
    confirmedAt: string | null;
    errorMessage: string | null;
  };
  errorMessage?: string;
};

export type PhotoVisionReadiness = {
  ok: boolean;
  status: "ready" | "unconfigured";
  provider: "claude" | "openai";
  model: string;
  apiKeyPresent: boolean;
  timeoutMs: number;
  maxInputPhotos: number;
  maxBytesPerPhoto: number;
  maxTotalPhotoBytes: number;
  maxRequestBytes: number;
  fileValidation: HazardPhotoFileValidation;
  allowedMimeTypes: string[];
  hazardAnalysisEndpoint: "/api/input-photos/hazard-analysis";
  hazardAnalysisMethod: "POST multipart/form-data";
  improvementEndpointPattern: "/api/workpacks/[id]/improvements";
  acceptedOnly: true;
  beforeAfterSupported: true;
  ocrSupported: true;
  exportTargets: string[];
  flow: Array<{
    step: string;
    label: string;
    detail: string;
  }>;
  message: string;
};

function configuredApiKey(env: Record<string, string | undefined> = process.env) {
  return env.OPENAI_API_KEY?.trim() || "";
}

function configuredModel(env: Record<string, string | undefined> = process.env) {
  return env.OPENAI_VISION_MODEL?.trim() || env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
}

function claudeVisionModel(env: Record<string, string | undefined>) {
  return env.ANTHROPIC_VISION_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
}

export function getPhotoVisionReadiness(
  env: Record<string, string | undefined> = process.env
): PhotoVisionReadiness {
  const hasClaude = anthropicKeyCandidates(undefined, env).length > 0;
  const hasOpenAi = Boolean(configuredApiKey(env));
  const apiKeyPresent = hasClaude || hasOpenAi;
  const provider = hasClaude || !hasOpenAi ? "claude" : "openai";
  return {
    ok: apiKeyPresent,
    status: apiKeyPresent ? "ready" : "unconfigured",
    provider,
    model: provider === "claude" ? claudeVisionModel(env) : configuredModel(env),
    apiKeyPresent,
    timeoutMs: VISION_TIMEOUT_MS,
    maxInputPhotos: MAX_HAZARD_PHOTO_FILES,
    maxBytesPerPhoto: MAX_HAZARD_PHOTO_BYTES,
    maxTotalPhotoBytes: MAX_HAZARD_PHOTO_TOTAL_BYTES,
    maxRequestBytes: MAX_HAZARD_PHOTO_REQUEST_BYTES,
    fileValidation: HAZARD_PHOTO_FILE_VALIDATION,
    allowedMimeTypes: [...HAZARD_PHOTO_MIME_TYPES],
    hazardAnalysisEndpoint: "/api/input-photos/hazard-analysis",
    hazardAnalysisMethod: "POST multipart/form-data",
    improvementEndpointPattern: "/api/workpacks/[id]/improvements",
    acceptedOnly: true,
    beforeAfterSupported: true,
    ocrSupported: true,
    exportTargets: ["위험성평가표", "TBM 브리핑", "TBM 기록", "사진/증빙", "작업 이력 MD", "하네스 JSONL"],
    flow: [
      {
        step: "attach",
        label: "현장 사진 첨부",
        detail: `입력 화면의 + 첨부에서 최대 ${MAX_HAZARD_PHOTO_FILES}장까지 받습니다.`
      },
      {
        step: "analyze",
        label: "Vision/OCR 후보 도출",
        detail: "Claude 또는 OpenAI가 사진에서 관찰한 사실과 추론을 구분해 위험 후보를 도출합니다."
      },
      {
        step: "ground",
        label: "DB/MCP 근거 확정",
        detail: "SafeClaw DB/MCP 하네스가 후보별 근거 source ID와 현장 통제를 확정하거나 근거 부족으로 잠급니다."
      },
      {
        step: "review",
        label: "사용자 채택·기각",
        detail: "하네스가 확정한 후보를 사용자가 채택하거나 기각하고, 채택한 항목만 개선 메모리에 들어갑니다."
      },
      {
        step: "export",
        label: "운영 메모리 보존",
        detail: "채택된 후보와 Before/After 개선사항은 MD/JSONL export와 다음 DB 하네스 입력에 보존됩니다."
      }
    ],
    message: apiKeyPresent
      ? "Vision/OCR 사진 분석 실행 환경이 준비되어 있습니다."
      : "ANTHROPIC_API_KEY와 OPENAI_API_KEY가 모두 없어 사진은 첨부/저장되지만 Vision/OCR 분석은 보류됩니다."
  };
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function pendingHarnessReview(): Pick<HazardPhotoVisionCandidate, "harness" | "userDecision"> {
  return {
    harness: {
      authority: "safeclaw-db-mcp",
      status: "pending",
      evidence: [],
      confirmedControls: [],
      confirmedAt: null,
      errorMessage: null
    },
    userDecision: createPendingHazardPhotoUserDecision("pending")
  };
}

function extractResponseText(value: unknown) {
  if (!isRecord(value)) return "";
  if (typeof value.output_text === "string") return value.output_text;
  const response = value as ResponsesApiResponse;
  return (response.output || [])
    .flatMap((item) => item.content || [])
    .map((content) => content.text || "")
    .join("")
    .trim();
}

function normalizeJsonPayload(value: string) {
  const trimmed = value.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1).trim();
  }
  return trimmed;
}

export function parseImprovementVisionOutput(value: string, fallback: {
  model: string;
  provider?: "openai";
}): ImprovementVisionAnalysis {
  try {
    const parsed = JSON.parse(normalizeJsonPayload(value)) as unknown;
    if (!isRecord(parsed)) throw new Error("Vision output is not an object");
    return {
      status: "analyzed",
      provider: fallback.provider || "openai",
      model: fallback.model,
      summary: readText(parsed.summary),
      detectedHazards: normalizeStringArray(parsed.detectedHazards),
      observedImprovement: readText(parsed.observedImprovement),
      ocrText: readText(parsed.ocrText),
      reflectedDocuments: normalizeStringArray(parsed.reflectedDocuments)
    };
  } catch (error) {
    return {
      status: "failed",
      provider: fallback.provider || "openai",
      model: fallback.model,
      summary: "",
      detectedHazards: [],
      observedImprovement: "",
      ocrText: "",
      reflectedDocuments: [],
      errorMessage: error instanceof Error ? error.message : "Vision output parse failed"
    };
  }
}

export function parseHazardPhotoVisionOutput(value: string, fallback: {
  model: string;
  provider?: string;
  photoNames: string[];
  stopReason?: string | null;
}): ParsedHazardPhotoVisionOutput {
  try {
    if (fallback.stopReason === "refusal") {
      throw new PhotoOutputError("provider", "refusal", "stop_reason", "Photo provider declined the request");
    }
    if (!value.trim()) {
      throw new PhotoOutputError("provider", "empty_text", "output", "Photo provider returned no text");
    }
    const parsed = JSON.parse(normalizeJsonPayload(value)) as unknown;
    const modelPayload = parseHazardPhotoModelPayload(parsed);
    const candidates = modelPayload.candidates.map((item, index): HazardPhotoVisionCandidate => ({
        id: `candidate-${index + 1}`,
        label: item.label,
        detail: item.inference,
        severity: "review",
        evidence: "",
        reflectedDocuments: [],
        sourcePhotoNames: fallback.photoNames,
        observation: item.observation,
        inference: item.inference,
        modelRole: "hazard_candidate",
        ...pendingHarnessReview()
      }));
    return {
      status: "analyzed",
      provider: fallback.provider || "openai",
      model: fallback.model,
      summary: modelPayload.summary,
      observations: modelPayload.observations,
      candidates,
      ocrText: modelPayload.ocrText,
      siteSignals: modelPayload.siteSignals,
      photoCount: fallback.photoNames.length,
      excludedCandidateCount: modelPayload.excludedCandidates.length,
      excludedCandidates: modelPayload.excludedCandidates
    };
  } catch (error) {
    const exclusions = error instanceof AllPhotoCandidatesExcluded ? error.exclusions : [];
    const rejection = exclusions[0] ?? error;
    const diagnostic: PhotoOutputDiagnostic = rejection instanceof PhotoOutputError ? rejection.diagnostic
      : error instanceof SyntaxError ? { stage: "json", rule: "invalid_json", path: "output" }
      : { stage: "parser", rule: "unexpected_error", path: "output" };
    return {
      status: "failed",
      failure: { code: exclusions.length ? "all_candidates_excluded" : "invalid_model_output", diagnostic },
      provider: fallback.provider || "openai",
      model: fallback.model,
      summary: "",
      observations: [],
      candidates: [],
      ocrText: "",
      siteSignals: [],
      photoCount: fallback.photoNames.length,
      excludedCandidateCount: exclusions.length,
      excludedCandidates: exclusions.map(item => item.message),
      errorMessage: rejection instanceof PhotoOutputError ? rejection.message : "Hazard photo vision output parse failed"
    };
  }
}

export function buildImprovementVisionPrompt(input: {
  taskLabel: string;
  hazardLabel: string;
  reflectedDocuments: string[];
}) {
  return [
    "당신은 현장 안전 개선 Before/After 사진 검토 보조자입니다.",
    "사진에서 보이는 위험요인, 개선 후 달라진 점, 표지판/문구 OCR을 확인합니다.",
    "단정적 법적 판단이나 안전 보장 표현은 금지합니다.",
    "응답은 JSON 객체만 반환합니다.",
    `작업: ${input.taskLabel}`,
    `핵심 위험: ${input.hazardLabel}`,
    `반영 후보 문서: ${input.reflectedDocuments.join(", ")}`,
    "필드: summary, detectedHazards, observedImprovement, ocrText, reflectedDocuments"
  ].join("\n");
}

export function buildHazardPhotoVisionPrompt(input: {
  question: string;
  photoNames: string[];
}) {
  return [
    "당신은 건설·시설관리 현장 사진 위험요인 검토 보조자입니다.",
    "각 호출은 사진 1장을 사진별로 독립 분석하며, 다른 사진의 성공이나 실패를 전제로 삼지 않습니다.",
    "observation에는 사진에서 직접 보이는 사실 또는 OCR 문구만 적습니다.",
    "inference에는 observation에서 추론한 위험 가능성만 적고 문장 끝을 「현장 확인 필요」로 맺습니다.",
    "「점검 필요」·「착용 필요」·「교육 필요」·「설치 필요」처럼 조치를 요구하는 표현은 어느 필드에도 쓰지 않습니다. 이런 표현이 든 후보는 화면에서 빠집니다.",
    "모델은 위험 후보만 제시합니다. 근거 확정과 조치 확정은 SafeClaw DB/MCP 하네스의 책임입니다.",
    "법적 판단, 안전 보장, 확정 위험도, 근거 ID, 법령 인용, 개선 조치, 사용자 채택 여부를 출력하지 않습니다.",
    "summary와 siteSignals에는 관찰 요약과 현장 명사만 적고 통제·법적 근거 주장을 넣지 않습니다.",
    "응답은 JSON 객체만 반환합니다.",
    `현장 입력: ${input.question}`,
    `사진 파일명(${input.photoNames.length}장): ${input.photoNames.join(", ")}`,
    `후보는 최대 ${HAZARD_PHOTO_MODEL_LIMITS.candidates}개로 제한하고 observations와 candidates를 각각 1개 이상 반환합니다.`,
    `문자열 제한: summary ${HAZARD_PHOTO_MODEL_LIMITS.summary}자, observation/inference ${HAZARD_PHOTO_MODEL_LIMITS.observation}자, label ${HAZARD_PHOTO_MODEL_LIMITS.candidateLabel}자, ocrText ${HAZARD_PHOTO_MODEL_LIMITS.ocrText}자, siteSignal ${HAZARD_PHOTO_MODEL_LIMITS.siteSignal}자.`,
    "허용 필드 외 추가 필드는 출력하지 않습니다. kind는 observations의 각 객체에서만 씁니다.",
    "허용 필드와 형식: summary 문자열, observations 객체 배열[{kind: \"visual\" 또는 \"ocr\", text: 문자열}], candidates 객체 배열[{label, observation, inference: 모두 문자열}], ocrText 문자열(글자가 없으면 빈 문자열), siteSignals 문자열 배열.",
    "siteSignals는 문자열 배열입니다. 현장 명사를 항목 하나에 하나씩 넣습니다(예: [\"분전반\", \"시약장\"]). 쉼표로 이은 문자열 하나로 보내지 않습니다."
  ].join("\n");
}

// 위험요인 사진 경로 전용 응답 형식. 전후 개선 사진(postOpenAiVision)은 다른 필드를 쓰므로 걸지 않는다.
const HAZARD_PHOTO_RESPONSE_FORMAT = {
  type: "json_schema",
  name: "hazard_photo_candidates",
  strict: true,
  schema: HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA
} as const;

function resolveAnalysisMode(input: {
  visionStatus: ImprovementVisionAnalysis["status"];
  hasBeforePhoto: boolean;
  hasAfterPhoto: boolean;
}): ImprovementAnalysisMode {
  const photoPairAttached = input.hasBeforePhoto && input.hasAfterPhoto;
  if (photoPairAttached && input.visionStatus === "analyzed") return "vision_ocr";
  if (photoPairAttached) return "photo_pair_unanalyzed";
  return "manual_text";
}

function analysisUserLabel(mode: ImprovementAnalysisMode, status: ImprovementVisionAnalysis["status"]) {
  if (mode === "vision_ocr") return "vision/OCR 분석 완료";
  if (mode === "manual_text") return "수기 개선사항";
  if (status === "failed") return "사진쌍 저장 · vision/OCR 실패";
  return "사진쌍 저장 · vision/OCR 보류";
}

export function buildImprovementAnalysisPayload(input: {
  vision: ImprovementVisionAnalysis;
  candidateText: string;
  reflectedDocuments: string[];
  hasBeforePhoto: boolean;
  hasAfterPhoto: boolean;
  sourcePhotoNames?: string[];
  siteSignals?: string[];
}): ImprovementAnalysisPayload {
  const photoPairAttached = input.hasBeforePhoto && input.hasAfterPhoto;
  const sourcePhotoNames = (input.sourcePhotoNames || []).map((name) => name.trim()).filter(Boolean).slice(0, 10);
  const inferredPhotoCount = [input.hasBeforePhoto, input.hasAfterPhoto].filter(Boolean).length;
  const photoCount = sourcePhotoNames.length || inferredPhotoCount;
  const siteSignals = (input.siteSignals || []).map((signal) => signal.trim()).filter(Boolean).slice(0, 12);
  const analysisMode = resolveAnalysisMode({
    visionStatus: input.vision.status,
    hasBeforePhoto: input.hasBeforePhoto,
    hasAfterPhoto: input.hasAfterPhoto
  });

  return {
    status: input.vision.status,
    provider: input.vision.provider,
    model: input.vision.model,
    candidateText: input.candidateText,
    summary: input.vision.summary,
    detectedHazards: input.vision.detectedHazards,
    observedImprovement: input.vision.observedImprovement,
    ocrText: input.vision.ocrText,
    reflectedDocuments: input.reflectedDocuments,
    sourcePhotoNames,
    photoCount,
    siteSignals,
    visionEvidence: input.vision.summary || input.vision.observedImprovement,
    errorMessage: input.vision.errorMessage || null,
    photoPairAttached,
    analysisMode,
    userLabel: analysisUserLabel(analysisMode, input.vision.status),
    exportable: true
  };
}

async function fileToDataUrl(file: File) {
  const buffer = Buffer.from(await file.arrayBuffer());
  const contentType = file.type || "application/octet-stream";
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

async function postOpenAiVisionImages(input: {
  apiKey: string;
  model: string;
  prompt: string;
  photos: File[];
  signal?: AbortSignal;
  textFormat?: typeof HAZARD_PHOTO_RESPONSE_FORMAT;
}) {
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(input.signal?.reason);
  input.signal?.throwIfAborted();
  input.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const timeout = setTimeout(() => controller.abort(
    new DOMException("Photo vision provider timed out", "TimeoutError")
  ), VISION_TIMEOUT_MS);
  try {
    const imageUrls = await Promise.all(input.photos.map((photo) => fileToDataUrl(photo)));
    input.signal?.throwIfAborted();
    const content: ResponsesApiContent[] = [
      { type: "input_text", text: input.prompt },
      ...imageUrls.map((imageUrl) => ({ type: "input_image", image_url: imageUrl }))
    ];

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: input.model,
        input: [{ role: "user", content }],
        temperature: 0.1,
        store: false,
        ...(input.textFormat ? { text: { format: input.textFormat } } : {})
      }),
      signal: controller.signal
    });

    const raw = await readBoundedResponseText(response, {
      label: "OpenAI photo vision response",
      maxBytes: PHOTO_VISION_RESPONSE_MAX_BYTES,
    });
    if (!response.ok) {
      const correlationId = crypto.randomUUID();
      log.error("OpenAI photo vision request failed", {
        correlationId,
        status: response.status,
        body: raw.slice(0, 2048)
      });
      throw new Error(`Photo vision provider request failed. Reference: ${correlationId}`);
    }

    const data = JSON.parse(raw) as unknown;
    const record = isRecord(data) ? data : {};
    return {
      outputText: extractResponseText(data),
      responseId: readText(record.id) || null,
      model: readText(record.model) || input.model,
      createdAt: typeof record.created_at === "number" && Number.isFinite(record.created_at)
        ? record.created_at
        : null
    } satisfies HazardPhotoProviderOutput;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abortFromCaller);
  }
}

async function postOpenAiVision(input: {
  apiKey: string;
  model: string;
  prompt: string;
  beforePhoto: File;
  afterPhoto: File;
}) {
  const response = await postOpenAiVisionImages({
    apiKey: input.apiKey,
    model: input.model,
    prompt: input.prompt,
    photos: [input.beforePhoto, input.afterPhoto]
  });
  return response.outputText;
}

export function createOpenAiHazardPhotoVisionProvider(
  env: Record<string, string | undefined> = process.env
): HazardPhotoVisionProvider | null {
  const apiKey = configuredApiKey(env);
  if (!apiKey) return null;
  const model = configuredModel(env);
  return {
    name: "openai",
    model,
    mode: "live",
    analyze: async ({ prompt, photo, signal }) => postOpenAiVisionImages({
      apiKey,
      model,
      prompt,
      photos: [photo],
      signal,
      textFormat: HAZARD_PHOTO_RESPONSE_FORMAT
    })
  };
}

export function createClaudeHazardPhotoVisionProvider(
  env: Record<string, string | undefined>
) {
  const [apiKey] = anthropicKeyCandidates(undefined, env);
  if (!apiKey) return null;
  const model = claudeVisionModel(env);
  return {
    name: "claude",
    model,
    mode: "live",
    analyze: async ({ prompt, photo, signal }) => {
      const mediaType = photo.type.toLowerCase() as HazardPhotoSignatureMimeType; // validated before dispatch
      const data = Buffer.from(await photo.arrayBuffer()).toString("base64");
      const message = await createAnthropicMessage(model, [
        { type: "text", text: prompt },
        { type: "image", source: { type: "base64", media_type: mediaType, data } }
      ], {
        maxOutputTokens: 4096, timeoutMs: VISION_TIMEOUT_MS, signal, logLabel: "hazard-photo",
        outputFormat: { type: "json_schema", schema: HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA }
      }, apiKey);
      return {
        outputText: message.text,
        stopReason: message.stopReason,
        usage: message.usage,
        responseId: message.id,
        model: message.model || model,
        createdAt: null
      };
    }
  } satisfies HazardPhotoVisionProvider;
}

function uniqueSafetyReferences(items: SafetyReferenceItem[]): SafetyReferenceItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const run = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    () => run()
  ));
  return results;
}

function resolveCandidateFromReferences(input: {
  query: string;
  candidate: HazardPhotoVisionCandidate;
  references: SafetyReferenceItem[];
  provenanceByReference: ReadonlyMap<string, HazardPhotoReferenceRetrieval[]>;
}): HazardPhotoHarnessResolution {
  const operationalByReferenceId = new Map(input.references.map((item) => [
    item.id,
    deriveSafetyReferenceOperationalView(item)
  ]));
  const packet = buildDbHarnessPacket({
    question: input.query,
    references: input.references
  });
  const matchedReferences = uniqueSafetyReferences([
    ...packet.directEvidence,
    ...packet.sifCases,
    ...packet.supportingEvidence
  ]).slice(0, 6);
  const evidence = matchedReferences.map((item): HazardPhotoHarnessEvidence => {
    const operational = operationalByReferenceId.get(item.id);
    return {
      sourceId: item.id,
      sourceType: "safeclaw-db",
      title: getSafetyReferenceDisplayTitle(item),
      excerpt: getSafetyReferenceDisplaySummary(item).slice(0, 500),
      catalogSourceId: item.source_id,
      sourceUrl: item.source_url || null,
      itemType: item.item_type,
      evidenceRole: item.evidence_role || "supporting",
      stableDocumentKey: item.kosha_guide?.stableDocumentKey,
      anchor: item.kosha_guide?.anchors[0],
      quality: item.kosha_guide?.quality,
      lifecycle: item.kosha_guide?.lifecycle,
      directEligible: item.kosha_guide?.directEligible,
      reviewRequired: operational?.reviewRequired || !isSafetyReferenceDirectEligible(item),
      retrievals: input.provenanceByReference.get(item.id) || []
    };
  });
  const controlsByText = new Map<string, HazardPhotoHarnessControl>();
  let hasConfirmedControl = false;

  matchedReferences.forEach((item) => {
    const operational = operationalByReferenceId.get(item.id);
    if (!operational || operational.reviewRequired) return;
    const groundedControls = operational.controls.filter((control) => (
      isControlExtractableFromBody(item, control)
    ));
    if (groundedControls.length) hasConfirmedControl = true;
    groundedControls.slice(0, 2).forEach((control) => {
      const text = control.trim();
      if (!text) return;
      const existing = controlsByText.get(text);
      if (existing) {
        if (!existing.evidenceSourceIds.includes(item.id)) existing.evidenceSourceIds.push(item.id);
        return;
      }
      controlsByText.set(text, { text, evidenceSourceIds: [item.id] });
    });
  });

  const confirmedControls = [...controlsByText.values()].slice(0, 6);
  const confirmed = packet.directEvidence.length > 0 && evidence.length > 0 && confirmedControls.length > 0 && hasConfirmedControl;
  return {
    candidateId: input.candidate.id,
    status: confirmed ? "confirmed" : "insufficient",
    evidence: confirmed ? evidence : [],
    confirmedControls: confirmed ? confirmedControls : [],
    confirmedAt: confirmed ? new Date().toISOString() : null,
    errorMessage: confirmed ? null : "DB/MCP 하네스가 직접 근거와 통제를 확정하지 못했습니다."
  };
}

// Shared by all photo resolvers. A grant covers one DB request through body consumption.
const PHOTO_DB_CONCURRENCY = 4;
// 근거 단계가 함수 시간 제한(60초)을 다 쓰면 찾은 근거까지 버려진다. 넘은 후보만 「확인 실패」로 남긴다.
const PHOTO_EVIDENCE_BUDGET_MS = 25_000;
let activePhotoRequests = 0;
const waitingPhotoRequests = new Set<() => void>();

function releasePhotoDbSlot(): void {
  const next = waitingPhotoRequests.values().next();
  if (next.done) {
    activePhotoRequests--;
    return;
  }
  waitingPhotoRequests.delete(next.value);
  next.value();
}

async function acquirePhotoDbSlot(signal?: AbortSignal): Promise<() => void> {
  signal?.throwIfAborted();
  if (activePhotoRequests < PHOTO_DB_CONCURRENCY) {
    activePhotoRequests++;
    return releasePhotoDbSlot;
  }
  return new Promise((resolve, reject) => {
    const grant = () => {
      signal?.removeEventListener("abort", abort);
      resolve(releasePhotoDbSlot);
    };
    const abort = () => {
      waitingPhotoRequests.delete(grant);
      reject(signal?.reason);
    };
    waitingPhotoRequests.add(grant);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export function createSafeClawDbMcpHazardResolver(): HazardPhotoHarnessResolver {
  return {
    name: "safeclaw-db-mcp",
    resolve: async ({ question, candidates, signal }) => {
      const budget = AbortSignal.timeout(PHOTO_EVIDENCE_BUDGET_MS);
      const searchSignal = signal ? AbortSignal.any([signal, budget]) : budget;
      return mapWithConcurrency(
      candidates,
      HAZARD_PHOTO_HARNESS_CONCURRENCY,
      async (candidate) => {
        signal?.throwIfAborted();
        const query = buildHazardCandidateReferenceQuery({ question, candidate });
        try {
          const search = { query, limit: 6, signal: searchSignal, acquireDbSlot: acquirePhotoDbSlot };
          const [direct, sif, supporting] = await Promise.all([
            searchSafetyReferences({ ...search, evidenceRole: "direct" }),
            searchSafetyReferences({ ...search, itemType: "sif-case" }),
            searchSafetyReferences({ ...search, evidenceRole: "supporting" })
          ]);
          const provenanceByReference = new Map<string, HazardPhotoReferenceRetrieval[]>();
          ([
            ["direct", direct],
            ["sif", sif],
            ["supporting", supporting]
          ] as const).forEach(([channel, result]) => {
            result.items.forEach((item) => {
              const retrieval: HazardPhotoReferenceRetrieval = {
                channel,
                query: result.query,
                mode: result.retrievalMode,
                source: item.retrieval_source || null,
                vectorAttempted: result.vectorSearch.attempted,
                vectorOk: result.vectorSearch.ok,
                vectorModel: result.vectorSearch.model
              };
              const current = provenanceByReference.get(item.id) || [];
              current.push(retrieval);
              provenanceByReference.set(item.id, current);
            });
          });
          const referencePool = uniqueSafetyReferences([
            ...direct.items,
            ...sif.items,
            ...supporting.items
          ]);
          const references = filterPositivelyRelevantHazardReferences(candidate, referencePool);
          const resolution = resolveCandidateFromReferences({ query, candidate, references, provenanceByReference });
          if (resolution.status === "insufficient" && (!direct.ok || !sif.ok || !supporting.ok)) {
            resolution.lookupFailed = true;
          }
          return resolution;
        } catch (error) {
          signal?.throwIfAborted();
          const message = error instanceof Error ? error.message : "Candidate DB/MCP search failed";
          log.error(`Hazard candidate DB/MCP search failed: ${candidate.id}`, error);
          return {
            candidateId: candidate.id,
            lookupFailed: true,
            status: "insufficient" as const,
            evidence: [],
            confirmedControls: [],
            confirmedAt: null,
            errorMessage: message
          };
        }
      }
      );
    }
  };
}

export async function validateHazardPhotoFile(photo: File): Promise<HazardPhotoAnalysisError | null> {
  if (photo.size <= 0) {
    return {
      code: "empty_file",
      message: `${photo.name || "이름 없는 사진"} 파일이 비어 있습니다.`,
      retryable: false
    };
  }

  const mimeType = photo.type.trim().toLowerCase();
  if (!HAZARD_PHOTO_MIME_TYPES.some((allowed) => allowed === mimeType)) {
    return {
      code: "unsupported_mime",
      message: `${photo.name || "이름 없는 사진"}의 MIME 형식(${mimeType || "없음"})은 지원하지 않습니다.`,
      retryable: false
    };
  }

  if (photo.size > MAX_HAZARD_PHOTO_BYTES) {
    return {
      code: "file_too_large",
      message: `${photo.name || "이름 없는 사진"}은 사진별 최대 용량 10MB를 초과합니다.`,
      retryable: false
    };
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = new Uint8Array(await photo.slice(0, 12).arrayBuffer());
  } catch (error) {
    const detail = error instanceof Error ? error.message : "file read failed";
    return {
      code: "invalid_signature",
      message: `${photo.name || "이름 없는 사진"}의 파일 시그니처를 읽지 못했습니다: ${detail}`,
      retryable: false
    };
  }
  if (!hasMatchingHazardPhotoSignature(mimeType as HazardPhotoSignatureMimeType, signatureBytes)) {
    return {
      code: "invalid_signature",
      message: `${photo.name || "이름 없는 사진"}의 파일 내용이 선언된 MIME 형식(${mimeType})과 일치하지 않습니다.`,
      retryable: false
    };
  }

  return null;
}

function harnessContract(input: {
  status?: HazardPhotoVisionAnalysis["harness"]["status"];
  confirmedAt?: string | null;
  errorMessage?: string | null;
} = {}): HazardPhotoVisionAnalysis["harness"] {
  return {
    modelRole: "candidate_only",
    authority: "safeclaw-db-mcp",
    status: input.status || "pending",
    confirms: ["evidence", "confirmedControls"],
    confirmedAt: input.confirmedAt || null,
    errorMessage: input.errorMessage || null
  };
}

function emptyCounts(submitted: number): HazardPhotoVisionAnalysis["counts"] {
  return {
    submitted,
    analyzed: 0,
    rejected: 0,
    failed: 0,
    unconfigured: 0,
    candidates: 0,
    harnessConfirmed: 0,
    harnessInsufficient: 0
  };
}

export async function analyzeHazardPhotos(input: {
  question: string;
  photos: File[];
}, options: {
  provider?: HazardPhotoVisionProvider | null;
  harness?: HazardPhotoHarnessResolver | null;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
} = {}): Promise<HazardPhotoVisionAnalysis> {
  options.signal?.throwIfAborted();
  const env = options.env || process.env;
  const hasInjectedProvider = Object.prototype.hasOwnProperty.call(options, "provider");
  const claude = hasInjectedProvider ? null : createClaudeHazardPhotoVisionProvider(env);
  const openAi = hasInjectedProvider ? null : createOpenAiHazardPhotoVisionProvider(env);
  const provider = hasInjectedProvider ? options.provider || null : claude || openAi;
  const hasInjectedHarness = Object.prototype.hasOwnProperty.call(options, "harness");
  const harnessResolver = hasInjectedHarness
    ? options.harness || null
    : createSafeClawDbMcpHazardResolver();
  const providerName = provider?.name || "claude";
  const providerMode = provider?.mode || "unconfigured";
  const model = provider?.model || claudeVisionModel(env);
  const submitted = input.photos.length;

  if (!submitted) {
    return {
      status: "failed",
      provider: providerName,
      fallbackUsed: false,
      providerMode,
      model,
      summary: "",
      observations: [],
      candidates: [],
      ocrText: "",
      siteSignals: [],
      photoCount: 0,
      images: [],
      providerResponses: [],
      fileValidation: HAZARD_PHOTO_FILE_VALIDATION,
      counts: emptyCounts(0),
      harness: harnessContract(),
      errorMessage: "현장 사진을 1장 이상 첨부해야 vision 위험요인 분석을 실행합니다."
    };
  }

  if (submitted > MAX_HAZARD_PHOTO_FILES) {
    return {
      status: "failed",
      provider: providerName,
      fallbackUsed: false,
      providerMode,
      model,
      summary: "",
      observations: [],
      candidates: [],
      ocrText: "",
      siteSignals: [],
      photoCount: submitted,
      images: [],
      providerResponses: [],
      fileValidation: HAZARD_PHOTO_FILE_VALIDATION,
      counts: {
        ...emptyCounts(submitted),
        rejected: submitted
      },
      harness: harnessContract(),
      errorMessage: `현장 사진은 최대 ${MAX_HAZARD_PHOTO_FILES}장까지 분석할 수 있습니다.`
    };
  }

  const totalPhotoBytes = input.photos.reduce((total, photo) => total + photo.size, 0);
  if (totalPhotoBytes > MAX_HAZARD_PHOTO_TOTAL_BYTES) {
    return {
      status: "failed",
      provider: providerName,
      fallbackUsed: false,
      providerMode,
      model,
      summary: "",
      observations: [],
      candidates: [],
      ocrText: "",
      siteSignals: [],
      photoCount: submitted,
      images: [],
      providerResponses: [],
      fileValidation: HAZARD_PHOTO_FILE_VALIDATION,
      counts: {
        ...emptyCounts(submitted),
        rejected: submitted
      },
      harness: harnessContract(),
      errorMessage: "첨부한 사진의 합계 용량이 허용 한도를 초과합니다."
    };
  }

  const rawImages = await mapWithConcurrency(
    input.photos,
    HAZARD_PHOTO_PROVIDER_CONCURRENCY,
    async (photo, index): Promise<HazardPhotoImageAnalysis> => {
    options.signal?.throwIfAborted();
    const base = {
      id: `photo-${index + 1}`,
      index,
      name: photo.name,
      mimeType: photo.type.trim().toLowerCase(),
      sizeBytes: photo.size,
      provider: providerName,
      fallbackUsed: false,
      providerMode,
      model,
      providerResponse: null,
      summary: "",
      observations: [],
      candidates: [],
      ocrText: "",
      siteSignals: [],
      excludedCandidateCount: 0
    } satisfies Omit<HazardPhotoImageAnalysis, "status" | "error">;
    const validationError = await validateHazardPhotoFile(photo);
    if (validationError) {
      return {
        ...base,
        status: "rejected",
        error: validationError
      };
    }

    if (!provider) {
      return {
        ...base,
        status: "unconfigured",
        error: {
          code: "provider_unconfigured",
          message: "ANTHROPIC_API_KEY와 OPENAI_API_KEY가 모두 없어 현장 사진 vision 분석을 건너뜁니다.",
          retryable: true
        }
      };
    }

    const prompt = buildHazardPhotoVisionPrompt({
      question: input.question,
      photoNames: [photo.name]
    });

    const request = { question: input.question, prompt, photo, photoIndex: index, signal: options.signal };
    let activeProvider = provider;
    let fallbackUsed = provider === openAi;
    try {
      let providerOutput: string | HazardPhotoProviderOutput;
      try {
        providerOutput = await provider.analyze(request);
      } catch (error) {
        options.signal?.throwIfAborted();
        if (provider !== claude || !openAi || !canFallbackFromClaudePhotoError(error)) throw error;
        log.warn("Claude photo provider unavailable; using OpenAI", { model: provider.model });
        activeProvider = openAi;
        fallbackUsed = true;
        providerOutput = await openAi.analyze(request);
      }
      const output = typeof providerOutput === "string"
        ? {
          outputText: providerOutput,
          responseId: null,
          model: activeProvider.model,
          createdAt: null
        }
        : providerOutput;
      const parsed = parseHazardPhotoVisionOutput(output.outputText, {
        model: output.model,
        provider: activeProvider.name,
        stopReason: output.stopReason,
        photoNames: [photo.name]
      });
      if (parsed.excludedCandidateCount > 0) {
        const reason = parsed.status === "failed" ? "all_candidates_excluded" : "some_candidates_excluded";
        log.warn(reason, { count: parsed.excludedCandidateCount, reasons: parsed.excludedCandidates });
      }
      if (parsed.status === "failed") {
        if (parsed.failure.code === "invalid_model_output") {
          log.warn("invalid_model_output", parsed.failure.diagnostic);
        }
        return {
          ...base,
          status: "failed",
          provider: activeProvider.name,
          model: output.model,
          fallbackUsed,
          excludedCandidateCount: parsed.excludedCandidateCount,
          error: {
            code: parsed.failure.code,
            message: parsed.errorMessage || "Hazard photo vision output parse failed",
            diagnostic: parsed.failure.diagnostic,
            retryable: false
          }
        };
      }

      const candidates = parsed.candidates.map((candidate, candidateIndex) => ({
        ...candidate,
        id: `photo-${index + 1}-candidate-${candidateIndex + 1}`,
        sourcePhotoNames: [photo.name]
      }));
      return {
        ...base,
        status: "analyzed",
        provider: activeProvider.name,
        fallbackUsed,
        model: output.model,
        providerResponse: output.responseId ? {
          responseId: output.responseId,
          model: output.model,
          createdAt: output.createdAt
        } : null,
        summary: parsed.summary,
        observations: parsed.observations,
        candidates,
        ocrText: parsed.ocrText,
        siteSignals: parsed.siteSignals,
        excludedCandidateCount: parsed.excludedCandidateCount,
        error: null
      };
    } catch (error) {
      options.signal?.throwIfAborted();
      const message = activeProvider !== claude && error instanceof Error
        ? error.message : "Hazard photo vision provider request failed";
      log.error("Hazard photo vision analysis failed", { provider: activeProvider.name, model: activeProvider.model, message });
      return {
        ...base,
        provider: activeProvider.name,
        model: activeProvider.model,
        fallbackUsed,
        status: "failed",
        error: {
          code: "provider_error",
          message,
          retryable: true
        }
      };
    }
    }
  );

  const candidates = rawImages.flatMap(image => image.candidates);
  const counts: HazardPhotoVisionAnalysis["counts"] = {
    submitted,
    analyzed: rawImages.filter((image) => image.status === "analyzed").length,
    rejected: rawImages.filter((image) => image.status === "rejected").length,
    failed: rawImages.filter((image) => image.status === "failed").length,
    unconfigured: rawImages.filter((image) => image.status === "unconfigured").length,
    candidates: candidates.length,
    harnessConfirmed: 0,
    harnessInsufficient: 0
  };
  const status: HazardPhotoVisionAnalysis["status"] = counts.analyzed === submitted
    ? "analyzed"
    : counts.analyzed > 0
      ? "partial"
      : counts.unconfigured > 0
        ? "unconfigured"
        : "failed";
  const summaries = rawImages.map((image) => image.summary).filter(Boolean);
  const ocrTexts = rawImages.map((image) => image.ocrText).filter(Boolean);
  const siteSignals = [...new Set(rawImages.flatMap((image) => image.siteSignals))];
  const firstError = rawImages.find((image) => image.error)?.error;
  const providerResponses = rawImages.flatMap((image) => image.providerResponse
    ? [{ photoId: image.id, ...image.providerResponse }]
    : []);
  const attempted = rawImages.filter(image => image.status === "analyzed" || image.status === "failed");
  const providers = new Set(attempted.map(image => image.provider));
  const models = new Set(attempted.map(image => image.model));
  const analysis: HazardPhotoVisionAnalysis = {
    status,
    provider: providers.size > 1 ? "mixed" : attempted[0]?.provider || providerName,
    fallbackUsed: attempted.some(image => image.fallbackUsed),
    providerMode,
    model: models.size > 1 ? "mixed" : attempted[0]?.model || model,
    summary: summaries.join("\n"),
    observations: rawImages.flatMap((image) => image.observations),
    candidates,
    ocrText: ocrTexts.join("\n"),
    siteSignals,
    photoCount: submitted,
    images: rawImages,
    providerResponses,
    fileValidation: HAZARD_PHOTO_FILE_VALIDATION,
    counts,
    harness: harnessContract(),
    errorMessage: status === "analyzed" || status === "partial" ? undefined : firstError?.message
  };
  return harnessResolver
    ? resolveHazardPhotoEvidence(analysis, input.question, harnessResolver, options.signal)
    : analysis;
}

export async function resolveHazardPhotoEvidence(
  analysis: HazardPhotoVisionAnalysis,
  question: string,
  harnessResolver: HazardPhotoHarnessResolver,
  signal?: AbortSignal,
  onLookupFailure?: (candidateId: string) => void
): Promise<HazardPhotoVisionAnalysis> {
  const modelCandidates = analysis.candidates;
  if (!modelCandidates.length) return analysis;
  let resolvedCandidates: HazardPhotoVisionCandidate[];
  try {
    const resolutions = await harnessResolver.resolve({
      question,
      candidates: modelCandidates,
      images: analysis.images,
      signal
    });
    const resolutionByCandidate = new Map(resolutions.map((resolution) => [resolution.candidateId, resolution]));
    resolvedCandidates = modelCandidates.map((candidate) => {
      const resolution = resolutionByCandidate.get(candidate.id);
      if (!resolution || resolution.lookupFailed) onLookupFailure?.(candidate.id);
      if (!resolution) {
        return {
          ...candidate,
          harness: {
            authority: "safeclaw-db-mcp" as const,
            status: "insufficient" as const,
            evidence: [],
            confirmedControls: [],
            confirmedAt: null,
            errorMessage: "DB/MCP 하네스가 후보에 대한 확정 결과를 반환하지 않았습니다."
          },
          userDecision: createPendingHazardPhotoUserDecision("insufficient")
        };
      }
      const confirmed = resolution.status === "confirmed" &&
        resolution.evidence.length > 0 &&
        resolution.confirmedControls.length > 0 &&
        Boolean(resolution.confirmedAt);
      const harnessStatus = confirmed ? "confirmed" as const : "insufficient" as const;
      return {
        ...candidate,
        harness: {
          authority: "safeclaw-db-mcp" as const,
          status: harnessStatus,
          evidence: confirmed ? resolution.evidence : [],
          confirmedControls: confirmed ? resolution.confirmedControls : [],
          confirmedAt: confirmed ? resolution.confirmedAt : null,
          errorMessage: confirmed
            ? null
            : resolution.errorMessage || "DB/MCP 하네스가 직접 근거와 통제를 확정하지 못했습니다."
        },
        userDecision: createPendingHazardPhotoUserDecision(harnessStatus)
      };
    });
  } catch (error) {
    signal?.throwIfAborted();
    modelCandidates.forEach(candidate => onLookupFailure?.(candidate.id));
    const message = error instanceof Error ? error.message : "DB/MCP harness resolution failed";
    log.error(`Hazard photo DB/MCP harness failed: ${harnessResolver.name}`, error);
    resolvedCandidates = modelCandidates.map((candidate) => ({
      ...candidate,
      harness: {
        authority: "safeclaw-db-mcp" as const,
        status: "insufficient" as const,
        evidence: [],
        confirmedControls: [],
        confirmedAt: null,
        errorMessage: message
      },
      userDecision: createPendingHazardPhotoUserDecision("insufficient")
    }));
  }
  const candidateById = new Map(resolvedCandidates.map((candidate) => [candidate.id, candidate]));
  const images = analysis.images.map((image) => ({
    ...image,
    candidates: image.candidates.map((candidate) => candidateById.get(candidate.id) || candidate)
  }));
  const candidates = images.flatMap((image) => image.candidates);
  const counts = {
    ...analysis.counts,
    harnessConfirmed: candidates.filter(candidate => candidate.harness.status === "confirmed").length,
    harnessInsufficient: candidates.filter(candidate => candidate.harness.status === "insufficient").length
  };
  const harnessStatus: HazardPhotoVisionAnalysis["harness"]["status"] = counts.harnessInsufficient > 0
    ? "insufficient"
    : "confirmed";
  const harnessConfirmedAt = harnessStatus === "confirmed"
    ? candidates.find((candidate) => candidate.harness.confirmedAt)?.harness.confirmedAt || null
    : null;
  const harnessErrorMessage = candidates.find((candidate) => candidate.harness.errorMessage)?.harness.errorMessage || null;

  return {
    ...analysis, candidates, images, counts,
    harness: harnessContract({ status: harnessStatus, confirmedAt: harnessConfirmedAt, errorMessage: harnessErrorMessage })
  };
}

export async function analyzeImprovementPhotos(input: {
  taskLabel: string;
  hazardLabel: string;
  reflectedDocuments: string[];
  beforePhoto: File | null;
  afterPhoto: File | null;
}): Promise<ImprovementVisionAnalysis> {
  const model = configuredModel();
  const apiKey = configuredApiKey();
  if (!input.beforePhoto || !input.afterPhoto) {
    return {
      status: "unconfigured",
      provider: "openai",
      model,
      summary: "",
      detectedHazards: [],
      observedImprovement: "",
      ocrText: "",
      reflectedDocuments: input.reflectedDocuments,
      errorMessage: "Before/After 사진이 모두 있어야 vision 분석을 실행합니다."
    };
  }

  for (const photo of [input.beforePhoto, input.afterPhoto]) {
    const validationError = await validateHazardPhotoFile(photo);
    if (validationError) {
      return {
        status: "failed",
        provider: "openai",
        model,
        summary: "",
        detectedHazards: [],
        observedImprovement: "",
        ocrText: "",
        reflectedDocuments: input.reflectedDocuments,
        errorMessage: validationError.message
      };
    }
  }

  if (!apiKey) {
    return {
      status: "unconfigured",
      provider: "openai",
      model,
      summary: "",
      detectedHazards: [],
      observedImprovement: "",
      ocrText: "",
      reflectedDocuments: input.reflectedDocuments,
      errorMessage: "OPENAI_API_KEY가 없어 vision/OCR 분석을 건너뜁니다."
    };
  }

  try {
    const prompt = buildImprovementVisionPrompt(input);
    const text = await postOpenAiVision({
      apiKey,
      model,
      prompt,
      beforePhoto: input.beforePhoto,
      afterPhoto: input.afterPhoto
    });
    const parsed = parseImprovementVisionOutput(text, { model });
    if (parsed.status === "failed") log.warn("Vision output parse failed", parsed.errorMessage);
    return parsed;
  } catch (error) {
    log.error("Vision analysis failed", error);
    return {
      status: "failed",
      provider: "openai",
      model,
      summary: "",
      detectedHazards: [],
      observedImprovement: "",
      ocrText: "",
      reflectedDocuments: input.reflectedDocuments,
      errorMessage: error instanceof Error ? error.message : "Vision analysis failed"
    };
  }
}

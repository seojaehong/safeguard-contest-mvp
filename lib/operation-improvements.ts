import type {
  HarnessImprovement,
  HarnessPhotoHazardControl,
  HarnessPhotoHazardEvidence,
  HarnessPhotoHazardProvenance,
  HarnessPhotoHazardProviderResponse
} from "@/lib/db-harness";
import type { LatestOnlyRequestGate } from "@/lib/request-version-guard";
import { publicPhotoOutputDiagnostic } from "@/lib/photo-output-diagnostic";

import { parseSseChunk } from "@/lib/sse-client";

export const MAX_INPUT_HAZARD_PHOTO_FILES = 10;

export type ImprovementPhoto = {
  name: string;
};

export type PhotoAnalysisCandidateInput = {
  beforePhoto?: ImprovementPhoto | null;
  afterPhoto?: ImprovementPhoto | null;
  workSummary: string;
  topRisk?: string;
  reflectedDocuments?: readonly string[];
};

export type HazardPhotoCandidate = {
  label: string;
  detail: string;
  severity?: "high" | "medium" | "low" | "review";
  evidence?: string;
  reflectedDocuments?: readonly string[];
  sourcePhotoNames?: readonly string[];
};

export type HazardPhotoGenerationCandidate = HazardPhotoCandidate & {
  id?: string;
  evidenceCheck?: "pending" | "failed";
  source?: "vision" | "local";
  harness?: HazardPhotoWorkspaceHarness;
  userDecision?: HazardPhotoWorkspaceUserDecision;
};

export type HazardPhotoWorkspaceHarness = {
  authority: "safeclaw-db-mcp";
  status: "pending" | "confirmed" | "insufficient";
  evidence: Array<{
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
    retrievals?: Array<{
      channel: "direct" | "sif" | "supporting";
      query: string;
      mode:
        | "unconfigured"
        | "rest-ilike"
        | "ranked-rpc"
        | "hybrid-vector-rpc"
        | "hybrid-local-supabase"
        | "local-tag"
        | "local-ranked"
        | "local-hybrid";
      source: "rest" | "ranked" | "vector" | "hybrid" | "local-tag" | "local-ranked" | "local-hybrid" | null;
      vectorAttempted: boolean;
      vectorOk: boolean;
      vectorModel: string;
    }>;
  }>;
  confirmedControls: Array<{
    text: string;
    evidenceSourceIds: string[];
  }>;
  confirmedAt: string | null;
  errorMessage: string | null;
};

export type HazardPhotoWorkspaceUserDecision = {
  status: "pending" | "accepted" | "rejected";
  allowed: Array<"accepted" | "rejected">;
  requiresHarnessConfirmation: true;
  reason: string | null;
  decidedAt: string | null;
};

export type HazardPhotoWorkspaceAnalysis = {
  status: "analyzed" | "partial" | "unconfigured" | "failed";
  provider: string;
  providerMode: "live" | "mock" | "unconfigured";
  model: string;
  providerResponses: Array<{
    photoId: string;
    responseId: string;
    model: string;
    createdAt: number | null;
  }>;
  fileValidation: {
    mode: "signature_only";
    decodesPixels: false;
    signatureBytes: 12;
    description: string;
  } | null;
  summary: string;
  ocrText: string;
  siteSignals: string[];
  candidates: HazardPhotoGenerationCandidate[];
  counts: {
    excludedCandidateCount: number;
    submitted: number;
    analyzed: number;
    rejected: number;
    failed: number;
    unconfigured: number;
    candidates: number;
    harnessConfirmed: number;
    harnessInsufficient: number;
  };
  failures: Array<{
    name: string;
    status: "rejected" | "failed" | "unconfigured";
    message: string;
  }>;
};

export type HazardPhotoWorkspaceResponse = {
  ok: boolean;
  message: string;
  analysis: HazardPhotoWorkspaceAnalysis;
};

export type InputHazardPhotoAnalysisState<TCandidate extends HazardPhotoGenerationCandidate = HazardPhotoGenerationCandidate> = {
  status: "idle" | "analyzing" | HazardPhotoWorkspaceAnalysis["status"];
  limitReached?: boolean;
  provider: string;
  providerMode: HazardPhotoWorkspaceAnalysis["providerMode"];
  model: string;
  providerResponses: HazardPhotoWorkspaceAnalysis["providerResponses"];
  summary: string;
  ocrText: string;
  siteSignals: string[];
  candidates: TCandidate[];
  counts: HazardPhotoWorkspaceAnalysis["counts"];
  failures: HazardPhotoWorkspaceAnalysis["failures"];
  message: string;
};

export const EMPTY_HAZARD_PHOTO_COUNTS: HazardPhotoWorkspaceAnalysis["counts"] = {
  excludedCandidateCount: 0,
  submitted: 0,
  analyzed: 0,
  rejected: 0,
  failed: 0,
  unconfigured: 0,
  candidates: 0,
  harnessConfirmed: 0,
  harnessInsufficient: 0
};

export function createEmptyInputHazardPhotoAnalysis<TCandidate extends HazardPhotoGenerationCandidate = HazardPhotoGenerationCandidate>(): InputHazardPhotoAnalysisState<TCandidate> {
  return {
    status: "idle",
    provider: "",
    providerMode: "unconfigured",
    model: "",
    providerResponses: [],
    summary: "",
    ocrText: "",
    siteSignals: [],
    candidates: [],
    counts: { ...EMPTY_HAZARD_PHOTO_COUNTS },
    failures: [],
    message: ""
  };
}

export type InputHazardPhotoAnalysisSetter<TCandidate extends HazardPhotoGenerationCandidate = HazardPhotoGenerationCandidate> = (
  update:
    | InputHazardPhotoAnalysisState<TCandidate>
    | ((current: InputHazardPhotoAnalysisState<TCandidate>) => InputHazardPhotoAnalysisState<TCandidate>)
) => void;

export type HazardPhotoAnalysisFetchResponse = {
  ok: boolean;
  status: number;
  headers?: Headers;
  body?: ReadableStream<Uint8Array> | null;
  json: () => Promise<unknown>;
};

export type InputHazardPhotoAnalysisPhoto = {
  name: string;
  file: File;
};

// Leave 100 kB below the platform limit for the question and multipart headers.
const PHOTO_ATTACHMENT_BUDGET_BYTES = 4_400_000;
export const photoSizeMessage = "사진 용량 초과로 분석할 수 없습니다. 사진 크기를 줄이거나 나누어 첨부해 주세요.";

function fitPhotoAttachments(photos: readonly InputHazardPhotoAnalysisPhoto[]) {
  let remaining = PHOTO_ATTACHMENT_BUDGET_BYTES;
  const accepted: InputHazardPhotoAnalysisPhoto[] = [];
  const skipped: HazardPhotoWorkspaceAnalysis["failures"] = [];
  for (const photo of photos) {
    if (photo.file.size <= remaining) {
      accepted.push(photo);
      remaining -= photo.file.size;
    } else {
      skipped.push({ name: photo.name, status: "rejected", message: "사진 합계 용량을 초과해 제외했습니다." });
    }
  }
  return { accepted, skipped };
}

export function buildInputHazardPhotoForm(question: string, photos: readonly InputHazardPhotoAnalysisPhoto[]) {
  const form = new FormData();
  form.set("question", question);
  photos.forEach(photo => form.append("photos", photo.file, photo.name));
  return form;
}

export function readInputHazardPhotoForm(form: FormData) {
  const value = form.get("question");
  return {
    question: typeof value === "string" ? value.trim().slice(0, 1200) : "",
    photos: form.getAll("photos").filter((item): item is File => typeof File !== "undefined" && item instanceof File)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : [];
}

function readCount(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function parseWorkspaceHarness(value: unknown): HazardPhotoWorkspaceHarness | undefined {
  if (!isRecord(value)) return undefined;
  const status = value.status === "pending" || value.status === "confirmed" || value.status === "insufficient"
    ? value.status
    : null;
  if (value.authority !== "safeclaw-db-mcp" || !status) return undefined;
  const evidence = Array.isArray(value.evidence) ? value.evidence.flatMap((item) => {
    if (!isRecord(item)) return [];
    const sourceId = readString(item.sourceId);
    const sourceType = item.sourceType === "safeclaw-db" || item.sourceType === "mcp" ? item.sourceType : null;
    const title = readString(item.title);
    const excerpt = readString(item.excerpt);
    const retrievals = Array.isArray(item.retrievals) ? item.retrievals.flatMap((retrieval) => {
      if (!isRecord(retrieval)) return [];
      const channel: NonNullable<HazardPhotoWorkspaceHarness["evidence"][number]["retrievals"]>[number]["channel"] | null = retrieval.channel === "direct" || retrieval.channel === "sif" || retrieval.channel === "supporting"
        ? retrieval.channel
        : null;
      const mode: NonNullable<HazardPhotoWorkspaceHarness["evidence"][number]["retrievals"]>[number]["mode"] | null = retrieval.mode === "unconfigured"
        || retrieval.mode === "rest-ilike"
        || retrieval.mode === "ranked-rpc"
        || retrieval.mode === "hybrid-vector-rpc"
        || retrieval.mode === "hybrid-local-supabase"
        || retrieval.mode === "local-tag"
        || retrieval.mode === "local-ranked"
        || retrieval.mode === "local-hybrid"
        ? retrieval.mode
        : null;
      const source: NonNullable<HazardPhotoWorkspaceHarness["evidence"][number]["retrievals"]>[number]["source"] = retrieval.source === "rest"
        || retrieval.source === "ranked"
        || retrieval.source === "vector"
        || retrieval.source === "hybrid"
        || retrieval.source === "local-tag"
        || retrieval.source === "local-ranked"
        || retrieval.source === "local-hybrid"
        ? retrieval.source
        : null;
      if (!channel || !mode) return [];
      return [{
        channel,
        query: readString(retrieval.query),
        mode,
        source,
        vectorAttempted: retrieval.vectorAttempted === true,
        vectorOk: retrieval.vectorOk === true,
        vectorModel: readString(retrieval.vectorModel)
      }];
    }) : [];
    const normalizedSourceType: HazardPhotoWorkspaceHarness["evidence"][number]["sourceType"] | null = sourceType === "safeclaw-db" || sourceType === "mcp"
      ? sourceType
      : null;
    const evidenceRole: HazardPhotoWorkspaceHarness["evidence"][number]["evidenceRole"] = item.evidenceRole === "direct" || item.evidenceRole === "supporting"
      ? item.evidenceRole
      : undefined;
    const anchor = isRecord(item.anchor)
      && typeof item.anchor.page === "number"
      && Number.isInteger(item.anchor.page)
      && item.anchor.page > 0
      && readString(item.anchor.excerpt)
      ? { page: item.anchor.page, excerpt: readString(item.anchor.excerpt) }
      : undefined;
    const quality: HazardPhotoWorkspaceHarness["evidence"][number]["quality"] = item.quality === "accepted" || item.quality === "review_required"
      ? item.quality
      : undefined;
    const lifecycle: HazardPhotoWorkspaceHarness["evidence"][number]["lifecycle"] = item.lifecycle === "current" || item.lifecycle === "stale" || item.lifecycle === "retired"
      ? item.lifecycle
      : undefined;
    return sourceId && normalizedSourceType && title
      ? [{
        sourceId,
        sourceType: normalizedSourceType,
        title,
        excerpt,
        catalogSourceId: readString(item.catalogSourceId) || undefined,
        sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
        itemType: readString(item.itemType) || undefined,
        evidenceRole,
        stableDocumentKey: readString(item.stableDocumentKey) || undefined,
        anchor,
        quality,
        lifecycle,
        directEligible: typeof item.directEligible === "boolean" ? item.directEligible : undefined,
        reviewRequired: typeof item.reviewRequired === "boolean" ? item.reviewRequired : undefined,
        retrievals
      }]
      : [];
  }) : [];
  const reviewRequiredEvidenceIds = new Set(evidence
    .filter((item) => (
      item.reviewRequired === true
      || item.quality === "review_required"
      || (item.lifecycle !== undefined && item.lifecycle !== "current")
      || item.directEligible === false
    ))
    .map((item) => item.sourceId));
  const confirmedControls = Array.isArray(value.confirmedControls) ? value.confirmedControls.flatMap((item) => {
    if (!isRecord(item)) return [];
    const text = readString(item.text);
    const evidenceSourceIds = readStringList(item.evidenceSourceIds)
      .filter((sourceId) => !reviewRequiredEvidenceIds.has(sourceId));
    return text && evidenceSourceIds.length ? [{ text, evidenceSourceIds }] : [];
  }) : [];
  return {
    authority: "safeclaw-db-mcp",
    status,
    evidence,
    confirmedControls,
    confirmedAt: typeof value.confirmedAt === "string" ? value.confirmedAt : null,
    errorMessage: typeof value.errorMessage === "string" ? value.errorMessage : null
  };
}

function parseWorkspaceUserDecision(value: unknown): HazardPhotoWorkspaceUserDecision | undefined {
  if (!isRecord(value)) return undefined;
  const status = value.status === "pending" || value.status === "accepted" || value.status === "rejected"
    ? value.status
    : null;
  if (!status || value.requiresHarnessConfirmation !== true) return undefined;
  const allowed = Array.isArray(value.allowed)
    ? value.allowed.filter((item): item is "accepted" | "rejected" => item === "accepted" || item === "rejected")
    : [];
  return {
    status,
    allowed,
    requiresHarnessConfirmation: true,
    reason: typeof value.reason === "string" ? value.reason : null,
    decidedAt: typeof value.decidedAt === "string" ? value.decidedAt : null
  };
}

function parseWorkspaceCandidate(value: unknown): HazardPhotoGenerationCandidate | null {
  if (!isRecord(value)) return null;
  const label = readString(value.label);
  const detail = readString(value.detail);
  if (!label || !detail) return null;
  const severity = value.severity === "high" || value.severity === "medium" || value.severity === "low" || value.severity === "review"
    ? value.severity
    : "review";
  return {
    id: readString(value.id) || undefined,
    label,
    detail,
    severity,
    evidence: readString(value.evidence),
    reflectedDocuments: readStringList(value.reflectedDocuments),
    sourcePhotoNames: readStringList(value.sourcePhotoNames),
    source: "vision",
    harness: parseWorkspaceHarness(value.harness),
    userDecision: parseWorkspaceUserDecision(value.userDecision)
  };
}

export function canAcceptHazardPhotoCandidate(candidate: HazardPhotoGenerationCandidate | undefined): boolean {
  return candidate?.harness?.status === "confirmed"
    && !candidate.evidenceCheck
    && candidate.harness.evidence.length > 0
    && candidate.harness.confirmedControls.length > 0
    && Boolean(candidate.harness.confirmedAt)
    && candidate.userDecision?.status === "pending"
    && candidate.userDecision.allowed.includes("accepted");
}

export function parseHazardPhotoWorkspaceResponse(
  value: unknown,
  responseOk: boolean
): HazardPhotoWorkspaceResponse {
  if (!isRecord(value) || !isRecord(value.analysis)) {
    throw new Error("사진 분석 응답이 올바르지 않습니다.");
  }
  const analysis = value.analysis;
  const status = analysis.status === "analyzed"
    || analysis.status === "partial"
    || analysis.status === "unconfigured"
    || analysis.status === "failed"
    ? analysis.status
    : "failed";
  const counts = isRecord(analysis.counts) ? analysis.counts : {};
  const providerMode = analysis.providerMode === "live" || analysis.providerMode === "mock" || analysis.providerMode === "unconfigured"
    ? analysis.providerMode
    : "unconfigured";
  const providerResponses = Array.isArray(analysis.providerResponses) ? analysis.providerResponses.flatMap((item) => {
    if (!isRecord(item)) return [];
    const photoId = readString(item.photoId);
    const responseId = readString(item.responseId);
    const model = readString(item.model);
    if (!photoId || !responseId || !model) return [];
    return [{
      photoId,
      responseId,
      model,
      createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : null
    }];
  }) : [];
  const rawFileValidation = isRecord(analysis.fileValidation) ? analysis.fileValidation : null;
  const fileValidation = rawFileValidation?.mode === "signature_only"
    && rawFileValidation.decodesPixels === false
    && rawFileValidation.signatureBytes === 12
    ? {
      mode: "signature_only" as const,
      decodesPixels: false as const,
      signatureBytes: 12 as const,
      description: readString(rawFileValidation.description)
    }
    : null;
  const images = Array.isArray(analysis.images) ? analysis.images : [];
  const excludedCandidateCount = images.reduce<number>((sum, image: unknown) =>
    sum + (isRecord(image) ? readCount(image, "excludedCandidateCount") : 0), 0);
  const failures = images.flatMap((item) => {
    if (!isRecord(item) || (item.status !== "rejected" && item.status !== "failed" && item.status !== "unconfigured")) {
      return [];
    }
    const error = isRecord(item.error) ? item.error : {};
    const status: HazardPhotoWorkspaceAnalysis["failures"][number]["status"] | null = item.status === "rejected" || item.status === "failed" || item.status === "unconfigured"
      ? item.status
      : null;
    if (!status) return [];
    const diagnostic = status === "failed" ? publicPhotoOutputDiagnostic(error.diagnostic) : undefined;
    const message = readString(error.message) || "사진별 분석을 완료하지 못했습니다.";
    return [{
      name: readString(item.name) || "이름 없는 사진",
      status,
      message: diagnostic ? `${message} (${diagnostic.stage} / ${diagnostic.rule} / ${diagnostic.path})` : message
    }];
  });
  return {
    ok: responseOk && value.ok === true,
    message: readString(value.message) || "현장 사진 분석 결과를 확인했습니다.",
    analysis: {
      status,
      provider: readString(analysis.provider),
      providerMode,
      model: readString(analysis.model),
      providerResponses,
      fileValidation,
      summary: readString(analysis.summary),
      ocrText: readString(analysis.ocrText),
      siteSignals: readStringList(analysis.siteSignals),
      candidates: Array.isArray(analysis.candidates)
        ? analysis.candidates.flatMap((item) => {
          const candidate = parseWorkspaceCandidate(item);
          return candidate ? [candidate] : [];
        })
        : [],
      counts: {
        excludedCandidateCount,
        submitted: readCount(counts, "submitted"),
        analyzed: readCount(counts, "analyzed"),
        rejected: readCount(counts, "rejected"),
        failed: readCount(counts, "failed"),
        unconfigured: readCount(counts, "unconfigured"),
        candidates: readCount(counts, "candidates"),
        harnessConfirmed: readCount(counts, "harnessConfirmed"),
        harnessInsufficient: readCount(counts, "harnessInsufficient")
      },
      failures
    }
  };
}

function readApiMessage(value: unknown, fallback: string): string {
  if (!isRecord(value)) return fallback;
  const message = readString(value.message);
  return message || fallback;
}

function isAbortLikeError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error && error.name === "AbortError";
}

const evidenceFailureMessage = "근거 확인 실패 · 다시 분석할 수 있습니다.";

export function photoEvidenceLabel(candidate: HazardPhotoGenerationCandidate) {
  if (candidate.evidenceCheck === "pending") return "근거 확인 중";
  if (candidate.evidenceCheck === "failed") return "근거 확인 실패";
  return canAcceptHazardPhotoCandidate(candidate) ? "근거 확정" : "근거 부족";
}

export function markPhotoEvidenceFailed<T extends HazardPhotoGenerationCandidate>(state: InputHazardPhotoAnalysisState<T>) {
  return {
    ...state, message: evidenceFailureMessage,
    candidates: state.candidates.map(candidate => candidate.evidenceCheck === "pending"
      ? { ...candidate, evidenceCheck: "failed" as const } : candidate)
  };
}

async function readPhotoEvidenceStream(
  body: ReadableStream<Uint8Array>, signal: AbortSignal, onCandidates: (payload: unknown) => void
): Promise<{ payload: unknown; failedIds: string[] }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  let buffer = "";
  let evidenceTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      const frames = parseSseChunk<unknown>(buffer, decoder.decode(value, { stream: true }));
      buffer = frames.rest;
      for (const event of frames.events) {
        if (!isRecord(event)) continue;
        if (event.kind === "candidates") {
          onCandidates(event.payload);
          // Also close a stalled downstream connection if the server timeout frame never arrives.
          evidenceTimer ??= setTimeout(cancel, 60_000);
        }
        if (event.kind === "final") return { payload: event.payload, failedIds: readStringList(event.failedIds) };
        if (event.kind === "error") throw new Error(evidenceFailureMessage);
      }
    }
    throw new Error("사진 분석 스트림이 완료되기 전에 끝났습니다.");
  } finally {
    clearTimeout(evidenceTimer);
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function runInputHazardPhotoAnalysis<TCandidate extends HazardPhotoGenerationCandidate = HazardPhotoGenerationCandidate>(input: {
  question: string;
  photos: readonly InputHazardPhotoAnalysisPhoto[];
  requestGate: LatestOnlyRequestGate;
  clearCandidateDecisions: () => void;
  setAnalysis: InputHazardPhotoAnalysisSetter<TCandidate>;
  setMessage: (message: string) => void;
  readAccessToken: () => Promise<string | null>;
  fetchAnalysis?: (request: {
    accessToken: string;
    formData: FormData;
    signal: AbortSignal;
  }) => Promise<HazardPhotoAnalysisFetchResponse>;
  mapCandidate: (candidate: HazardPhotoGenerationCandidate) => TCandidate;
}): Promise<void> {
  const {
    question,
    photos,
    requestGate,
    clearCandidateDecisions,
    setAnalysis,
    setMessage,
    readAccessToken,
    fetchAnalysis = ({ accessToken, formData, signal }) => fetch("/api/input-photos/hazard-analysis", {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, accept: "text/event-stream" },
      body: formData,
      signal
    }),
    mapCandidate
  } = input;

  if (!photos.length) {
    setMessage("분석할 현장 사진을 먼저 첨부해 주세요.");
    return;
  }

  const request = requestGate.begin();
  clearCandidateDecisions();
  setAnalysis({
    ...createEmptyInputHazardPhotoAnalysis<TCandidate>(),
    status: "analyzing",
    message: "현장 사진을 vision API로 분석 중입니다."
  });

  const accessToken = await readAccessToken();
  if (request.signal.aborted || !requestGate.isCurrent(request.requestId)) return;

  if (!accessToken) {
    const message = "관리자 로그인 후 현장 사진 분석을 사용할 수 있습니다.";
    setAnalysis({
      ...createEmptyInputHazardPhotoAnalysis<TCandidate>(),
      status: "failed",
      counts: { ...EMPTY_HAZARD_PHOTO_COUNTS, submitted: photos.length },
      message
    });
    setMessage(message);
    return;
  }

  const { accepted, skipped } = fitPhotoAttachments(photos);
  const partialNotice = skipped.length ? `사진 용량 초과로 일부만 분석합니다. 제외 ${skipped.length}장.` : "";

  function withAttachmentFailures(analysis: HazardPhotoWorkspaceAnalysis): HazardPhotoWorkspaceAnalysis {
    if (!skipped.length) return analysis;
    return {
      ...analysis,
      status: analysis.status === "analyzed" ? "partial" : analysis.status,
      counts: { ...analysis.counts, submitted: photos.length, rejected: analysis.counts.rejected + skipped.length },
      failures: [...analysis.failures, ...skipped]
    };
  }

  let showingCandidates = false;
  try {
    const response = accepted.length ? await fetchAnalysis({
      accessToken,
      formData: buildInputHazardPhotoForm(question, accepted),
      signal: request.signal
    }) : null;
    if (!requestGate.isCurrent(request.requestId)) return;
    if (!response || response.status === 413) {
      setAnalysis({
        ...createEmptyInputHazardPhotoAnalysis<TCandidate>(), status: "failed", message: photoSizeMessage,
        counts: { ...EMPTY_HAZARD_PHOTO_COUNTS, submitted: photos.length, rejected: photos.length },
        failures: skipped
      });
      setMessage(photoSizeMessage);
      return;
    }
    let parsed: unknown;
    let failedIds: string[] = [];
    if (response.ok && response.body && response.headers?.get("content-type")?.includes("text/event-stream")) {
      const final = await readPhotoEvidenceStream(response.body, request.signal, payload => {
        if (!requestGate.isCurrent(request.requestId)) return;
        const { analysis } = parseHazardPhotoWorkspaceResponse(payload, true);
        showingCandidates = true;
        const message = [partialNotice, "사진 후보의 DB/MCP 근거를 확인 중입니다."].filter(Boolean).join(" ");
        setAnalysis({ ...withAttachmentFailures(analysis), message, candidates: analysis.candidates.map(candidate =>
          mapCandidate({ ...candidate, evidenceCheck: "pending" })) });
        setMessage(message);
      });
      parsed = final.payload;
      failedIds = final.failedIds;
    } else {
      parsed = await response.json().catch((): unknown => ({}));
    }
    if (request.signal.aborted || !requestGate.isCurrent(request.requestId)) return;

    if (!isRecord(parsed)) {
      throw new Error(`사진 분석 응답이 올바르지 않습니다: HTTP ${response.status}`);
    }
    if (!response.ok) {
      const code = parsed.code ?? parsed.error;
      if (response.status === 429 && (code === "PHOTO_DAILY_LIMIT" || code === "PHOTO_MONTHLY_BUDGET")
        && typeof parsed.message === "string" && parsed.message.trim()) {
        setAnalysis({ ...createEmptyInputHazardPhotoAnalysis<TCandidate>(), status: "failed", limitReached: true, message: parsed.message });
        setMessage(parsed.message);
        return;
      }
      if (response.status === 429 || (response.status === 503 && code === "PHOTO_ANALYSIS_CONCURRENCY_LIMIT")) {
        const message = "지금 이용자가 많아요. 잠시 뒤 다시 시도해 주세요.";
        setAnalysis({ ...createEmptyInputHazardPhotoAnalysis<TCandidate>(), status: "failed", limitReached: true, message });
        setMessage(message);
        return;
      }
      throw new Error(readApiMessage(parsed, `사진 분석 요청 실패: HTTP ${response.status}`));
    }

    const workspaceResponse = parseHazardPhotoWorkspaceResponse(parsed, response.ok);
    const analysis = withAttachmentFailures(workspaceResponse.analysis);
    const message = [partialNotice, failedIds.length ? evidenceFailureMessage : workspaceResponse.message].filter(Boolean).join(" ");
    const candidates = analysis.candidates.map(candidate => mapCandidate(candidate.id && failedIds.includes(candidate.id)
      ? { ...candidate, evidenceCheck: "failed" } : candidate));
    setAnalysis({
      ...analysis,
      candidates,
      message
    });
    setMessage(
      failedIds.length || skipped.length || analysis.status === "partial"
        ? message
        : candidates.length
          ? "현장 사진에서 위험요인 후보를 도출했습니다. 필요한 후보를 입력에 반영하세요."
          : workspaceResponse.message || "사진 분석 결과 후보가 부족합니다. 현장 확인 후 직접 입력해 주세요."
    );
  } catch (error) {
    if (request.signal.aborted || !requestGate.isCurrent(request.requestId) || (!showingCandidates && isAbortLikeError(error))) {
      return;
    }
    console.error("input hazard photo analysis failed", error);
    if (showingCandidates) {
      setAnalysis(markPhotoEvidenceFailed);
      setMessage(evidenceFailureMessage);
      return;
    }
    setAnalysis({
      ...createEmptyInputHazardPhotoAnalysis<TCandidate>(),
      status: "failed",
      message: error instanceof Error ? error.message : "현장 사진 분석에 실패했습니다."
    });
    setMessage("현장 사진 분석에 실패했습니다. 사진 후보 없이도 문서 생성은 계속할 수 있습니다.");
  } finally {
    requestGate.finish(request.requestId);
  }
}

export function buildPhotoAnalysisCandidate(input: PhotoAnalysisCandidateInput): string {
  if (!input.beforePhoto || !input.afterPhoto) return "";

  const workSummary = input.workSummary.trim() || "오늘 작업";
  const topRisk = input.topRisk?.trim() || "핵심 위험";
  const reflectedDocuments = input.reflectedDocuments?.length
    ? input.reflectedDocuments.join(", ")
    : "위험성평가와 TBM";

  return `Before/After 사진 비교 후보: ${workSummary}에서 ${topRisk} 관련 개선 조치가 확인되어 ${reflectedDocuments} 재확인 항목으로 반영합니다.`;
}

export function getHazardPhotoCandidatePresentation(analysis: Pick<HazardPhotoWorkspaceAnalysis, "counts" | "candidates">) {
  const excluded = analysis.counts.excludedCandidateCount;
  const useLocalCandidates = !analysis.candidates.length && !excluded;
  const heading = analysis.candidates.length ? "사진 위험요인 후보"
    : excluded ? "사진에서 확정할 후보 없음" : "입력 내용 기반 대체 후보";
  return { useLocalCandidates, heading, exclusionNotice: excluded ? `${excluded}개 후보는 근거 표현 문제로 제외` : "" };
}

export function buildHazardPhotoCandidates(question: string, photoName?: string | null): HazardPhotoCandidate[] {
  if (!photoName) return [];

  const source = `${question} ${photoName}`.toLowerCase();
  const candidates = [
    {
      label: "추락·낙하 위험",
      match: /(외벽|비계|고소|사다리|발판|추락|낙하|roof|scaffold|ladder)/.test(source),
      detail: "고소 작업, 비계, 개구부, 낙하물 가능성을 확인합니다."
    },
    {
      label: "차량·장비 동선",
      match: /(지게차|차량|장비|동선|forklift|truck|vehicle)/.test(source),
      detail: "작업자 보행로, 유도자, 장비 접근 구역을 확인합니다."
    },
    {
      label: "정리정돈·미끄럼",
      match: /(우천|젖|미끄|정리|호스|케이블|rain|wet|cable)/.test(source),
      detail: "바닥 상태, 케이블, 자재 적치, 미끄럼 위험을 확인합니다."
    }
  ].filter((item) => item.match).map(({ label, detail }) => ({ label, detail }));

  return candidates.length
    ? candidates
    : [
        {
          label: "현장 사진 검토 필요",
          detail: "작업면, 보호구, 출입통제, 장비 배치 여부를 후보로 검토합니다."
        }
      ];
}

function normalizeCandidatePart(value: string | undefined): string {
  return (value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function buildHazardPhotoCandidateKey(candidate: HazardPhotoGenerationCandidate): string {
  return [
    normalizeCandidatePart(candidate.source || "local"),
    normalizeCandidatePart(candidate.label),
    normalizeCandidatePart(candidate.detail),
    (candidate.sourcePhotoNames || []).map(normalizeCandidatePart).join("|")
  ].join("::");
}

function acceptedHazardPhotoCandidates(input: {
  candidates: readonly HazardPhotoGenerationCandidate[];
  acceptedCandidateKeys: readonly string[];
}) {
  const acceptedKeySet = new Set(input.acceptedCandidateKeys);
  return input.candidates
    .filter((candidate) => (
      acceptedKeySet.has(buildHazardPhotoCandidateKey(candidate))
      && canAcceptHazardPhotoCandidate(candidate)
    ))
    .slice(0, 8);
}

type AcceptedHazardPhotoAnalysisMetadata = {
  provider?: string;
  providerMode?: "live" | "mock" | "unconfigured";
  model?: string;
  providerResponses?: readonly HarnessPhotoHazardProviderResponse[];
};

function normalizeProviderResponses(
  responses: readonly HarnessPhotoHazardProviderResponse[] | undefined
): HarnessPhotoHazardProviderResponse[] | undefined {
  if (!responses?.length) return undefined;
  return responses
    .map((response) => ({
      photoId: response.photoId.trim(),
      responseId: response.responseId.trim(),
      model: response.model.trim(),
      createdAt: typeof response.createdAt === "number" && Number.isFinite(response.createdAt)
        ? response.createdAt
        : null
    }))
    .filter((response) => response.photoId && response.responseId && response.model)
    .slice(0, 10);
}

function buildAcceptedHazardPhotoProvenance(
  candidate: HazardPhotoGenerationCandidate,
  candidateKey: string,
  analysis: AcceptedHazardPhotoAnalysisMetadata
): HarnessPhotoHazardProvenance {
  const providerResponses = normalizeProviderResponses(analysis.providerResponses);
  const evidence = candidate.harness?.evidence.map((item): HarnessPhotoHazardEvidence => ({
    sourceId: item.sourceId,
    sourceType: item.sourceType,
    title: item.title,
    excerpt: item.excerpt,
    catalogSourceId: item.catalogSourceId,
    sourceUrl: item.sourceUrl,
    itemType: item.itemType,
    evidenceRole: item.evidenceRole,
    stableDocumentKey: item.stableDocumentKey,
    anchor: item.anchor,
    quality: item.quality,
    lifecycle: item.lifecycle,
    directEligible: item.directEligible,
    reviewRequired: item.reviewRequired,
    retrievals: item.retrievals?.map((retrieval) => ({
      channel: retrieval.channel,
      query: retrieval.query,
      mode: retrieval.mode,
      source: retrieval.source,
      vectorAttempted: retrieval.vectorAttempted,
      vectorOk: retrieval.vectorOk,
      vectorModel: retrieval.vectorModel
    }))
  }));
  const confirmedControls = candidate.harness?.confirmedControls.map((control): HarnessPhotoHazardControl => ({
    text: control.text,
    evidenceSourceIds: [...control.evidenceSourceIds]
  }));
  return {
    candidateKey,
    candidateId: candidate.id,
    source: candidate.source || "local",
    provider: analysis.provider?.trim() || undefined,
    providerMode: analysis.providerMode,
    model: analysis.model?.trim() || undefined,
    providerResponses,
    evidence: evidence?.length ? evidence : undefined,
    confirmedControls: confirmedControls?.length ? confirmedControls : undefined,
    confirmedAt: candidate.harness?.confirmedAt ?? null
  };
}

export function buildAcceptedHazardPhotoAppendix(input: {
  candidates: readonly HazardPhotoGenerationCandidate[];
  acceptedCandidateKeys: readonly string[];
  summary?: string;
  ocrText?: string;
  siteSignals?: readonly string[];
  photoCount?: number;
  provider?: string;
  providerMode?: "live" | "mock" | "unconfigured";
  model?: string;
  providerResponses?: readonly HarnessPhotoHazardProviderResponse[];
}): string {
  const accepted = acceptedHazardPhotoCandidates(input);
  if (!accepted.length) return "";

  const lines = [
    "[사용자 추가 사진 위험요인 후보]",
    ...accepted.flatMap((candidate) => {
      const candidateKey = buildHazardPhotoCandidateKey(candidate);
      const provenance = buildAcceptedHazardPhotoProvenance(candidate, candidateKey, input);
      const severity = candidate.severity || "review";
      const documents = candidate.reflectedDocuments?.length
        ? ` / 반영: ${candidate.reflectedDocuments.join(", ")}`
        : "";
      const evidence = candidate.evidence ? ` / 근거: ${candidate.evidence}` : "";
      const responseSummary = provenance.providerResponses?.length
        ? provenance.providerResponses
          .map((response) => `${response.photoId}=${response.responseId}@${response.model}`)
          .join(", ")
        : "";
      const evidenceSummary = provenance.evidence?.length
        ? provenance.evidence
          .map((item) => `${item.title}#${item.sourceId}`)
          .join(", ")
        : "";
      const confirmedControls = provenance.confirmedControls?.length
        ? provenance.confirmedControls.map((control) => control.text).join(", ")
        : "";
      return [
        `- ${candidate.label}(${severity}): ${candidate.detail}${documents}${evidence}`,
        `  후보 키: ${candidateKey}`,
        provenance.provider && provenance.providerMode && provenance.model
          ? `  모델: ${provenance.provider}/${provenance.providerMode}/${provenance.model}`
          : "",
        responseSummary ? `  응답 메타: ${responseSummary}` : "",
        evidenceSummary ? `  근거 출처: ${evidenceSummary}` : "",
        confirmedControls ? `  확정 통제: ${confirmedControls}` : ""
      ].filter(Boolean);
    })
  ];
  if (input.photoCount && input.photoCount > 0) lines.push(`사진 수: ${input.photoCount}장`);
  if (input.siteSignals?.length) lines.push(`사진 신호: ${input.siteSignals.join(" · ")}`);
  if (input.summary?.trim()) lines.push(`사진 요약: ${input.summary.trim()}`);
  if (input.ocrText?.trim()) lines.push(`사진 OCR: ${input.ocrText.trim()}`);
  return lines.join("\n");
}

export function buildAcceptedHazardPhotoHarnessImprovements(input: {
  taskLabel: string;
  candidates: readonly HazardPhotoGenerationCandidate[];
  acceptedCandidateKeys: readonly string[];
  summary?: string;
  ocrText?: string;
  siteSignals?: readonly string[];
  photoCount?: number;
  provider?: string;
  providerMode?: "live" | "mock" | "unconfigured";
  model?: string;
  providerResponses?: readonly HarnessPhotoHazardProviderResponse[];
}): HarnessImprovement[] {
  const taskLabel = input.taskLabel.trim() || "현장 사진 첨부 작업";
  return acceptedHazardPhotoCandidates(input).map((candidate, index) => {
    const key = buildHazardPhotoCandidateKey(candidate);
    const provenance = buildAcceptedHazardPhotoProvenance(candidate, key, input);
    const reflectedDocuments = candidate.reflectedDocuments?.length
      ? [...candidate.reflectedDocuments]
      : ["위험성평가표", "TBM 브리핑", "TBM 기록"];
    const sourcePhotoNames = candidate.sourcePhotoNames?.filter((name) => name.trim()).join(", ");
    const sourcePhotoNameList = candidate.sourcePhotoNames?.map((name) => name.trim()).filter(Boolean).slice(0, MAX_INPUT_HAZARD_PHOTO_FILES) || [];
    const photoCount = input.photoCount && input.photoCount > 0
      ? input.photoCount
      : sourcePhotoNameList.length || undefined;
    const siteSignals = input.siteSignals?.map((signal) => signal.trim()).filter(Boolean).slice(0, 12) || [];
    const sourceLabel = candidate.source === "vision" ? "vision/OCR 사진 분석" : "사진 첨부 후보";
    const detail = candidate.detail.trim();
    const evidence = candidate.evidence?.trim();
    const visionSummary = [
      input.summary?.trim(),
      evidence ? `근거: ${evidence}` : "",
      sourcePhotoNames ? `사진: ${sourcePhotoNames}` : "",
      photoCount ? `사진수: ${photoCount}장` : "",
      siteSignals.length ? `신호: ${siteSignals.join(" · ")}` : ""
    ].filter(Boolean).join(" / ");

    return {
      id: `input-photo-hazard-${index + 1}-${key.slice(0, 24)}`,
      taskLabel,
      hazardLabel: candidate.label.trim() || "사진 위험요인 후보",
      improvementText: `사진 위험요인 확인 및 조치 후보: ${detail}`,
      reflectedDocuments,
      sourceType: "photo_analysis",
      memoryAdmission: "user_accepted_input",
      visionStatus: candidate.source === "vision" ? "analyzed" : "unconfigured",
      analysisMode: candidate.source === "vision" ? "vision_ocr" : "manual_text",
      photoPairAttached: false,
      visionUserLabel: sourceLabel,
      visionProvider: provenance.provider,
      visionModel: provenance.model,
      visionSummary: visionSummary || undefined,
      detectedHazards: [candidate.label, candidate.severity ? `severity:${candidate.severity}` : ""].filter(Boolean),
      observedImprovement: detail,
      ocrText: input.ocrText?.trim() || undefined,
      sourcePhotoNames: sourcePhotoNameList,
      photoCount,
      siteSignals,
      visionEvidence: evidence || undefined,
      photoHazardProvenance: provenance
    };
  });
}

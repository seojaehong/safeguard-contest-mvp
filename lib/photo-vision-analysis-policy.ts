import { APIConnectionError, APIError } from "@anthropic-ai/sdk/core/error";
import { createLogger } from "@/lib/logger";
import {
  isSafetyReferenceCompatibleWithQuery,
  scoreSafetyReferenceQueryMatch,
  type SafetyReferenceItem
} from "@/lib/safety-reference-catalog";

const log = createLogger("photo-vision");

export function canFallbackFromClaudePhotoError(error: unknown): boolean {
  return error instanceof APIConnectionError || (
    error instanceof APIError && error.status !== undefined &&
    (error.status === 408 || error.status === 429 || (error.status >= 500 && error.status < 600))
  );
}

export type PhotoOutputDiagnostic = {
  stage: "provider" | "json" | "schema" | "policy" | "parser";
  rule: "refusal" | "empty_text" | "invalid_json" | "expected_object" | "unexpected_key"
    | "expected_array" | "empty_array" | "too_many_items" | "invalid_kind" | "expected_string"
    | "empty_string" | "string_too_long" | "legal_or_evidence_claim" | "control_claim" | "unexpected_error";
  path: string;
};

export class PhotoOutputError extends Error {
  readonly diagnostic: PhotoOutputDiagnostic;

  constructor(stage: PhotoOutputDiagnostic["stage"], rule: PhotoOutputDiagnostic["rule"], path: string, message: string) {
    super(message);
    this.diagnostic = { stage, rule, path };
  }
}

export class AllPhotoCandidatesExcluded extends Error {
  constructor(readonly exclusions: PhotoOutputError[]) {
    super(exclusions[0].message);
  }
}

export const HAZARD_PHOTO_SIGNATURE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp"
] as const;

export type HazardPhotoSignatureMimeType = typeof HAZARD_PHOTO_SIGNATURE_MIME_TYPES[number];

export type HazardPhotoModelObservation = {
  kind: "visual" | "ocr";
  text: string;
};

export type HazardPhotoModelCandidate = {
  label: string;
  observation: string;
  inference: string;
};

export type HazardPhotoCandidateReferenceInput = Pick<
  HazardPhotoModelCandidate,
  "label" | "observation" | "inference"
>;

export type HazardPhotoModelPayload = {
  summary: string;
  observations: HazardPhotoModelObservation[];
  candidates: HazardPhotoModelCandidate[];
  ocrText: string;
  siteSignals: string[];
  // 통제·법적 근거 표현에 걸려 뺀 후보. 사진 전체를 버리지 않고 그 후보만 뺀 사유를 남긴다.
  excludedCandidates: string[];
};

// 모델 응답 형식(OpenAI Responses `text.format` json_schema strict). 운영 코드에서 쓰는 곳은 OpenAI 위험요인 요청 하나다.
// 같은 스키마를 Claude 구조화 출력(output_config.format)에 넣어 비교 측정했다(eval_photo_v2, 261204).
// strict 규칙: 모든 객체에 additionalProperties:false, 모든 속성을 required 로 둔다.
// 문자열 길이(maxLength)는 OpenAI strict 가 지원하지 않고, 배열 개수(maxItems)는 Claude 쪽 지원 범위를 이 변경에서
// 확인하지 않아 넣지 않았다. 길이·개수 상한(HAZARD_PHOTO_MODEL_LIMITS)은 파서가 검사한다.
export const HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    summary: { type: "string" },
    observations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["visual", "ocr"] },
          text: { type: "string" }
        },
        required: ["kind", "text"],
        additionalProperties: false
      }
    },
    candidates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          observation: { type: "string" },
          inference: { type: "string" }
        },
        required: ["label", "observation", "inference"],
        additionalProperties: false
      }
    },
    ocrText: { type: "string" },
    siteSignals: { type: "array", items: { type: "string" } }
  },
  required: ["summary", "observations", "candidates", "ocrText", "siteSignals"],
  additionalProperties: false
};

export type HazardPhotoHarnessStatus = "pending" | "confirmed" | "insufficient";
export type HazardPhotoUserDecisionStatus = "pending" | "accepted" | "rejected";
export type HazardPhotoFinalDecision = Exclude<HazardPhotoUserDecisionStatus, "pending">;

export type HazardPhotoUserDecision = {
  status: HazardPhotoUserDecisionStatus;
  allowed: HazardPhotoFinalDecision[];
  requiresHarnessConfirmation: true;
  reason: string | null;
  decidedAt: string | null;
};

export type HazardPhotoDecisionTransitionResult =
  | { ok: true; code: null; decision: HazardPhotoUserDecision }
  | {
    ok: false;
    code: "harness_confirmation_required" | "decision_already_final";
    decision: HazardPhotoUserDecision;
  };

export const HAZARD_PHOTO_MODEL_LIMITS = {
  summary: 500,
  observation: 500,
  candidateLabel: 160,
  inference: 500,
  ocrText: 2_000,
  siteSignal: 120,
  observations: 20,
  siteSignals: 12,
  candidates: 4
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertWithinLimit(value: string, path: string, maximum: number): string {
  if (value.length > maximum) {
    throw new PhotoOutputError("schema", "string_too_long", path, `${path} exceeds maximum length ${maximum}`);
  }
  return value;
}

function readRequiredString(value: unknown, path: string, maximum: number): string {
  if (typeof value !== "string" || !value.trim()) {
    const rule = typeof value === "string" ? "empty_string" : "expected_string";
    throw new PhotoOutputError("schema", rule, path, `${path} must be a non-empty string`);
  }
  return assertWithinLimit(value.trim(), path, maximum);
}

function readOptionalString(value: unknown, path: string, maximum: number): string {
  if (value === undefined) return "";
  if (typeof value !== "string") throw new PhotoOutputError("schema", "expected_string", path, `${path} must be a string`);
  return assertWithinLimit(value.trim(), path, maximum);
}

// 현장 명사 목록. 배열이 정형이지만, 응답 형식 강제가 없던 시절 gpt-4.1-mini 는 50장 모두
// 「분전반, 시약장, 실험실」처럼 쉼표로 이은 문자열 하나를 보냈다(261204 측정). 그 모양은 항목으로 나눠 받는다.
function readSiteSignalList(
  value: unknown,
  path: string,
  maximumItems: number,
  maximumLength: number
): string[] {
  if (value === undefined) return [];
  if (typeof value === "string") assertCandidateOnlyNarrative(value, path);
  const items = typeof value === "string"
    ? value.split(/[,，、;\n]/u).map((item) => item.trim()).filter(Boolean)
    : value;
  if (!Array.isArray(items)) throw new PhotoOutputError("schema", "expected_array", path, `${path} must be an array`);
  const retained = items.slice(0, maximumItems).map((item, index) =>
    readRequiredString(item, `${path}[${index}]`, maximumLength));
  retained.forEach((item, index) => assertCandidateOnlyNarrative(item, `${path}[${index}]`));
  if (items.length > maximumItems) {
    log.warn("Truncated siteSignals", { received: items.length, retained: retained.length });
  }
  return retained;
}

function assertAllowedKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  const allowedKeys = new Set(allowed);
  const unexpected = Object.keys(value).find((key) => !allowedKeys.has(key));
  // The key itself may be OCR text. Only the parent and wildcard are safe to log.
  if (unexpected) {
    throw new PhotoOutputError("schema", "unexpected_key", `${path}.*`,
      `${path}.${unexpected} is not allowed in candidate-only model output`);
  }
}

// Whitespace may split a policy term, including at an array boundary.
function policyTerms(words: string): string {
  return "(?:" + words.split("|").map(word => [...word].join(" ?")).join("|") + ")";
}

const LEGAL_OR_EVIDENCE_CLAIM = new RegExp(
  `${policyTerms("산업안전보건법|산안법|법령|법률|법적|법규|근거")}|제 *\\d+ *조|\\b${policyTerms("KOSHA|SIF|evidence|legal|statute|regulation|compliance")}\\b`, "iu");
const CONTROL_CLAIM = new RegExp(
  `${policyTerms("설치|착용|제거|통제|확보|배치|교체|보강|중지|금지|사용|점검|교육|조치")}.{0,12}${policyTerms("필요|해야|하여야|권고|요구|의무|즉시")}|\\b${policyTerms("must|should|required|recommended|install|remove|control|mitigation")}\\b`, "iu");

function candidateOnlyNarrativeViolation(value: string): "legal_or_evidence_claim" | "control_claim" | null {
  const normalized = value.replace(/\p{Cf}/gu, "").normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (LEGAL_OR_EVIDENCE_CLAIM.test(normalized)) return "legal_or_evidence_claim";
  if (CONTROL_CLAIM.test(normalized)) return "control_claim";
  return null;
}

function narrativeError(value: string, path: string): PhotoOutputError | null {
  const rule = candidateOnlyNarrativeViolation(value);
  if (!rule) return null;
  const claim = rule === "control_claim" ? "a control claim" : "an evidence or legal-authority claim";
  return new PhotoOutputError("policy", rule, path, `${path} contains ${claim} outside candidate-only scope`);
}

const MASKED_OCR = "[OCR 문구 가림]";

function maskOcrClaim(text: string): string {
  return candidateOnlyNarrativeViolation(text) ? MASKED_OCR : text;
}

function assertCandidateOnlyNarrative(value: string, path: string): void {
  const error = narrativeError(value, path);
  if (error) throw error;
}

// Single items are already validated. Start at each adjacent pair and extend
// left to catch claims that require three or more items.
function keepUnflaggedItems<T>(items: T[], textOf: (item: T) => string): T[] {
  let kept = items;
  while (kept.length > 1) {
    const texts = kept.map(textOf);
    if (!candidateOnlyNarrativeViolation(texts.join(" "))) break;
    const dropped = new Set<number>();
    let earliestStart = 0;
    for (let end = 1; end < texts.length; end++) {
      let window = texts[end];
      for (let start = end - 1; start >= earliestStart; start--) {
        window = texts[start] + " " + window;
        if (candidateOnlyNarrativeViolation(window)) {
          for (let i = start; i <= end; i++) dropped.add(i);
          // Larger windows containing this match would flag innocent neighbors.
          earliestStart = start + 1;
          break;
        }
      }
    }
    // Removing a window makes its former neighbors adjacent.
    kept = kept.filter((_, index) => !dropped.has(index));
  }
  return kept;
}

export function createPendingHazardPhotoUserDecision(
  harnessStatus: HazardPhotoHarnessStatus
): HazardPhotoUserDecision {
  return {
    status: "pending",
    allowed: harnessStatus === "confirmed" ? ["accepted", "rejected"] : ["rejected"],
    requiresHarnessConfirmation: true,
    reason: null,
    decidedAt: null
  };
}

export function transitionHazardPhotoUserDecision(input: {
  harnessStatus: HazardPhotoHarnessStatus;
  decision: HazardPhotoUserDecision;
  nextStatus: HazardPhotoFinalDecision;
  reason: string | null;
  decidedAt: string;
}): HazardPhotoDecisionTransitionResult {
  if (input.decision.status !== "pending") {
    return { ok: false, code: "decision_already_final", decision: input.decision };
  }
  if (input.nextStatus === "accepted" && input.harnessStatus !== "confirmed") {
    return { ok: false, code: "harness_confirmation_required", decision: input.decision };
  }
  return {
    ok: true,
    code: null,
    decision: {
      status: input.nextStatus,
      allowed: [],
      requiresHarnessConfirmation: true,
      reason: input.reason?.trim() || null,
      decidedAt: input.decidedAt
    }
  };
}

function candidateRelevanceQuery(candidate: HazardPhotoCandidateReferenceInput): string {
  return [candidate.label, candidate.observation, candidate.inference]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 2_800);
}

const HAZARD_RELEVANCE_TERMS = [
  "밀폐공간",
  "배수펌프",
  "산소결핍",
  "유해가스",
  "지게차",
  "보행자",
  "비계",
  "작업발판",
  "개구부",
  "난간",
  "외벽",
  "도장",
  "도료",
  "유기용제",
  "강풍",
  "추락",
  "동선",
  "충돌",
  "협착",
  "끼임",
  "감전",
  "누수",
  "화재",
  "폭발",
  "굴착",
  "붕괴",
  "보호구",
  "안전대",
  "사다리",
  "크레인",
  "차량"
] as const;

const RELEVANCE_STOPWORDS = new Set([
  "관련",
  "검토",
  "검토가",
  "검토할",
  "검토합니다",
  "가능성",
  "가까이",
  "각각",
  "구역",
  "내용",
  "대상",
  "보입니다",
  "사진",
  "상태",
  "안전",
  "일반",
  "위험",
  "위험요인",
  "작업",
  "작업자",
  "점검",
  "주의",
  "현장",
  "현장에서",
  "확인",
  "확인해야",
  "필요",
  "후보",
  "candidate",
  "check",
  "hazard",
  "needed",
  "photo",
  "review",
  "safety",
  "site",
  "status"
]);

const GENERIC_RELEVANCE_PREFIXES = [
  "검토",
  "관련",
  "보이",
  "상태",
  "안전",
  "일반",
  "주의",
  "확인",
  "필요",
  "candidate",
  "check",
  "hazard",
  "need",
  "photo",
  "review",
  "safety",
  "site",
  "status"
] as const;

function normalizeRelevanceText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function isGenericRelevanceTerm(term: string): boolean {
  return RELEVANCE_STOPWORDS.has(term)
    || GENERIC_RELEVANCE_PREFIXES.some((prefix) => term.startsWith(prefix));
}

function candidateSpecificTerms(candidate: HazardPhotoCandidateReferenceInput): string[] {
  const normalized = normalizeRelevanceText(candidateRelevanceQuery(candidate));
  const hazardTerms = HAZARD_RELEVANCE_TERMS.filter((term) => normalized.includes(term));
  const ordinaryTerms = normalized.split(" ")
    .filter((term) => term.length >= 2 && !isGenericRelevanceTerm(term));
  return [...new Set([...hazardTerms, ...ordinaryTerms])];
}

function referenceDomainText(reference: SafetyReferenceItem): string {
  return normalizeRelevanceText([
    reference.title,
    reference.category || "",
    reference.subcategory || "",
    ...reference.keywords,
    ...reference.risk_tags
  ].join(" "));
}

export function buildHazardCandidateReferenceQuery(input: {
  question: string;
  candidate: HazardPhotoCandidateReferenceInput;
}): string {
  return [
    candidateRelevanceQuery(input.candidate),
    input.question.trim() ? `현장 맥락: ${input.question.trim()}` : ""
  ].filter(Boolean).join(" ").slice(0, 4_000);
}

export function filterPositivelyRelevantHazardReferences(
  candidate: HazardPhotoCandidateReferenceInput,
  references: SafetyReferenceItem[]
): SafetyReferenceItem[] {
  const query = candidateRelevanceQuery(candidate);
  const specificTerms = candidateSpecificTerms(candidate);
  if (!specificTerms.length) return [];
  return references.filter((reference) =>
    isSafetyReferenceCompatibleWithQuery(query, reference) &&
    scoreSafetyReferenceQueryMatch(query, reference) >= 2 &&
    specificTerms.some((term) => referenceDomainText(reference).includes(term))
  );
}

export function parseHazardPhotoModelPayload(value: unknown): HazardPhotoModelPayload {
  if (!isRecord(value)) throw new PhotoOutputError("schema", "expected_object", "output", "Hazard photo output must be an object");
  assertAllowedKeys(value, ["summary", "observations", "candidates", "ocrText", "siteSignals"], "output");
  if (!Array.isArray(value.observations) || value.observations.length === 0) {
    const rule = Array.isArray(value.observations) ? "empty_array" : "expected_array";
    throw new PhotoOutputError("schema", rule, "observations", "observations must contain at least one valid observation");
  }
  if (value.observations.length > HAZARD_PHOTO_MODEL_LIMITS.observations) {
    throw new PhotoOutputError("schema", "too_many_items", "observations",
      `observations exceeds maximum item count ${HAZARD_PHOTO_MODEL_LIMITS.observations}`);
  }
  const inputObservations = value.observations.map((item, index): HazardPhotoModelObservation => {
    if (!isRecord(item)) {
      throw new PhotoOutputError("schema", "expected_object", `observations[${index}]`, `observations[${index}] must be an object`);
    }
    assertAllowedKeys(item, ["kind", "text"], `observations[${index}]`);
    if (item.kind !== "visual" && item.kind !== "ocr") {
      throw new PhotoOutputError("schema", "invalid_kind", `observations[${index}].kind`, `observations[${index}].kind must be visual or ocr`);
    }
    const text = readRequiredString(
      item.text,
      `observations[${index}].text`,
      HAZARD_PHOTO_MODEL_LIMITS.observation
    );
    if (item.kind === "visual") {
      assertCandidateOnlyNarrative(text, `observations[${index}].text`);
    }
    return { kind: item.kind, text: item.kind === "ocr" ? maskOcrClaim(text) : text };
  });
  const visuals = inputObservations.filter(item => item.kind === "visual");
  const keptVisuals = new Set(keepUnflaggedItems(visuals, item => item.text));
  const observations = inputObservations.filter(item => item.kind === "ocr" || keptVisuals.has(item));
  const observationText = observations.map(item => item.text).join(" ");
  if (candidateOnlyNarrativeViolation(observationText)) {
    for (const item of observations) {
      if (item.kind === "ocr") item.text = MASKED_OCR;
    }
  }

  if (!Array.isArray(value.candidates) || value.candidates.length === 0) {
    const rule = Array.isArray(value.candidates) ? "empty_array" : "expected_array";
    throw new PhotoOutputError("schema", rule, "candidates", "candidates must contain at least one valid candidate");
  }
  if (value.candidates.length > HAZARD_PHOTO_MODEL_LIMITS.candidates) {
    throw new PhotoOutputError("schema", "too_many_items", "candidates",
      `candidates must contain at most ${HAZARD_PHOTO_MODEL_LIMITS.candidates} items`);
  }
  const candidates: HazardPhotoModelCandidate[] = [];
  const exclusions: PhotoOutputError[] = [];
  value.candidates.forEach((item, index) => {
    if (!isRecord(item)) {
      throw new PhotoOutputError("schema", "expected_object", `candidates[${index}]`, `candidates[${index}] must be an object`);
    }
    assertAllowedKeys(item, ["label", "observation", "inference"], `candidates[${index}]`);
    const candidate = {
      label: readRequiredString(
        item.label,
        `candidates[${index}].label`,
        HAZARD_PHOTO_MODEL_LIMITS.candidateLabel
      ),
      observation: readRequiredString(
        item.observation,
        `candidates[${index}].observation`,
        HAZARD_PHOTO_MODEL_LIMITS.observation
      ),
      inference: readRequiredString(
        item.inference,
        `candidates[${index}].inference`,
        HAZARD_PHOTO_MODEL_LIMITS.inference
      )
    };
    // 통제·법적 근거 표현이 든 후보는 그 후보만 뺀다. 한 후보 때문에 같은 사진의 다른 후보까지 버리지 않는다.
    const violation = (["label", "observation", "inference"] as const)
      .map((field) => narrativeError(candidate[field], `candidates[${index}].${field}`))
      .find((error) => error !== null);
    if (violation) {
      exclusions.push(violation);
      return;
    }
    candidates.push(candidate);
  });
  if (!candidates.length) {
    throw new AllPhotoCandidatesExcluded(exclusions);
  }

  const summary = readOptionalString(value.summary, "summary", HAZARD_PHOTO_MODEL_LIMITS.summary);
  const inputSignals = readSiteSignalList(
    value.siteSignals,
    "siteSignals",
    HAZARD_PHOTO_MODEL_LIMITS.siteSignals,
    HAZARD_PHOTO_MODEL_LIMITS.siteSignal
  );
  assertCandidateOnlyNarrative(summary, "summary");
  const siteSignals = keepUnflaggedItems(inputSignals, item => item);
  const removed = (inputSignals.length - siteSignals.length) + (visuals.length - keptVisuals.size);
  if (removed > 0) log.warn("Dropped split evidence", { removed });

  return {
    summary,
    observations,
    candidates,
    ocrText: maskOcrClaim(readOptionalString(value.ocrText, "ocrText", HAZARD_PHOTO_MODEL_LIMITS.ocrText)),
    siteSignals,
    excludedCandidates: exclusions.map(error => error.message)
  };
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

export function hasMatchingHazardPhotoSignature(
  mimeType: HazardPhotoSignatureMimeType,
  bytes: Uint8Array
): boolean {
  switch (mimeType) {
    case "image/jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "image/png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/webp":
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
        startsWith(bytes.slice(8), [0x57, 0x45, 0x42, 0x50]);
  }
}

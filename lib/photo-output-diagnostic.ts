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

const rulesByStage = {
  provider: ["refusal", "empty_text"],
  json: ["invalid_json"],
  schema: ["expected_object", "unexpected_key", "expected_array", "empty_array", "too_many_items",
    "invalid_kind", "expected_string", "empty_string", "string_too_long"],
  policy: ["legal_or_evidence_claim", "control_claim"],
  parser: ["unexpected_error"]
} as const;

export type PhotoOutputDiagnostic = {
  stage: keyof typeof rulesByStage;
  rule: (typeof rulesByStage)[keyof typeof rulesByStage][number];
  path: string;
};

const publicPaths = new Set(["output", "output.*", "stop_reason", "summary", "ocrText"]);
for (const [field, suffixes] of [
  ["observations", ["", ".kind", ".text", ".*"]],
  ["candidates", ["", ".label", ".observation", ".inference", ".*"]],
  ["siteSignals", [""]]
] as const) {
  publicPaths.add(field);
  for (let index = 0; index < HAZARD_PHOTO_MODEL_LIMITS[field]; index++) {
    for (const suffix of suffixes) publicPaths.add(`${field}[${index}]${suffix}`);
  }
}

export function publicPhotoOutputDiagnostic(value: unknown): PhotoOutputDiagnostic | undefined {
  if (!value || typeof value !== "object" || !("stage" in value) || !("rule" in value) || !("path" in value)) return;
  const stage = (Object.keys(rulesByStage) as PhotoOutputDiagnostic["stage"][]).find(key => key === value.stage);
  if (!stage || typeof value.path !== "string" || !publicPaths.has(value.path)) return;
  const rule = rulesByStage[stage].find(item => item === value.rule);
  if (rule) return { stage, rule, path: value.path };
}

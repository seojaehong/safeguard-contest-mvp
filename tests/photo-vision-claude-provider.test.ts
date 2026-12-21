import { APIConnectionError, APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk/core/error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeHazardPhotos, buildHazardPhotoVisionPrompt, getPhotoVisionReadiness } from "@/lib/photo-vision-analysis";
import { HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA } from "@/lib/photo-vision-analysis-policy";
import { publicPhotoAnalysis } from "@/lib/photo-vision-public";

const create = vi.hoisted(() => vi.fn());
const clientKeys: string[] = [];
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    static APIError = APIError;
    messages = { create };
    constructor({ apiKey }: { apiKey: string }) { clientKeys.push(apiKey); }
  }
}));

const bytes = Uint8Array.from([255, 216, 255, 224, 0, 1]);
const photo = new File([bytes], "sample.jpg", { type: "image/jpeg" });
const input = { question: "바닥 상태", photos: [photo] };
const payload = {
  summary: "통로에 전선이 보입니다.",
  observations: [{ kind: "visual", text: "통로에 전선이 보입니다." }],
  candidates: [{
    label: "걸림 위험 후보", observation: "통로에 전선이 보입니다.", inference: "걸려 넘어질 가능성이 있어 현장 확인 필요."
  }],
  ocrText: "", siteSignals: ["전선"]
};
const message = (text = JSON.stringify(payload)) => ({
  id: "msg_photo", model: "claude-photo-actual", stop_reason: "end_turn", content: [{ type: "text", text }]
});
function fourCandidateMessage(extra: Record<string, unknown>) {
  const candidates = ["전선", "호스", "배관", "단차"].map((label, index) => ({
    ...payload.candidates[0], label, ...(index === 2 ? extra : {})
  }));
  return message(JSON.stringify({ ...payload, candidates }));
}
const openAi = vi.fn(async () => Response.json({
  id: "resp_photo", model: "openai-photo-actual", output_text: JSON.stringify(payload)
}));
const analyze = () => analyzeHazardPhotos(input, { harness: null });
const httpError = (status: number) => APIError.generate(status, {}, undefined, new Headers());

beforeEach(() => {
  clientKeys.length = 0;
  vi.stubEnv("ANTHROPIC_API_KEY_FALLBACK", "");
  create.mockReset().mockResolvedValue(message());
  openAi.mockClear();
  vi.stubGlobal("fetch", openAi);
  vi.stubEnv("ANTHROPIC_API_KEY", crypto.randomUUID());
  vi.stubEnv("OPENAI_API_KEY", crypto.randomUUID());
  vi.stubEnv("ANTHROPIC_VISION_MODEL", "");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("Claude hazard photo routing", () => {
  it("analyzes with just the fallback key when the primary key is blank", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "  ");
    vi.stubEnv("ANTHROPIC_API_KEY_FALLBACK", " backup ");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(getPhotoVisionReadiness()).toMatchObject({ ok: true, provider: "claude", apiKeyPresent: true });
    expect(await analyze()).toMatchObject({ status: "analyzed", provider: "claude" });
    expect(clientKeys).toEqual(["backup"]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(openAi).not.toHaveBeenCalled();
  });

  it.each([[400, "credit balance is too low"], [401, "invalid key"]] as const)(
    "retries Claude with the fallback key on %i", async (status, reason) => {
      vi.stubEnv("ANTHROPIC_API_KEY", "primary");
      vi.stubEnv("ANTHROPIC_API_KEY_FALLBACK", "backup");
      create.mockRejectedValueOnce(APIError.generate(status, {
        type: "error", error: { type: "invalid_request_error", message: reason }
      }, reason, new Headers()));
      expect(await analyze()).toMatchObject({ status: "analyzed", provider: "claude" });
      expect(clientKeys).toEqual(["primary", "backup"]);
      expect(openAi).not.toHaveBeenCalled();
    }
  );

  it("sends the existing prompt and base64 image through Messages and parses the result", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(getPhotoVisionReadiness()).toMatchObject({ ok: true, provider: "claude", model: "claude-sonnet-5-5" });
    const result = await analyze();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      model: "claude-sonnet-5-5",
      output_config: { format: { type: "json_schema", schema: HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "text", text: buildHazardPhotoVisionPrompt({ question: input.question, photoNames: [photo.name] }) },
        { type: "image", source: { type: "base64", media_type: photo.type, data: Buffer.from(bytes).toString("base64") } }
      ] }]
    }), expect.objectContaining({ maxRetries: 0, timeout: expect.any(Number) }));
    expect(result).toMatchObject({ status: "analyzed", provider: "claude", model: "claude-photo-actual", fallbackUsed: false });
    expect(result.images[0]).toMatchObject({
      provider: "claude", fallbackUsed: false, providerResponse: { responseId: "msg_photo" },
      candidates: [{ id: "photo-1-candidate-1", label: payload.candidates[0].label, modelRole: "hazard_candidate" }]
    });
    expect(openAi).not.toHaveBeenCalled();
  });

  it.each(["visual", "UNEXPECTED-KIND"])("discards a stray third candidate kind (%s)", async (kind) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      create.mockResolvedValue(fourCandidateMessage({ kind }));
      const analysis = publicPhotoAnalysis(await analyze());
      const image = analysis.images[0];
      expect({ status: image.status, error: image.error?.code }).toEqual({ status: "analyzed", error: undefined });
      for (const candidates of [image.candidates, analysis.candidates]) {
        expect(candidates.map(candidate => candidate.label)).toEqual(["전선", "호스", "배관", "단차"]);
        for (const candidate of candidates) expect(candidate).not.toHaveProperty("kind");
      }
      expect(image.observations).toMatchObject([{ kind: "visual" }]);
      expect(warn.mock.calls).toEqual([['[photo-vision] Ignored candidate kind {"index":2}']]);
    } finally { warn.mockRestore(); }
  });

  it.each(["extra", ""])("rejects other candidate keys (%j) even alongside kind", async (key) => {
    create.mockResolvedValue(fourCandidateMessage({ kind: "visual", [key]: true }));
    const image = publicPhotoAnalysis(await analyze()).images[0];
    expect(image).toMatchObject({ status: "failed", candidates: [], error: { code: "invalid_model_output",
      diagnostic: { stage: "schema", rule: "unexpected_key", path: "candidates[2].*" } } });
  });

  it("honors the photo-specific model override with both providers configured", async () => {
    vi.stubEnv("ANTHROPIC_VISION_MODEL", "claude-override");
    expect(getPhotoVisionReadiness().model).toBe("claude-override");
    expect((await analyze()).provider).toBe("claude");
    expect(create.mock.calls[0][0].model).toBe("claude-override");
    expect(openAi).not.toHaveBeenCalled();
  });

  it.each([
    ["rate limit", httpError(429)], ["server failure", httpError(503)],
    ["timeout", new APIConnectionTimeoutError()], ["network failure", new APIConnectionError({})]
  ])("falls back once on %s", async (_label, error) => {
    create.mockRejectedValue(error);
    const result = await analyze();
    expect(create).toHaveBeenCalledTimes(1);
    expect(openAi).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "analyzed", provider: "openai", model: "openai-photo-actual", fallbackUsed: true });
    expect(result.images[0]).toMatchObject({ provider: "openai", model: "openai-photo-actual", fallbackUsed: true });
  });

  it.each([
    ["bad JSON", message("{"), "invalid_model_output"],
    ["empty output", message(""), "invalid_model_output"],
    ["refusal", { ...message(), stop_reason: "refusal" }, "invalid_model_output"],
    ["excluded candidate", message(JSON.stringify(payload).replace(payload.candidates[0].inference, "보호구 착용 필요.")), "all_candidates_excluded"]
  ] as const)("keeps %s on Claude", async (_label, response, code) => {
    create.mockResolvedValue(response);
    const result = await analyze();
    expect(result.images[0]).toMatchObject({ status: "failed", provider: "claude", fallbackUsed: false, error: { code, retryable: false } });
    expect(openAi).not.toHaveBeenCalled();
  });

  it("does not fall back on an invalid request", async () => {
    create.mockRejectedValue(httpError(400));
    expect((await analyze()).images[0]).toMatchObject({ status: "failed", provider: "claude", fallbackUsed: false });
    expect(openAi).not.toHaveBeenCalled();
  });

  it("propagates caller cancellation without sending the photo again", async () => {
    const controller = new AbortController();
    const reason = new DOMException("cancelled", "AbortError");
    create.mockImplementationOnce(() => {
      controller.abort(reason);
      throw new APIConnectionError({});
    });
    await expect(analyzeHazardPhotos(input, { signal: controller.signal, harness: null })).rejects.toBe(reason);
    expect(openAi).not.toHaveBeenCalled();
  });

  it("keeps fallback provenance on failure of the second provider", async () => {
    create.mockRejectedValue(httpError(503));
    openAi.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect((await analyze()).images[0]).toMatchObject({ status: "failed", provider: "openai", fallbackUsed: true });
    expect(openAi).toHaveBeenCalledTimes(1);
  });

  it("identifies both providers in a mixed batch", async () => {
    create.mockRejectedValueOnce(httpError(429));
    const result = await analyzeHazardPhotos({ ...input, photos: [photo, photo] }, { harness: null });
    expect(result).toMatchObject({ status: "analyzed", provider: "mixed", fallbackUsed: true });
    expect(result.images.map(image => image.provider).sort()).toEqual(["claude", "openai"]);
  });

  it("uses OpenAI directly when only its key is configured", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", " ");
    expect(getPhotoVisionReadiness()).toMatchObject({ ok: true, provider: "openai" });
    expect(await analyze()).toMatchObject({ status: "analyzed", provider: "openai", fallbackUsed: true });
    expect(create).not.toHaveBeenCalled();
    expect(openAi).toHaveBeenCalledTimes(1);
  });

  it("reports both missing keys without calling a provider", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const readiness = getPhotoVisionReadiness();
    expect(readiness.status).toBe("unconfigured");
    const result = await analyze();
    expect(result.status).toBe("unconfigured");
    for (const hint of [readiness.message, result.images[0].error?.message]) {
      expect(hint).toContain("ANTHROPIC_API_KEY");
      expect(hint).toContain("OPENAI_API_KEY");
    }
    expect(create).not.toHaveBeenCalled();
    expect(openAi).not.toHaveBeenCalled();
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { analyzeHazardPhotos } from "@/lib/photo-vision-analysis";

const valid = {
  observations: [{ kind: "visual", text: "바닥 호스" }],
  candidates: [{ label: "걸림", observation: "바닥 호스", inference: "현장 확인 필요" }]
};
const photo = new File([Uint8Array.of(255, 216, 255)], "PRIVATE-FILE.jpg", { type: "image/jpeg" });

describe("photo output diagnostics", () => {
  it.each([
    [" ", "provider", "empty_text", "output"],
    ["PRIVATE-TEXT invalid", "json", "invalid_json", "output"],
    ["null", "schema", "expected_object", "output"],
    [JSON.stringify({ ...valid, observations: [] }), "schema", "empty_array", "observations"],
    [JSON.stringify({ ...valid, observations: [{ kind: "gauge" }] }), "schema", "invalid_kind", "observations[0].kind"],
    [JSON.stringify({ ...valid, candidates: [{ ...valid.candidates[0], label: " " }] }),
      "schema", "empty_string", "candidates[0].label"],
    [JSON.stringify({ ...valid, ocrText: null }), "schema", "expected_string", "ocrText"],
    [JSON.stringify({ ...valid, summary: "가".repeat(501) }), "schema", "string_too_long", "summary"],
    [JSON.stringify({ ...valid, candidates: [{ ...valid.candidates[0], "PRIVATE-OCR": true }] }),
      "schema", "unexpected_key", "candidates[0].*"],
    [JSON.stringify({ ...valid, summary: "PRIVATE-TEXT 점검 필요" }), "policy", "control_claim", "summary"],
    [JSON.stringify({ ...valid, siteSignals: ["법적 근거 PRIVATE-TEXT"] }),
      "policy", "legal_or_evidence_claim", "siteSignals[0]"],
    [JSON.stringify({ ...valid, observations: Array(21).fill(valid.observations[0]) }),
      "schema", "too_many_items", "observations"]
  ])("logs only the rejection coordinates (case %#)", async (text, stage, rule, path) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const analysis = await analyzeHazardPhotos({ question: "", photos: [photo] }, {
        harness: null, provider: { name: "fixture", model: "fixture", mode: "mock", analyze: async () => text }
      });
      expect(analysis.images[0].error?.code).toBe("invalid_model_output");
      expect(warn.mock.calls).toEqual([[`[photo-vision] invalid_model_output ${JSON.stringify({ stage, rule, path })}`]]);
    } finally {
      warn.mockRestore();
    }
  });

  it("runs the CLI with offline Messages responses and preserves refused and malformed text", () => {
    const out = mkdtempSync(join(tmpdir(), "photo-output-test-"));
    try {
      const stdout = execFileSync(process.execPath, [
        "scripts/photo-output-repro.mjs", "--dry-run", "--out", out
      ], { encoding: "utf8", env: { ...process.env, ANTHROPIC_API_KEY: "", ANTHROPIC_VISION_MODEL: "fixture-model" } });
      const [batch] = readdirSync(out);
      const dir = join(out, batch);
      const read = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), "utf8"));
      expect(read("summary.json")).toMatchObject([
        { status: "analyzed" },
        { status: "invalid_model_output", stage: "policy", rule: "control_claim", path: "summary" },
        { status: "invalid_model_output", stage: "schema", rule: "too_many_items", path: "candidates" },
        { status: "invalid_model_output", stage: "json", rule: "invalid_json" },
        { status: "invalid_model_output", stage: "provider", rule: "refusal", path: "stop_reason" }
      ]);
      expect(read("04.json")).toMatchObject({ text: '{"summary":', stop_reason: "max_tokens" });
      expect(read("05.json")).toMatchObject({
        requestedModel: "fixture-model", model: "fixture-model", text: "offline refusal text", stop_reason: "refusal",
        usage: { input_tokens: 42, output_tokens: 12 }
      });
      expect(stdout).toContain("invalid_model_output");
      expect(stdout).toContain("too_many_items");
      expect(stdout).not.toContain("offline refusal text");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 30_000);
});

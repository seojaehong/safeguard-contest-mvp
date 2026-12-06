import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));

export function offlinePhotoFetch(scenario) {
  const candidate = { label: "걸림", observation: "바닥에 호스가 보임", inference: "걸림 가능성, 현장 확인 필요" };
  const sample = { summary: "설비와 호스", observations: [{ kind: "visual", text: "바닥 호스" }],
    candidates: [candidate], ocrText: "", siteSignals: ["호스"] };
  const detail = { label: "전선 피복 손상", observation: "전선에 벗겨진 부분이 보임", inference: "접촉 가능성, 현장 확인 필요" };
  const responses = [
    ...(scenario === "comparison" ? [
      [JSON.stringify({ ...sample, candidates: [candidate, detail] }), "end_turn"],
      [JSON.stringify(sample), "end_turn"]
    ] : []),
    [JSON.stringify(sample), "end_turn"],
    [JSON.stringify({ ...sample, summary: "호스 점검 필요" }), "end_turn"],
    [JSON.stringify({ ...sample, candidates: Array(5).fill(candidate) }), "end_turn"],
    ['{"summary":', "max_tokens"],
    ["offline refusal text", "refusal"]
  ];
  let count = 0;
  return async (_url, init) => {
    const { model } = JSON.parse(init.body);
    const [text, stop_reason] = responses[count++ % responses.length];
    return Response.json({ id: `offline-${count}`, type: "message", role: "assistant", model,
      content: [{ type: "text", text }], stop_reason, stop_sequence: null,
      usage: { input_tokens: 42, output_tokens: 12 } });
  };
}

// Load the production form, provider and parser once for the entire CLI batch.
export async function withPhotoModel(mockFetch, run) {
  const key = mockFetch ? "offline-fixture" : process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("Set ANTHROPIC_API_KEY in the calling environment");
  process.env.ANTHROPIC_LOG = "off";
  const server = await createServer({
    root, configFile: false, envFile: false, envDir: false, appType: "custom", logLevel: "silent",
    resolve: { alias: { "@": root, "server-only": join(root, "tests/stubs/server-only.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  const originalFetch = globalThis.fetch;
  try {
    if (mockFetch) globalThis.fetch = mockFetch;
    const { createClaudeHazardPhotoVisionProvider, buildHazardPhotoVisionPrompt,
      parseHazardPhotoVisionOutput, validateHazardPhotoFile } = await server.ssrLoadModule("/lib/photo-vision-analysis.ts");
    const { buildInputHazardPhotoForm, readInputHazardPhotoForm } = await server.ssrLoadModule("/lib/operation-improvements.ts");
    const provider = createClaudeHazardPhotoVisionProvider({
      ANTHROPIC_API_KEY: key, ANTHROPIC_VISION_MODEL: process.env.ANTHROPIC_VISION_MODEL
    });
    async function prepare(inputFile, questionText = "", workspace = false) {
      const form = buildInputHazardPhotoForm(questionText, [{ file: inputFile, name: inputFile.name }]);
      const received = workspace ? await new Response(form).formData() : form;
      const { question, photos } = readInputHazardPhotoForm(received);
      if (photos.length !== 1) throw new Error("Expected one photo in the assembled request");
      const [photo] = photos;
      const invalid = await validateHazardPhotoFile(photo);
      if (invalid) throw new Error(`Invalid input photo (${invalid.code})`);
      const photoNames = [photo.name];
      const prompt = buildHazardPhotoVisionPrompt({ question, photoNames });
      return {
        question, prompt, formFields: [...received.keys()],
        async analyze() {
          let output;
          const start = performance.now();
          try {
            output = await provider.analyze({ question, prompt, photo, photoIndex: 0 });
          } catch (error) {
            // Provider errors may contain request data. Only propagate a numeric HTTP status.
            return { httpStatus: typeof error?.status === "number" ? error.status : null,
              elapsedMs: Math.round(performance.now() - start) };
          }
          const elapsedMs = Math.round(performance.now() - start);
          const parsed = parseHazardPhotoVisionOutput(output.outputText, {
            model: output.model, provider: provider.name, photoNames, stopReason: output.stopReason
          });
          return { output, parsed, elapsedMs };
        }
      };
    }
    return await run({ model: provider.model, prepare });
  } finally {
    if (mockFetch) globalThis.fetch = originalFetch;
    await server.close();
  }
}

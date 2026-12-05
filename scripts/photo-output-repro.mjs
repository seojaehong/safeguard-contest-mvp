import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const help = "node scripts/photo-output-repro.mjs --photo <image> --out <directory> [--as-workspace | --question <text>] [--runs 5] [--dry-run]";

function offlineFetch() {
  const candidate = { label: "걸림", observation: "바닥에 호스가 보임", inference: "걸림 가능성, 현장 확인 필요" };
  const sample = { summary: "설비와 호스", observations: [{ kind: "visual", text: "바닥 호스" }],
    candidates: [candidate], ocrText: "", siteSignals: ["호스"] };
  const responses = [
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

async function writeJson(file, data) {
  await writeFile(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}

async function main() {
  const { values } = parseArgs({ options: {
    photo: { type: "string" }, out: { type: "string" }, runs: { type: "string", default: "5" },
    question: { type: "string" }, "as-workspace": { type: "boolean" }, "dry-run": { type: "boolean" }, help: { type: "boolean" }
  } });
  if (values.help) return console.log(help);
  const dry = values["dry-run"] === true;
  const workspace = values["as-workspace"] === true;
  if (workspace && values.question !== undefined) throw new Error("--as-workspace uses the untouched question; omit --question");
  const runs = Number(values.runs);
  if (!values.out || (!dry && !values.photo)) throw new Error(help);
  if (!Number.isSafeInteger(runs) || runs < 1) throw new Error("--runs must be a positive integer");
  const key = dry ? "offline-fixture" : process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("Set ANTHROPIC_API_KEY in the calling environment");
  // This CLI stores response text only under --out, even if SDK debug logging was enabled.
  process.env.ANTHROPIC_LOG = "off";
  if (dry) globalThis.fetch = offlineFetch();

  const file = values.photo ?? join(root, "evaluation/vision-runtime-smoke-2026-07-09/hazard-photo-smoke.png");
  const mime = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  const type = mime[extname(file).toLowerCase()];
  if (!type) throw new Error("--photo must be a JPEG, PNG or WebP image");
  const inputFile = new File([await readFile(file)], basename(file), { type });
  const server = await createServer({
    root, configFile: false, envFile: false, envDir: false, appType: "custom", logLevel: "silent",
    resolve: { alias: { "@": root, "server-only": join(root, "tests/stubs/server-only.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  try {
    const { createClaudeHazardPhotoVisionProvider, buildHazardPhotoVisionPrompt,
      parseHazardPhotoVisionOutput, validateHazardPhotoFile } = await server.ssrLoadModule("/lib/photo-vision-analysis.ts");
    const { buildInputHazardPhotoForm, readInputHazardPhotoForm } = await server.ssrLoadModule("/lib/operation-improvements.ts");
    const form = buildInputHazardPhotoForm(values.question ?? "", [{ file: inputFile, name: inputFile.name }]);
    // Round-trip the multipart body locally, including the browser filename used in the prompt.
    const received = workspace ? await new Response(form).formData() : form;
    const { question, photos } = readInputHazardPhotoForm(received);
    const [photo] = photos;
    if (photos.length !== 1) throw new Error("Expected one photo in the assembled request");
    const invalid = await validateHazardPhotoFile(photo);
    if (invalid) throw new Error(`Invalid input photo (${invalid.code})`);
    const provider = createClaudeHazardPhotoVisionProvider({
      ANTHROPIC_API_KEY: key, ANTHROPIC_VISION_MODEL: process.env.ANTHROPIC_VISION_MODEL
    });
    const photoNames = [photo.name];
    const prompt = buildHazardPhotoVisionPrompt({ question, photoNames });
    console.log(`mode=${workspace ? "workspace" : "direct"} usage=${dry ? "offline-fixture" : "provider"} ` +
      `formFields=${[...received.keys()].join(",")} questionChars=${[...question].length} photos=${photos.length} ` +
      `promptChars=${[...prompt].length} promptBytes=${Buffer.byteLength(prompt)}`);
    const out = resolve(values.out);
    await mkdir(out, { recursive: true });
    const batch = await mkdtemp(join(out, dry ? "dry-" : "claude-"));
    console.log(`Output directory: ${batch}`);
    const rows = [];
    for (let run = 1; run <= runs; run++) {
      const dest = join(batch, `${String(run).padStart(2, "0")}.json`);
      let output;
      try {
        output = await provider.analyze({ question, prompt, photo, photoIndex: 0 });
      } catch (error) {
        // SDK error messages can contain the HTTP body. Only retain a numeric status.
        const status = typeof error?.status === "number" ? error.status : null;
        await writeJson(dest, { requestedModel: provider.model, status: "provider_error", httpStatus: status,
          text: null, stop_reason: null, usage: null });
        rows.push({ run, status: "provider_error", stage: "provider", rule: status ? `http_${status}` : "request_failed",
          path: "messages.create", stop_reason: null });
        process.exitCode = 1;
        continue;
      }
      await writeJson(dest, { requestedModel: provider.model, model: output.model, text: output.outputText,
        stop_reason: output.stopReason ?? null, usage: output.usage ?? null });
      const parsed = parseHazardPhotoVisionOutput(output.outputText, {
        model: output.model, provider: provider.name, photoNames, stopReason: output.stopReason
      });
      rows.push({ run, status: parsed.failure?.code ?? parsed.status, ...parsed.failure?.diagnostic,
        stop_reason: output.stopReason, input_tokens: output.usage?.input_tokens, excluded: parsed.excludedCandidateCount });
    }
    await writeJson(join(batch, "summary.json"), rows);
    console.table(rows);
  } finally {
    await server.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

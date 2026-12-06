import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { offlinePhotoFetch, withPhotoModel } from "./photo-model-repro.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const help = "node scripts/photo-output-repro.mjs --photo <image> --out <directory> [--as-workspace | --question <text>] [--runs 5] [--dry-run]";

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

  const file = values.photo ?? join(root, "evaluation/vision-runtime-smoke-2026-07-09/hazard-photo-smoke.png");
  const mime = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  const type = mime[extname(file).toLowerCase()];
  if (!type) throw new Error("--photo must be a JPEG, PNG or WebP image");
  const inputFile = new File([await readFile(file)], basename(file), { type });
  await withPhotoModel(dry ? offlinePhotoFetch("diagnostics") : null, async ({ model, prepare }) => {
    const request = await prepare(inputFile, values.question, workspace);
    const { question, prompt, formFields } = request;
    console.log(`mode=${workspace ? "workspace" : "direct"} usage=${dry ? "offline-fixture" : "provider"} ` +
      `formFields=${formFields.join(",")} questionChars=${[...question].length} photos=1 ` +
      `promptChars=${[...prompt].length} promptBytes=${Buffer.byteLength(prompt)}`);
    const out = resolve(values.out);
    await mkdir(out, { recursive: true });
    const batch = await mkdtemp(join(out, dry ? "dry-" : "claude-"));
    console.log(`Output directory: ${batch}`);
    const rows = [];
    for (let run = 1; run <= runs; run++) {
      const dest = join(batch, `${String(run).padStart(2, "0")}.json`);
      const { output, parsed, httpStatus: status } = await request.analyze();
      if (!output) {
        await writeJson(dest, { requestedModel: model, status: "provider_error", httpStatus: status,
          text: null, stop_reason: null, usage: null });
        rows.push({ run, status: "provider_error", stage: "provider", rule: status ? `http_${status}` : "request_failed",
          path: "messages.create", stop_reason: null });
        process.exitCode = 1;
        continue;
      }
      await writeJson(dest, { requestedModel: model, model: output.model, text: output.outputText,
        stop_reason: output.stopReason ?? null, usage: output.usage ?? null });
      rows.push({ run, status: parsed.failure?.code ?? parsed.status, ...parsed.failure?.diagnostic,
        stop_reason: output.stopReason, input_tokens: output.usage?.input_tokens, excluded: parsed.excludedCandidateCount });
    }
    await writeJson(join(batch, "summary.json"), rows);
    console.table(rows);
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

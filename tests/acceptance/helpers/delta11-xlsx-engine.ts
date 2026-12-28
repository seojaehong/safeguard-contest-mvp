import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import type { ExtractXlsxRowsResult, InspectXlsxData, XlsxSpec } from "@/lib/risk-v0/office-contract";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker } from "../../helpers/risk-ledger-fakes";

export const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Load the real office engine from local git objects. Only transfer and storage are in memory.
export function walkXlsxEngine() {
  const repo = process.env.QA_XLSX_ENGINE_REPO ?? "D:/Users/iceam/dev/_wt/llg-xlsx";
  const git = ["-c", "safe.directory=" + repo.replaceAll("\\", "/"), "-C", repo];
  // This revision implements report sheets (info rows, grouped headers, and merged cell extraction).
  const commit = execFileSync("git", [...git, "rev-parse", "44c540b0^{commit}"], { encoding: "utf8" }).trim();
  const root = resolve("evaluation/qa12_logs/office-xlsx", commit);
  const entries = ["limits", "xlsx/make", "xlsx/inspect", "xlsx/extract", "xlsx/ooxml", "xlsx/patch", "xlsx/workload", "xlsx/package", "xlsx/fill"];
  for (const name of entries) {
    const source = execFileSync("git", [...git, "show", `${commit}:src/lib/office/${name}.ts`], { encoding: "utf8" });
    const out = join(root, name + ".js");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText);
  }
  const load = createRequire(resolve("package.json"));
  const { makeXlsxFromSpec } = load(join(root, "xlsx/make.js")) as {
    makeXlsxFromSpec(spec: XlsxSpec): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; errors: string[] }>;
  };
  const { inspectXlsx } = load(join(root, "xlsx/inspect.js")) as {
    inspectXlsx(bytes: Uint8Array): Promise<InspectXlsxData & { ok: boolean; reason?: string }>;
  };
  const { extractXlsxRows } = load(join(root, "xlsx/extract.js")) as {
    extractXlsxRows(bytes: Uint8Array, options: { sheet: string }): Promise<ExtractXlsxRowsResult>;
  };
  const { fillXlsxTemplate } = load(join(root, "xlsx/fill.js")) as {
    fillXlsxTemplate(bytes: Uint8Array, options: unknown, limits: undefined, strict: boolean): Promise<{ ok: boolean; bytes?: Uint8Array; reason?: string; message?: string }>;
  };
  const fileInfo = (bytes: Uint8Array) => ({ sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length });
  const worker = (files: MemoryRiskFileStore, jobs: OfficeJobRequest[]): RunOfficeJob => {
    const fallback = fakeWorker(files, jobs);
    return async <T>(job: OfficeJobRequest) => {
      if (!job.op.startsWith("xlsx.")) return fallback<T>(job);
      jobs.push(job);
      const meta = { op: job.op, engine: { name: "k-labor/office", version: "local", commit, dirty: false } };
      if (job.op === "xlsx.make" && job.outputUrl) {
        const result = await makeXlsxFromSpec(job.args?.spec as XlsxSpec);
        if (!result.ok) throw new Error(`XLSX make: ${result.errors.join(", ")}`);
        files.put(job.outputUrl, result.bytes);
        return { ok: true, op: job.op, data: {} as T, warnings: [], meta,
          output: { ...fileInfo(result.bytes), contentType: xlsxMime } };
      }
      if (!job.inputUrl) throw new Error(`Missing XLSX input for ${job.op}`);
      const bytes = files.get(job.inputUrl);
      const input = fileInfo(bytes);
      if (job.op === "xlsx.fill" && job.outputUrl) {
        const { bytes: filled, ...data } = await fillXlsxTemplate(bytes, job.args, undefined, job.args?.strict === true);
        if (!data.ok || !filled) throw new Error(`XLSX fill: ${data.message ?? data.reason}`);
        files.put(job.outputUrl, filled);
        return { ok: true, op: job.op, data: data as T, warnings: [], input, meta,
          output: { ...fileInfo(filled), contentType: xlsxMime } };
      }
      const result = job.op === "xlsx.inspect" ? await inspectXlsx(bytes)
        : job.op === "xlsx.extract" ? await extractXlsxRows(bytes, { sheet: String(job.args?.sheet) }) : null;
      if (!result?.ok) throw new Error(`${job.op}: ${result?.reason ?? "unexpected office job"}`);
      return { ok: true, op: job.op, data: result as T, warnings: [], input, meta };
    };
  };
  return { worker, commit };
}

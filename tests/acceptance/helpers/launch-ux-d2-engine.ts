import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import JSZip from "jszip";
import ts from "typescript";
import { DOMParser } from "@xmldom/xmldom";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { mime } from "./launch-ux-d2-ledger";

const names = { meeting: "makeMeetingPptx", broadcast: "makeBroadcastPptx", education: "makeEducationPptx", tbm: "makeTbmPptx" } as const;
type Render = (snapshot: unknown, options: Record<string, unknown>) => Promise<{
  ok: boolean; bytes?: Uint8Array; errors?: string[]; slides: unknown[]; warnings: string[]; [key: string]: unknown;
}>;
const requireHere = createRequire(resolve("package.json"));

export async function localEngine() {
  const repo = process.env.QA_D2_ENGINE_REPO ?? "D:/Users/iceam/dev/labor-law-guide";
  const git = ["-c", "safe.directory=" + repo.replaceAll("\\", "/"), "-C", repo];
  if (!existsSync(repo)) return { skip: "로컬 엔진 저장소 없음: " + repo } as const;
  const commit = execFileSync("git", [...git, "rev-parse", "origin/master"], { encoding: "utf8" }).trim();
  const deps = [repo, ...(process.env.QA_D2_ENGINE_DEPS ? [process.env.QA_D2_ENGINE_DEPS] : []),
    resolve(repo, "../_wt/engine-needs"), process.cwd()];
  let pptx: string;
  try { pptx = requireHere.resolve("pptxgenjs", { paths: deps }); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw err;
    return { skip: "로컬 엔진 의존성 pptxgenjs 없음: " + deps.join(", ") } as const;
  }
  const zip = await JSZip.loadAsync(execFileSync("git", [...git, "archive", "--format=zip", commit, "src/lib/office/pptx"], { maxBuffer: 20_000_000 }));
  const dir = mkdtempSync(join(tmpdir(), "qa-d2-engine-"));
  const close = () => rmSync(dir, { recursive: true, force: true });
  try {
    // Node loads only the renderer and its dependencies. The engine checkout stays read-only.
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || !/\.(ts|json)$/.test(entry.name)) continue;
      const target = join(dir, entry.name.replace(/\.ts$/, ".js"));
      mkdirSync(dirname(target), { recursive: true });
      const source = await entry.async("string");
      writeFileSync(target, entry.name.endsWith(".json") ? source : ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, resolveJsonModule: true }
      }).outputText);
    }
    const bridge = join(dir, "node_modules", "pptxgenjs");
    mkdirSync(bridge, { recursive: true });
    writeFileSync(join(bridge, "index.js"), "module.exports = require(" + JSON.stringify(pptx) + ");");
    const renderers = new Map(Object.entries(names).map(([op, fn]) => {
      const module = requireHere(join(dir, "src/lib/office/pptx", op + ".js")) as Record<string, Render>;
      if (typeof module[fn] !== "function") throw new Error("Missing engine entry " + fn);
      return ["pptx." + op, module[fn]] as const;
    }));
    const worker = (files: MemoryRiskFileStore): RunOfficeJob => async <T>(job: OfficeJobRequest) => {
      const render = renderers.get(job.op);
      if (!render || !job.outputUrl) throw new Error("Unexpected job " + job.op);
      const { ok, bytes, errors, warnings, ...data } = await render(job.args?.snapshot, { kind: job.args?.kind });
      if (!ok || !bytes) throw new Error("Engine refused snapshot: " + JSON.stringify(errors));
      files.put(job.outputUrl, bytes);
      return { ok: true, op: job.op, data: data as T, warnings: warnings.map(message => ({ code: "ENGINE", message })),
        output: { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, contentType: mime },
        meta: { op: job.op, engine: { name: "k-labor/office", version: "local", commit, dirty: false } } };
    };
    return { worker, commit, close } as const;
  } catch (error) { close(); throw error; }
}

export async function slideTexts(bytes: Buffer) {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const slides = zip.file(/^ppt\/slides\/slide\d+\.xml$/);
  if (!slides.length) throw new Error("No slides in downloaded presentation");
  return Promise.all(slides.map(async slide => {
    const xml = new DOMParser().parseFromString(await slide.async("string"), "application/xml");
    return Array.from(xml.getElementsByTagNameNS("http://schemas.openxmlformats.org/drawingml/2006/main", "t"))
      .map(node => node.textContent).join(" ");
  }));
}

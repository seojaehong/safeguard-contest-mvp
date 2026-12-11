// Run from the repository root. Only the hash-pinned local reference tables are read.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const folder = process.argv[2];
if (!folder) throw Error("Pass the local snapshot folder as the first argument.");
const base = "5571ba13";
execFileSync("git", ["diff", "--quiet", base, "--", "lib", "app", "components", "tests/helpers/risk-ledger-fakes.ts"]);
const report = JSON.parse(execFileSync("git", ["show", base + ":evaluation/first-time-all-industries/repro-all.json"], { maxBuffer: 32 << 20 }));
const omitted = new Set(["snapshot_id", "review", "verify", "meta", "overlap_meta", "overlap_max_cont", "overlap_max_lcs", "created_at", "updated_at"]);
const tables = {};
for (const [name, hash] of Object.entries(report.snapshotDigests)) {
  const bytes = readFileSync(join(folder, name + ".json"));
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("Snapshot digest mismatch: " + name);
  tables[name] = JSON.parse(bytes).map(row => Object.fromEntries(Object.entries(row).filter(([k]) => !omitted.has(k))));
}
const dest = "tests/acceptance/fixtures/first-time-batch-lookup";
mkdirSync(dest, { recursive: true });
writeFileSync(join(dest, "reference-tables.json.gz"), gzipSync(JSON.stringify(tables), { level: 9 }));
execFileSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "tests/acceptance/helpers/batch.config.ts",
  "tests/acceptance/helpers/batch-capture.ts"], { stdio: "inherit", env: { ...process.env, QA_CAPTURE_BATCH_MASTER: base } });

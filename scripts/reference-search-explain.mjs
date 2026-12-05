import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { cliQuery, loadBenchmark, restEnvelope, restSelect } from "./reference-search-benchmark.mjs";

export function summarizePlan(row) {
  const plan = row?.["QUERY PLAN"]?.[0];
  if (!plan?.Plan || typeof plan["Execution Time"] !== "number") throw new Error("Expected JSON EXPLAIN plan.");
  const scans = new Set(), indexes = new Set();
  function visit(node) {
    if (node["Node Type"].includes("Scan") || node["Node Type"].startsWith("Bitmap")) scans.add(node["Node Type"]);
    if (node["Index Name"]) indexes.add(node["Index Name"]);
    for (const child of node.Plans ?? []) visit(child);
  }
  visit(plan.Plan);
  return { scans: [...scans].join(", "), indexes: [...indexes].join(", "),
    hit: plan.Plan["Shared Hit Blocks"], read: plan.Plan["Shared Read Blocks"], db_ms: plan["Execution Time"] };
}

export async function explain(query, { catalog, samples }) {
  const limit = 6 * catalog.SAFETY_REFERENCE_ROLE_OVERSAMPLE;
  const terms = ["추락", "감전", "비계", "화재", "지게차", "개구부", "작업발판", "정리정돈", "보행자", samples[6].query];
  const rows = [];
  for (const term of terms) {
    try {
      const sql = restEnvelope(restSelect(catalog, catalog.safeIlikeTerm(term), limit, null));
      const [result] = await query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql);
      rows.push({ term, chars: [...term].length, ...summarizePlan(result) });
    } catch (error) {
      rows.push({ term, error: error.message });
    }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });
  const query = cliQuery(values["dry-run"]);
  const bench = await loadBenchmark();
  const counts = new Map();
  for (const { terms } of bench.samples) {
    for (const term of terms) counts.set(term.length, (counts.get(term.length) ?? 0) + 1);
  }
  console.log("Fallback terms per photo sample (deduplicated within each query)");
  console.table([...counts].sort(([a], [b]) => a - b).map(([chars, count]) => ({ chars, count })));
  const rows = await explain(query, bench);
  console.table(rows);
  if (rows.some((row) => row.error)) process.exitCode = 1;
}

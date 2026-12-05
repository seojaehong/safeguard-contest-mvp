import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { cliQuery, loadBenchmark, restEnvelope, restSelect } from "./reference-search-benchmark.mjs";

async function runPath(query, catalog, phrase, terms, channel) {
  const limit = 6;
  const evidenceRole = channel === "sif" ? undefined : channel;
  const itemType = channel === "sif" ? "sif-case" : null;
  const fetchLimit = evidenceRole ? limit * catalog.SAFETY_REFERENCE_ROLE_OVERSAMPLE : limit;
  const calls = [];
  const start = performance.now();
  async function fetchItems(term) {
    calls.push(term);
    const [row] = await query(restEnvelope(restSelect(catalog, term, fetchLimit, itemType)));
    if (!Array.isArray(row?.body)) throw new Error("Expected a JSON array of reference rows.");
    const items = await Promise.all(row.body.map(catalog.normalizeRemoteReferenceItem));
    return catalog.filterByEvidenceRole(items.filter((item) => item && catalog.isPublishedSafetyReference(item)), evidenceRole);
  }
  const searchTerm = catalog.safeIlikeTerm(phrase);
  let items = await fetchItems(searchTerm);
  if (!items.length && searchTerm.includes(" ")) {
    const byId = new Map();
    for (const [index, word] of terms.entries()) {
      for (const item of await fetchItems(word)) byId.set(item.id, item);
      if (index + 1 >= Math.min(4, terms.length) && byId.size >= limit) break;
    }
    items = [...byId.values()];
  }
  const ids = catalog.filterAndRankSafetyReferencesByQuery(phrase, items, limit).map((item) => item.id);
  return { ids, calls: calls.length, fallback_terms: calls.slice(1), wall_ms: Math.round(performance.now() - start) };
}

export async function compareFallback(query, { catalog, samples }, channel) {
  const rows = [];
  for (const [index, { label, query: phrase }] of samples.entries()) {
    try {
      const term = catalog.safeIlikeTerm(phrase);
      // Alternate the first run to spread warm-cache effects across the sample.
      const order = index % 2 === 0 ? ["before", "after"] : ["after", "before"];
      const paths = {};
      for (const version of order) {
        const words = version === "before" ? catalog.extractFallbackTerms(term) : catalog.orderedIlikeFallbackTerms(term);
        paths[version] = await runPath(query, catalog, phrase, words, channel);
      }
      const { before, after } = paths;
      const overlap = before.ids.filter((id) => after.ids.includes(id));
      rows.push({ label, query: phrase, before, after, overlap_count: overlap.length, overlap,
        before_only: before.ids.filter((id) => !after.ids.includes(id)),
        after_only: after.ids.filter((id) => !before.ids.includes(id)) });
    } catch (error) {
      rows.push({ label, query: phrase, error: error.message });
    }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" },
    channel: { type: "string", default: "direct" }, query: { type: "string", multiple: true } } });
  if (!["direct", "sif", "supporting"].includes(values.channel)) throw new Error("Use --channel direct|sif|supporting.");
  const bench = await loadBenchmark();
  if (values.query) {
    bench.samples = values.query.map((input) => {
      const query = input.trim();
      if (!query) throw new Error("Expected a non-empty --query.");
      return { label: query, query };
    });
  }
  const rows = await compareFallback(cliQuery(values["dry-run"]), bench, values.channel);
  console.log(JSON.stringify({ channel: values.channel, limit: 6, rows }, null, 2));
  if (rows.some((row) => row.error)) process.exitCode = 1;
}

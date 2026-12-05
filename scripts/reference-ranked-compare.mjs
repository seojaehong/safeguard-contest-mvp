import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { cliQuery, loadBenchmark, restEnvelope, restSelect, sqlText } from "./reference-search-benchmark.mjs";

const migration = readFileSync(new URL("../supabase/migrations/025_search_safety_references_ranked.sql", import.meta.url), "utf8");

export async function rankedSelect(query, mode) {
  // Inspect the generated expression as well as its type before comparison.
  const [schema] = await query(`select format_type(a.atttypid, null) as doc_type,
    pg_get_expr(d.adbin, d.adrelid) as generation_expr
    from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where a.attrelid='public.safety_reference_items'::regclass and a.attname='search_doc' and not a.attisdropped`);
  console.table([schema ?? { doc_type: "004 expression", generation_expr: "simple" }]);
  if (schema && schema.doc_type !== "tsvector") throw new Error("Expected search_doc to be tsvector.");
  const body = migration.split("$ranked$")[1];
  const doc = schema ? "i.search_doc" : migration.split("$legacy$")[1];
  if (!doc || !body?.includes("%1$s @@")) throw new Error("Missing ranked SELECT in migration 025.");
  return (text, limit, itemType) => {
    const args = [sqlText(text) + "::text", String(limit) + "::integer", (itemType ? sqlText(itemType) : "null") + "::text"];
    if (mode === "rpc") return "select * from public.search_safety_references_ranked(" + args.join(", ") + ")";
    return body.replaceAll("%1$s", doc).replace(/\$([123])\b/g, (_, n) => args[Number(n) - 1]);
  };
}

async function itemsFor(query, sql, catalog, evidenceRole) {
  const [row] = await query(restEnvelope(sql));
  if (!Array.isArray(row?.body)) throw new Error("Expected a JSON array of reference rows.");
  const items = await Promise.all(row.body.map(catalog.normalizeRemoteReferenceItem));
  return { rawCount: row.body.length,
    items: catalog.filterByEvidenceRole(items.filter((item) => item && catalog.isPublishedSafetyReference(item)), evidenceRole) };
}

export async function compare(query, { catalog, samples }, ranked, channel) {
  const limit = 6;
  const evidenceRole = channel === "sif" ? undefined : channel;
  const itemType = channel === "sif" ? "sif-case" : null;
  const fetchLimit = evidenceRole ? limit * catalog.SAFETY_REFERENCE_ROLE_OVERSAMPLE : limit;
  const rows = [];
  for (const { label, query: phrase, terms } of samples) {
    try {
      const start = performance.now();
      const result = await itemsFor(query, ranked(phrase, fetchLimit, itemType), catalog, evidenceRole);
      const top = (items) => catalog.filterAndRankSafetyReferencesByQuery(phrase, items, limit).map((item) => item.id);
      const rankedIds = top(result.items);
      const middle = performance.now();
      const fetchTerm = async (term) => (await itemsFor(query, restSelect(catalog, term, fetchLimit, itemType), catalog, evidenceRole)).items;
      const term = catalog.safeIlikeTerm(phrase);
      let items = await fetchTerm(term);
      let passes = 1;
      if (!items.length && term.includes(" ")) {
        const byId = new Map();
        for (const word of terms) {
          for (const item of await fetchTerm(word)) byId.set(item.id, item);
          passes++;
          if (passes - 1 >= Math.min(4, terms.length) && byId.size >= limit) break;
        }
        items = [...byId.values()];
      }
      const ilikeIds = top(items);
      rows.push({ label, ranked_db: result.rawCount, ranked: rankedIds.length, ilike: ilikeIds.length,
        overlap: rankedIds.filter((id) => ilikeIds.includes(id)).length, ilike_calls: passes,
        ranked_ms: Math.round(middle - start), ilike_ms: Math.round(performance.now() - middle) });
    } catch (error) {
      rows.push({ label, error: error.message });
    }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" },
    mode: { type: "string", default: "inline" }, channel: { type: "string", default: "direct" } } });
  if (!["inline", "rpc"].includes(values.mode) || !["direct", "sif", "supporting"].includes(values.channel)) {
    throw new Error("Use --mode inline|rpc and --channel direct|sif|supporting.");
  }
  const query = cliQuery(values["dry-run"]);
  const rows = await compare(query, await loadBenchmark(), await rankedSelect(query, values.mode), values.channel);
  console.log(values.mode, values.channel, "keyword top 6; wall ms including Management API round trips");
  console.table(rows);
  const completed = rows.filter((row) => !row.error);
  for (const key of ["ranked_db", "ranked", "ilike"]) {
    console.log(key, "zero-result fraction", completed.filter((row) => row[key] === 0).length + "/" + completed.length);
  }
  if (completed.length !== rows.length) process.exitCode = 1;
}

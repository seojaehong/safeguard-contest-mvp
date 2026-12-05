import assert from "node:assert/strict";
import test from "node:test";
import { managementQuery, loadBenchmark } from "../scripts/reference-search-benchmark.mjs";
import { compare, rankedSelect } from "../scripts/reference-ranked-compare.mjs";
import { explain } from "../scripts/reference-search-explain.mjs";

test("management queries are read-only, bounded per request and redact echoed credentials", async () => {
  const token = "sensitive-test-canary";
  const query = managementQuery({ project: "a".repeat(20), token, fetchImpl: async (url, init) => {
    assert.match(url, /\/database\/query$/);
    assert.equal(init.headers.Authorization, "Bearer " + token);
    assert.ok(init.signal instanceof AbortSignal);
    const { query: sql } = JSON.parse(init.body);
    assert.match(sql, /^set transaction read only; set local statement_timeout = '10s'; set local role service_role;/);
    assert.ok(!sql.includes(token));
    return new Response("statement timeout " + token, { status: 400 });
  } });
  await assert.rejects(query("select 1"), { message: "Management API HTTP 400 (statement timeout)" });
});

test("inline SQL uses the installed operand and the deployed SELECT with typed arguments", async () => {
  for (const schema of [[], [{ doc_type: "tsvector" }]]) {
    const build = await rankedSelect(async () => schema, "inline");
    const sql = build("비계 '추락'", 6, null);
    assert.match(sql, /비계 ''추락''/);
    assert.match(sql, /coalesce\(6::integer, 12\)/);
    assert.match(sql, schema.length ? /i\.search_doc @@/ : /coalesce\(i.body, ''\)\) @@/);
    assert.doesNotMatch(sql, /%1\$s|\$[123]\b|create or replace/i);
  }
  await assert.rejects(rankedSelect(async () => [{ doc_type: "text" }], "inline"), /tsvector/);
  const rpc = await rankedSelect(async () => [], "rpc");
  assert.match(rpc("지게차", 6, "sif-case"), /public\.search_safety_references_ranked\(E'지게차'::text, 6::integer, E'sif-case'::text\)/);
});

test("explain walks nested scans; keyword comparison deduplicates term passes and measures overlap", async () => {
  const bench = await loadBenchmark();
  const plans = await explain(async (sql) => {
    assert.match(sql, /EXPLAIN \(ANALYZE, BUFFERS, FORMAT JSON\)/);
    assert.match(sql, /summary ilike[\s\S]+body ilike[\s\S]+i.title asc limit 18/);
    return [{ "QUERY PLAN": [{ "Execution Time": 2, Plan: { "Node Type": "Aggregate",
      Plans: [{ "Node Type": "Bitmap Heap Scan", Plans: [{ "Node Type": "Bitmap Index Scan", "Index Name": "title_trgm" }] }] } }] }];
  }, bench);
  assert.equal(plans.length, 10);
  assert.ok(plans.some((p) => p.term === "추락" && p.chars === 2));
  assert.ok(plans.every((p) => p.indexes === "title_trgm" && p.db_ms === 2));

  const sample = bench.samples[0];
  const item = { id: "same", source_id: "source", item_type: "sif-case", category: null, subcategory: null,
    title: sample.label, summary: sample.query, keywords: ["추락"], risk_tags: ["추락"], primary_documents: [], controls: [] };
  const calls = [];
  const rows = await compare(async (sql) => {
    calls.push(sql);
    return [{ body: calls.length === 2 ? [] : [item] }];
  }, { catalog: bench.catalog, samples: [sample] }, () => "select 'ranked'", "sif");
  assert.equal(rows[0].ilike_calls, 1 + sample.terms.length);
  assert.equal(rows[0].ranked, 1);
  assert.equal(rows[0].ilike, 1);
  assert.equal(rows[0].overlap, 1);
  assert.match(calls[1], /i.item_type = E'sif-case'/);
});

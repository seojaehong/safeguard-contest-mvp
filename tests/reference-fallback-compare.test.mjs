import assert from "node:assert/strict";
import test from "node:test";
import { loadBenchmark } from "../scripts/reference-search-benchmark.mjs";
import { compareFallback } from "../scripts/reference-fallback-compare.mjs";

test("measures the same keyword query twice and reports overlapping and displaced IDs", async () => {
  const { catalog } = await loadBenchmark();
  const phrase = "추락 작업발판 보호난간 안전모 사다리 감전";
  function rows(prefix) {
    return Array.from({ length: 6 }, (_, i) => ({
      id: i === 0 ? "shared" : prefix + i, source_id: "fixture", item_type: "sif-case",
      category: null, subcategory: null, title: "안전모 추락", summary: "작업발판 보호난간",
      keywords: [], risk_tags: [], primary_documents: [], controls: []
    }));
  }
  const run = async (sql) => {
    assert.match(sql, /i.item_type = E'sif-case'/);
    const word = sql.match(/i\.title ilike E'%([^%]+)%'/)[1];
    const body = word === "추락" ? rows("short") : word === "안전모" ? rows("long") : [];
    return [{ body }];
  };
  const [diff] = await compareFallback(run, { catalog, samples: [{ label: "mixed", query: phrase }] }, "sif");
  assert.deepEqual(diff.before.fallback_terms, ["추락", "감전", "작업발판", "보호난간"]);
  assert.deepEqual(diff.after.fallback_terms, ["작업발판", "보호난간", "안전모", "사다리"]);
  assert.equal(diff.before.calls, 5);
  assert.equal(diff.after.calls, 5);
  assert.deepEqual(diff.overlap, ["shared"]);
  assert.equal(diff.overlap_count, 1);
  assert.equal(diff.before_only.length, 5);
  assert.equal(diff.after_only.length, 5);
  assert.ok(diff.before.wall_ms >= 0 && diff.after.wall_ms >= 0);
});

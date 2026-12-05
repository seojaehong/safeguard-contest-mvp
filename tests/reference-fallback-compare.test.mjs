import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadBenchmark } from "../scripts/reference-search-benchmark.mjs";
import { compareFallback } from "../scripts/reference-fallback-compare.mjs";

test("measures the same keyword query twice and reports overlapping and displaced IDs", async () => {
  const { catalog } = await loadBenchmark();
  const phrase = "비계 작업발판 보호난간 안전모 사다리 외벽";
  function rows(prefix) {
    return Array.from({ length: 6 }, (_, i) => ({
      id: i === 0 ? "shared" : prefix + i, source_id: "fixture", item_type: "sif-case",
      category: null, subcategory: null, title: "안전모 비계", summary: "작업발판 보호난간",
      keywords: [], risk_tags: [], primary_documents: [], controls: []
    }));
  }
  const run = async (sql) => {
    assert.match(sql, /i.item_type = E'sif-case'/);
    const word = sql.match(/i\.title ilike E'%([^%]+)%'/)[1];
    const body = word === "비계" ? rows("short") : word === "안전모" ? rows("long") : [];
    return [{ body }];
  };
  const [diff] = await compareFallback(run, { catalog, samples: [{ label: "mixed", query: phrase }] }, "sif");
  assert.deepEqual(diff.before.fallback_terms, ["비계", "외벽", "작업발판", "보호난간"]);
  assert.deepEqual(diff.after.fallback_terms, ["작업발판", "보호난간", "안전모", "사다리"]);
  assert.equal(diff.before.calls, 5);
  assert.equal(diff.after.calls, 5);
  assert.deepEqual(diff.overlap, ["shared"]);
  assert.equal(diff.overlap_count, 1);
  assert.equal(diff.before_only.length, 5);
  assert.equal(diff.after_only.length, 5);
  assert.ok(diff.before.wall_ms >= 0 && diff.after.wall_ms >= 0);
});

test("after runs every first-tier lookup while before retains its four-pass stop", async () => {
  const { catalog } = await loadBenchmark();
  const phrase = "비계 추락 미확인 작업발판 보호난간 끼임";
  const run = async (sql) => {
    const word = sql.match(/i\.title ilike E'%([^%]+)%'/)[1];
    const body = word === "추락" ? Array.from({ length: 6 }, (_, i) => ({
      id: "fall-" + i, source_id: "fixture", item_type: "sif-case", category: null, subcategory: null, title: phrase,
      summary: phrase, keywords: [], risk_tags: [], primary_documents: [], controls: []
    })) : [];
    return [{ body }];
  };
  const [diff] = await compareFallback(run, { catalog, samples: [{ label: "fall", query: phrase }] }, "sif");
  assert.deepEqual(diff.before.fallback_terms, ["비계", "추락", "미확인", "작업발판"]);
  assert.deepEqual(diff.after.fallback_terms, ["추락", "미확인", "작업발판", "보호난간", "끼임"]);
  assert.equal(diff.after.calls, 6);
  assert.equal(diff.overlap_count, 6);
});

test("--out reports zero fallback lookups for a single-word query", async (t) => {
  const out = await mkdtemp(join(tmpdir(), "reference-fallback-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  execFileSync(process.execPath, ["scripts/reference-fallback-compare.mjs", "--dry-run", "--query", "추락", "--out", out]);
  const report = await readFile(join(out, "result.md"), "utf8");
  assert.match(report, /낱말 조회 합계는 생략 전 0회, 핵심어 판 0회/);
  for (const channel of ["direct", "sif", "supporting"]) {
    assert.ok(report.includes("node scripts/reference-fallback-compare.mjs --channel " + channel));
  }
});

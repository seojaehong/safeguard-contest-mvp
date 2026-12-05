import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SELECT_FIELDS, SAFETY_REFERENCE_KEYWORD_EXCLUDED_ITEM_TYPES } from "../lib/safety-reference-catalog";

const read = (path: string): string => readFileSync(path, "utf8");
const indexes = read("supabase/migrations/024_safety_reference_trgm_indexes.sql").replace(/^--.*$/gm, "");
const ranked = read("supabase/migrations/025_search_safety_references_ranked.sql");
const app = read("lib/safety-reference-catalog.ts");

describe("reference search migrations", () => {
  it("builds exactly three concurrent substring indexes outside a transaction", () => {
    expect(indexes).not.toMatch(/\b(begin|commit)\b/i);
    const builds = [...indexes.matchAll(/create index concurrently if not exists idx_safety_reference_items_(\w+)_trgm\s+on public\.safety_reference_items using gin \((\w+) gin_trgm_ops\);/g)];
    expect(builds.map((m) => [m[1], m[2]])).toEqual(["title", "summary", "body"].map((col) => [col, col]));
  });

  it("matches the PostgREST named arguments and complete catalog projection", () => {
    const args = app.match(/rpc\/search_safety_references_ranked[\s\S]*?JSON\.stringify\(\{([^}]+)\}/)?.[1];
    const names = [...(args ?? "").matchAll(/(\w+)\s*:/g)].map((m) => m[1]);
    expect(names).toEqual(["q", "result_limit", "item_type_filter"]);
    expect(ranked).toMatch(/public\.search_safety_references_ranked\(\s*q text, result_limit integer default 12, item_type_filter text default null\s*\)/);
    const cols = ranked.match(/returns table \(([^)]+)\)/)?.[1].split(",").map((col) => col.trim().split(/\s/)[0]);
    expect(cols).toEqual(SELECT_FIELDS.split(","));
    for (const kind of SAFETY_REFERENCE_KEYWORD_EXCLUDED_ITEM_TYPES) expect(ranked).toContain(`'${kind}'`);
    expect(ranked).toContain("i.review_status = 'published'");
  });

  it("uses the indexed document on both schemas and restricts execution", () => {
    expect(ranked).toContain("doc_type = 'pg_catalog.tsvector'::regtype");
    expect(ranked).toContain("indexed_document := 'i.search_doc'");
    const expression = ranked.split("$legacy$")[1].replaceAll("i.", "");
    expect(read("supabase/migrations/004_safety_reference_catalog.sql")).toContain(expression);
    expect(ranked).toContain("%1$s @@ terms.query");
    expect(ranked).toContain("security invoker set search_path = pg_catalog");
    expect(ranked).toMatch(/revoke all on function [^;]+ from public, anon, authenticated;/);
    expect(ranked).toMatch(/grant execute on function [^;]+ to service_role;/);
  });
});

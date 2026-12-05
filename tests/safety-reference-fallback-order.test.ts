import { afterEach, expect, it, vi } from "vitest";
import { searchSafetyReferences } from "@/lib/safety-reference-catalog";

const long = ["작업발판", "보호난간", "안전모", "사다리"];
const mixed = ["추락", ...long, "감전"].join(" ");

async function search(query: string, hits: Record<string, string[]>) {
  vi.stubEnv("SUPABASE_URL", "https://example.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL) => {
    const filter = new URL(url).searchParams.get("or");
    const term = filter?.match(/^\(title\.ilike\.\*([^*]+)\*,/)?.[1];
    if (!term) throw new Error("Expected a keyword lookup");
    calls.push(term);
    return Response.json((hits[term] ?? []).map((id) => ({
      id, source_id: "fixture", item_type: "sif-case", category: null, subcategory: null, title: query, summary: query,
      keywords: [], risk_tags: [], primary_documents: [], controls: []
    })));
  });
  const result = await searchSafetyReferences({ query, sourceId: "fixture", limit: 2 });
  return { calls, ids: result.items.map((item) => item.id) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("stops after four long terms when enough distinct references were found", async () => {
  const result = await search(mixed, { 작업발판: ["a", "b"], 추락: ["short-only"] });
  expect(result.calls).toEqual([mixed, ...long]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("uses a short term when long terms yield too few distinct references", async () => {
  const result = await search(mixed, { 작업발판: ["a"], 보호난간: ["a"], 추락: ["b"] });
  expect(result.calls).toEqual([mixed, ...long, "추락"]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("retains the minimum passes and priority order for short-only terms", async () => {
  const query = "화재 감전 추락 비계 폭발";
  const result = await search(query, { 비계: ["a", "b"] });
  expect(result.calls).toEqual([query, "비계", "추락", "감전", "화재"]);
  expect(result.ids).toEqual(["a", "b"]);
});

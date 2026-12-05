import { afterEach, expect, it, vi } from "vitest";
import { searchSafetyReferences } from "@/lib/safety-reference-catalog";

const long = ["작업발판", "보호난간", "안전모", "사다리"];
const mixed = ["비계", ...long, "외벽"].join(" ");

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
  const result = await search(mixed, { 작업발판: ["a", "b"], 비계: ["short-only"] });
  expect(result.calls).toEqual([mixed, ...long]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("uses a short term when long terms yield too few distinct references", async () => {
  const result = await search(mixed, { 작업발판: ["a"], 보호난간: ["a"], 비계: ["b"] });
  expect(result.calls).toEqual([mixed, ...long, "비계"]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("retains the minimum passes and priority order for short-only terms", async () => {
  const query = "화재 감전 추락 비계 난간";
  const result = await search(query, { 비계: ["a", "b"] });
  expect(result.calls).toEqual([query, "비계", "추락", "감전", "화재"]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("keeps core and long terms in their original relative order before stopping", async () => {
  const query = "추락 난간 미확인 작업발판 보호난간 끼임 사다리";
  const result = await search(query, { 추락: ["fall-case"], 미확인: ["a"] });
  expect(result.calls).toEqual([query, "추락", "미확인", "작업발판", "보호난간", "끼임", "사다리"]);
  expect(result.ids).toEqual(["fall-case", "a"]);
});

it("keeps short-only order through the last core term even after four hits", async () => {
  const query = "화재 감전 추락 비계 폭발 난간";
  const result = await search(query, { 비계: ["a", "b"] });
  expect(result.calls).toEqual([query, "비계", "추락", "감전", "화재", "폭발"]);
  expect(result.ids).toEqual(["a", "b"]);
});

it("looks up an explicit core term beyond the ordinary candidate cap", async () => {
  const words = Array.from({ length: 12 }, (_, i) => `작업대${i}`);
  const query = [...words, "협착"].join(" ");
  const result = await search(query, { 협착: ["case"] });
  expect(result.calls).toEqual([query, ...words, "협착"]);
  expect(result.ids).toEqual(["case"]);
});

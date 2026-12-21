import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import receipt from "@/evaluation/sif-embedding-gate/runtime-vector-verification.json";
import { createSafeClawDbMcpHazardResolver, parseHazardPhotoVisionOutput } from "@/lib/photo-vision-analysis";
import {
  resetSafetyReferenceCacheForTests,
  resetSafetyReferenceRankedRpcStateForTests,
  searchSafetyReferences
} from "@/lib/safety-reference-catalog";

const hazards = ["컨베이어 끼임", "지게차 충돌", "사다리 추락", "용접 화재"];

function photo(site: number, signal?: AbortSignal) {
  const { candidates } = parseHazardPhotoVisionOutput(JSON.stringify({
    summary: "기계와 작업 통로가 보입니다.",
    observations: [{ kind: "visual", text: "작업 구역이 보입니다." }],
    candidates: hazards.map((label) => ({
      label, observation: `구역${site} 설비 주변에 작업자가 보입니다.`, inference: `${label} 위험`
    })),
    ocrText: "", siteSignals: []
  }), { model: "fixture", photoNames: [`site-${site}.jpg`] });
  expect(candidates).toHaveLength(4);
  return createSafeClawDbMcpHazardResolver().resolve({ question: "", candidates, images: [], signal });
}

function row(hazard: string, kind: string) {
  const keywords = hazard.split(" ");
  return {
    id: `${kind}-${keywords[0]}`, source_id: "fixture", item_type: kind, category: null, subcategory: null,
    title: hazard, summary: hazard, keywords, risk_tags: [keywords[1]], primary_documents: ["TBM"],
    controls: [`${keywords[0]} 주변 접근 통제`], review_status: "published"
  };
}

beforeEach(() => {
  resetSafetyReferenceCacheForTests();
  resetSafetyReferenceRankedRpcStateForTests();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
  vi.stubEnv("SUPABASE_URL", "https://catalog.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("KOSHA_GUIDE_CORPUS_DIR", "");
  vi.stubEnv("SAFETY_REFERENCE_VECTOR_SEARCH", "1");
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  vi.stubEnv("SAFETY_REFERENCE_VECTOR_VERIFICATION_SHA256", receipt.verificationReceipt.fingerprint);
  vi.stubEnv("SAFETY_REFERENCE_EMBEDDING_MODEL", receipt.model);
  vi.stubEnv("SAFETY_REFERENCE_EMBEDDING_DIMENSIONS", String(receipt.dimensions));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function measureFetch() {
  const counts = { rest: 0, vector: 0, ranked: 0, embedding: 0, peakDb: 0 };
  const urls = new Set<string>();
  const queries = new Map<string, number>();
  let active = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (url.pathname === "/v1/embeddings") {
      counts.embedding++;
      const query = String(body.input);
      if (!queries.has(query)) queries.set(query, queries.size + 1);
      return Response.json({ data: [{ embedding: Array(receipt.dimensions).fill(queries.get(query)) }] });
    }
    // 함수가 있는지 묻는 조회 한 번은 대기열 밖이다.
    const queued = !url.pathname.endsWith("/search_safety_references_ranked");
    if (queued) counts.peakDb = Math.max(counts.peakDb, ++active);
    try {
      await new Promise((resolve) => setTimeout(resolve, 4));
      init?.signal?.throwIfAborted();
      if (url.pathname.endsWith("/search_safety_references_ranked")) {
        counts.ranked++;
        return Response.json({ code: "PGRST202" }, { status: 404 });
      }
      if (url.pathname.endsWith("/match_safety_reference_embeddings")) {
        counts.vector++;
        const index = (body.query_embedding as number[])[0] - 1;
        const query = [...queries.keys()][index];
        const hazard = hazards.find((label) => query.startsWith(label));
        return Response.json(hazard && body.item_type_filter === "machinery" ? [row(hazard, "machinery")] : []);
      }
      if (!url.pathname.endsWith("/safety_reference_items")) throw new Error(url.pathname);
      counts.rest++;
      urls.add(url.href);
      const term = url.searchParams.get("or")?.split("*")[1];
      const hazard = hazards.find((label) => label.split(" ")[0] === term);
      return Response.json(hazard && url.searchParams.get("item_type") !== "eq.sif-case"
        ? [row(hazard, "risk-manual"), row(hazard, "incident-case")] : []);
    } finally {
      if (queued) active--;
    }
  });
  return () => ({ ...counts, distinctRest: urls.size, db: counts.rest + counts.ranked + counts.vector });
}

it.each(["one", "repeat", "five"] as const)("bounds photo DB requests and preserves evidence (%s)", async (scenario) => {
  const measure = measureFetch();
  const results = await Promise.all(Array.from({ length: scenario === "five" ? 5 : 1 }, (_, i) => photo(i)));
  const cold = measure();
  if (scenario === "repeat") results.push(await photo(0));
  const counts = measure();
  const digest = createHash("sha256").update(JSON.stringify(results)).digest("hex");
  console.info("photo-evidence", JSON.stringify({ scenario, ...counts, digest }));

  for (const result of results.flat()) {
    expect(result.status).toBe("confirmed");
    expect(result.evidence.map((item) => item.evidenceRole)).toEqual(["direct", "direct", "supporting"]);
  }
  if (scenario === "repeat") {
    expect(results[1]).toStrictEqual(results[0]);
    expect(counts).toEqual(cold);
  }
  const candidates = scenario === "five" ? 20 : 4;
  expect(counts.embedding).toBe(candidates);
  expect(counts.vector).toBe(candidates * 7);
  expect(counts.rest).toBe(counts.distinctRest);
  expect(counts.ranked).toBe(1);
  expect(counts.peakDb).toBe(4);
});

it("cancels a queued photo without issuing its DB requests or losing slots", async () => {
  const measure = measureFetch();
  const base = globalThis.fetch;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let started = 0;
  const cancelledVectors = new Set<number>();
  let dispatchedCancelled = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/embeddings")) {
      const response = await base(input, init);
      if (String(init?.body).includes("구역1")) {
        const data = await response.clone().json() as { data: { embedding: number[] }[] };
        cancelledVectors.add(data.data[0].embedding[0]);
      }
      return response;
    }
    if (String(input).endsWith("/match_safety_reference_embeddings")) {
      const { query_embedding } = JSON.parse(String(init?.body)) as { query_embedding: number[] };
      if (cancelledVectors.has(query_embedding[0])) dispatchedCancelled++;
    }
    started++;
    await gate;
    return base(input, init);
  });

  const first = photo(0);
  await vi.waitFor(() => expect(started).toBeGreaterThanOrEqual(4));
  const controller = new AbortController();
  const second = photo(1, controller.signal);
  await vi.waitFor(() => expect(cancelledVectors.size).toBeGreaterThan(0));
  const beforeRelease = started;
  const reason = new DOMException("photo deadline", "TimeoutError");
  controller.abort(reason);
  try {
    await expect(second).rejects.toBe(reason);
  } finally {
    release();
    await first;
  }
  expect(beforeRelease).toBe(4);
  expect(measure().vector).toBe(28);
  await photo(2);
  expect(measure().peakDb).toBe(4);
  expect(measure().vector).toBe(56);
  expect(dispatchedCancelled).toBe(0);
});

it("근거 시간 예산이 끝나면 찾은 근거는 남기고 나머지만 확인 실패로 둔다", async () => {
  measureFetch();
  const base = globalThis.fetch;
  const budget = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(budget.signal);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/embeddings") && String(init?.body).includes("용접 화재")) budget.abort();
    return base(input, init);
  });
  const results = await photo(0);
  expect(results).toHaveLength(4);
  expect(results.slice(0, 2).map((item) => item.status)).toEqual(["confirmed", "confirmed"]);
  expect(results[3]).toMatchObject({ status: "insufficient", lookupFailed: true });
});

it("사진이 아닌 검색은 사진 대기열에 묶이지 않는다", async () => {
  measureFetch();
  const base = globalThis.fetch;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let started = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/match_safety_reference_embeddings") && ++started <= 4) await gate;
    return base(input, init);
  });
  const waiting = photo(0);
  await vi.waitFor(() => expect(started).toBeGreaterThanOrEqual(4));
  const other = await searchSafetyReferences({ query: "컨베이어", itemType: "machinery", limit: 4 });
  expect(other.ok).toBe(true);
  release();
  await waiting;
});

const options = { query: "컨베이어", itemType: "machinery", limit: 4 };

it.each(["embeddings", "match_safety_reference_embeddings", "safety_reference_items"])(
  "keeps a shared %s request alive when its first consumer aborts",
  async (endpoint) => {
    const measure = measureFetch();
    const base = globalThis.fetch;
    let resume!: () => void;
    const block = new Promise<void>((resolve) => { resume = resolve; });
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).pathname.endsWith("/" + endpoint) && init?.signal) {
        signals.push(init.signal);
        await block;
      }
      return base(input, init);
    });
    const controller = new AbortController();
    const first = searchSafetyReferences({ ...options, signal: controller.signal });
    const second = searchSafetyReferences(options);
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
    controller.abort();
    try {
      await expect(first).rejects.toBe(controller.signal.reason);
      expect(signals).toHaveLength(1);
      expect(signals[0].aborted).toBe(false);
    } finally {
      resume();
    }
    const result = await second;
    expect(result.ok).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
    expect(measure()).toMatchObject({ embedding: 1, vector: 1, rest: 1 });
  }
);

it("deep-copies results and expires successful responses, including empty ones", async () => {
  const measure = measureFetch();
  const query = { ...options, query: "컨베이어 끼임" };
  const [first, second] = await Promise.all([searchSafetyReferences(query), searchSafetyReferences(query)]);
  const pristine = structuredClone(first);
  expect(pristine.items.map((item) => item.retrieval_source)).toEqual(["rest", "rest", "vector"]);
  for (const item of first.items) item.keywords.push("changed");
  expect(second).toStrictEqual(pristine);
  const initial = measure();
  vi.setSystemTime(Date.now() + 599_999);
  expect(await searchSafetyReferences(query)).toStrictEqual(pristine);
  expect(measure()).toEqual(initial);
  vi.setSystemTime(Date.now() + 1);
  expect(await searchSafetyReferences(query)).toStrictEqual(pristine);
  expect(measure()).toMatchObject({ embedding: 2, vector: 2, rest: initial.rest * 2 });
});

it("separates different database targets, filters and RPC match counts", async () => {
  const measure = measureFetch();
  await searchSafetyReferences(options);
  await searchSafetyReferences({ ...options, limit: 9 });
  await searchSafetyReferences({ ...options, itemType: "sif-case" });
  await searchSafetyReferences({ ...options, sourceId: "other" });
  await searchSafetyReferences({ ...options, riskTag: "끼임" });
  vi.stubEnv("SUPABASE_URL", "https://another.invalid");
  await searchSafetyReferences(options);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "rotated");
  await searchSafetyReferences(options);
  expect(measure()).toMatchObject({ embedding: 1, vector: 5, rest: 7 });
});

it("evicts old catalog rows when the process cache fills up", async () => {
  const fetchMock = vi.fn(async () => Response.json([]));
  vi.stubGlobal("fetch", fetchMock);
  const lookup = (n: number) => searchSafetyReferences({ query: "설비", sourceId: String(n) });
  for (let n = 0; n <= 256; n++) await lookup(n);
  await lookup(256);
  expect(fetchMock).toHaveBeenCalledTimes(257);
  await lookup(0);
  expect(fetchMock).toHaveBeenCalledTimes(258);
});

it("retries failed embeddings, RPCs and keyword requests without caching their fallback", async () => {
  const attempts = { embedding: 0, vector: 0, rest: 0 };
  const fail = () => Response.json({}, { status: 503 });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/embeddings")) {
      if (++attempts.embedding <= 2) return fail();
      return Response.json({ data: [{ embedding: Array(receipt.dimensions).fill(1) }] });
    }
    if (url.pathname.endsWith("/match_safety_reference_embeddings")) {
      return ++attempts.vector === 1 ? fail() : Response.json([row(hazards[0], "machinery")]);
    }
    if (url.pathname.endsWith("/search_safety_references_ranked")) return Response.json({}, { status: 404 });
    return ++attempts.rest === 1 ? fail() : Response.json([]);
  });
  expect((await searchSafetyReferences(options)).ok).toBe(false);
  expect((await searchSafetyReferences(options)).vectorSearch.reason).toBe("rpc-failed");
  expect((await searchSafetyReferences(options)).vectorSearch.ok).toBe(true);
  expect(attempts).toEqual({ embedding: 3, vector: 2, rest: 2 });
});

it.each(["timeout", "disconnect"])("discards a stalled REST read after %s", async (cause) => {
  vi.useRealTimers();
  vi.useFakeTimers();
  const controller = new AbortController();
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (fetchMock.mock.calls.length > 1) return Response.json([]);
    return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const lookup = { ...options, sourceId: "fixture" };
  const first = searchSafetyReferences({ ...lookup, signal: controller.signal });
  await vi.advanceTimersByTimeAsync(0);
  if (cause === "timeout") {
    await vi.advanceTimersByTimeAsync(5000);
    expect((await first).ok).toBe(false);
  } else {
    controller.abort();
    await expect(first).rejects.toBe(controller.signal.reason);
  }
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect((await searchSafetyReferences(lookup)).ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("shares concurrent ranked and publication checks but refreshes them on the next search", async () => {
  vi.stubEnv("SAFETY_REFERENCE_VECTOR_SEARCH", "0");
  const calls = { ranked: 0, publication: 0 };
  const item = { ...row(hazards[0], "machinery"), review_status: undefined };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/search_safety_references_ranked")) {
      calls.ranked++;
      return Response.json([item]);
    }
    if (!url.searchParams.has("id")) throw new Error("unexpected keyword fallback");
    calls.publication++;
    return Response.json([{ id: item.id, review_status: calls.publication === 1 ? "published" : "rejected" }]);
  });
  const results = await Promise.all([searchSafetyReferences(options), searchSafetyReferences(options)]);
  expect(calls).toEqual({ ranked: 1, publication: 1 });
  expect(results[0].items).toHaveLength(1);
  expect(results[1]).toStrictEqual(results[0]);
  expect((await searchSafetyReferences(options)).items).toEqual([]);
  expect(calls).toEqual({ ranked: 2, publication: 2 });
});

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/input-photos/hazard-analysis/route";
import type { HazardPhotoHarnessResolver, HazardPhotoVisionProvider } from "@/lib/photo-vision-analysis";
import {
  buildAcceptedHazardPhotoAppendix, buildHazardPhotoCandidateKey, canAcceptHazardPhotoCandidate,
  createEmptyInputHazardPhotoAnalysis, photoEvidenceLabel, runInputHazardPhotoAnalysis,
  type InputHazardPhotoAnalysisState
} from "@/lib/operation-improvements";
import * as catalog from "@/lib/safety-reference-catalog";
import { createLatestOnlyRequestGate } from "@/lib/request-version-guard";
import { PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY } from "@/lib/public-distributed-rate-limit";

const resolveEvidence = vi.hoisted(() => vi.fn<HazardPhotoHarnessResolver["resolve"]>());
vi.mock("@/lib/supabase-admin", async (original) => ({
  ...await original<typeof import("@/lib/supabase-admin")>(),
  createSupabaseAdminClient: () => ({}), getWorkspaceUser: () => ({ id: "tester" })
}));
vi.mock("@/lib/photo-vision-analysis", async (original) => {
  const actual = await original<typeof import("@/lib/photo-vision-analysis")>();
  const harness = { name: "test", resolve: resolveEvidence };
  const provider: HazardPhotoVisionProvider = {
    name: "fixture", model: "fixture", mode: "mock",
    analyze: async ({ photo }) => JSON.stringify({
      summary: photo.name, observations: [{ kind: "visual", text: "발판 가장자리가 보입니다." }], ocrText: "산업안전보건법 제1조", siteSignals: [],
      candidates: [{ label: "추락", observation: "발판 가장자리가 보입니다.", inference: "추락 위험을 확인합니다." },
        ...(photo.name === "mixed.jpg" ? [{ label: "걸림", observation: "통로에 턱이 보입니다.", inference: "걸림 가능성" }] : []),
        { label: "보호덮개 설치 필요", observation: "틈이 보입니다.", inference: "접촉 가능성" }]
    })
  };
  return {
    ...actual, createSafeClawDbMcpHazardResolver: () => harness,
    analyzeHazardPhotos: (input: Parameters<typeof actual.analyzeHazardPhotos>[0], options: Parameters<typeof actual.analyzeHazardPhotos>[1]) =>
      actual.analyzeHazardPhotos(input, { provider, harness, ...options })
  };
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function workspace() {
  let state = createEmptyInputHazardPhotoAnalysis();
  const gate = createLatestOnlyRequestGate();
  const run = (name: string, stream: boolean) => runInputHazardPhotoAnalysis({
    question: "발판 점검", requestGate: gate,
    photos: [{ name, file: new File([Uint8Array.of(255, 216, 255, 224)], name, { type: "image/jpeg" }) }],
    readAccessToken: async () => "test", clearCandidateDecisions() {}, setMessage() {},
    setAnalysis(update) { state = typeof update === "function" ? update(state) : update; },
    mapCandidate: c => c,
    fetchAnalysis: ({ formData, signal }) => POST(new NextRequest("http://localhost/photo", {
      method: "POST", body: formData, signal,
      headers: { "content-length": "1024", accept: stream ? "text/event-stream" : "application/json",
        "x-forwarded-for": name }
    }))
  });
  return { run, gate, get state(): InputHazardPhotoAnalysisState { return state; } };
}

beforeEach(() => {
  resolveEvidence.mockReset().mockImplementation(async ({ candidates }) => candidates.map(c => ({
    candidateId: c.id, status: "confirmed", confirmedAt: "2026-12-05", errorMessage: null,
    evidence: [{ sourceId: "s", sourceType: "safeclaw-db", title: "발판", excerpt: "난간 확인" }],
    confirmedControls: [{ text: "난간 확인", evidenceSourceIds: ["s"] }]
  })));
});

describe("progressive photo evidence", () => {
  it("shows blocked model candidates while the harness is held, then matches the legacy workspace", async () => {
    const legacy = workspace();
    await legacy.run("deck.jpg", false);
    expect(canAcceptHazardPhotoCandidate(legacy.state.candidates[0])).toBe(true);
    const latch = deferred();
    const normal = resolveEvidence.getMockImplementation()!;
    resolveEvidence.mockImplementationOnce(async input => { await latch.promise; return normal(input); });
    const ui = workspace();
    const work = ui.run("deck.jpg", true);
    try {
      await vi.waitFor(() => expect(ui.state.candidates[0]?.harness?.status).toBe("pending"));
      const candidate = ui.state.candidates[0];
      expect(photoEvidenceLabel(candidate)).toBe("근거 확인 중");
      expect(canAcceptHazardPhotoCandidate(candidate)).toBe(false);
      expect(ui.state.counts.excludedCandidateCount).toBe(1);
      expect(JSON.stringify(ui.state)).not.toMatch(/보호덮개 설치 필요|산업안전보건법/);
      expect(buildAcceptedHazardPhotoAppendix({
        candidates: [candidate], acceptedCandidateKeys: [buildHazardPhotoCandidateKey(candidate)]
      })).toBe("");
    } finally { latch.resolve(); await work; }
    expect(ui.state).toEqual(legacy.state);
  });

  it("retains the blocked candidate and masks the reason on a failed lookup", async () => {
    resolveEvidence.mockRejectedValueOnce(new Error("private host"));
    const ui = workspace();
    await ui.run("failed.jpg", true);
    expect(ui.state.candidates).toHaveLength(1);
    expect(ui.state.message).toContain("근거 확인 실패");
    expect(JSON.stringify(ui.state)).not.toContain("private host");
    expect(canAcceptHazardPhotoCandidate(ui.state.candidates[0])).toBe(false);
  });

  it("shows insufficient evidence separately from a lookup failure", async () => {
    resolveEvidence.mockImplementationOnce(async ({ candidates }) => candidates.map(c => ({
      candidateId: c.id, status: "insufficient", confirmedAt: null, errorMessage: "insufficient",
      evidence: [], confirmedControls: []
    })));
    const ui = workspace();
    await ui.run("insufficient.jpg", true);
    expect(photoEvidenceLabel(ui.state.candidates[0])).toBe("근거 부족");
    expect(canAcceptHazardPhotoCandidate(ui.state.candidates[0])).toBe(false);
  });

  it("keeps the confirmed sibling actionable when a candidate lookup fails", async () => {
    const normal = resolveEvidence.getMockImplementation()!;
    resolveEvidence.mockImplementationOnce(async input => {
      const [confirmed, second] = await normal(input);
      return [confirmed, { ...second, status: "insufficient", lookupFailed: true, evidence: [],
        confirmedControls: [], confirmedAt: null, errorMessage: "private lookup error" }];
    });
    const ui = workspace();
    await ui.run("mixed.jpg", true);
    expect(ui.state.candidates.map(photoEvidenceLabel)).toEqual(["근거 확정", "근거 확인 실패"]);
    expect(ui.state.candidates.map(canAcceptHazardPhotoCandidate)).toEqual([true, false]);
    expect(ui.state.counts).toMatchObject({ harnessConfirmed: 1, harnessInsufficient: 1 });
  });

  it("marks an unsuccessful catalog response as failed even when it resolves normally", async () => {
    const actual = await vi.importActual<typeof import("@/lib/photo-vision-analysis")>("@/lib/photo-vision-analysis");
    resolveEvidence.mockImplementationOnce(actual.createSafeClawDbMcpHazardResolver().resolve);
    const search = vi.spyOn(catalog, "searchSafetyReferences").mockResolvedValue({
      ok: false, configured: true, query: "발판", count: 0, items: [], retrievalMode: "rest-ilike",
      vectorSearch: { enabled: false, attempted: false, ok: false, reason: "disabled", count: 0, model: "", message: "" },
      message: "private catalog failure"
    });
    try {
      const ui = workspace();
      await ui.run("catalog.jpg", true);
      expect(search).toHaveBeenCalledTimes(3);
      expect(photoEvidenceLabel(ui.state.candidates[0])).toBe("근거 확인 실패");
      expect(JSON.stringify(ui.state)).not.toContain("private catalog failure");
    } finally { search.mockRestore(); }
  });

  it("retains the preview on timeout even when the resolver ignores abort", async () => {
    const timeout = new AbortController();
    const original = AbortSignal.timeout;
    const timer = vi.spyOn(AbortSignal, "timeout").mockImplementation(ms =>
      ms > 50_000 ? timeout.signal : original(ms));
    const latch = deferred();
    let signal: AbortSignal | undefined;
    resolveEvidence.mockImplementationOnce(async input => {
      signal = input.signal;
      await latch.promise;
      return [];
    });
    const ui = workspace();
    const work = ui.run("timeout.jpg", true);
    try {
      await vi.waitFor(() => expect(ui.state.summary).toBe("timeout.jpg"));
      timeout.abort();
      await work;
      expect(signal?.aborted).toBe(true);
      expect(ui.state.candidates).toHaveLength(1);
      expect(photoEvidenceLabel(ui.state.candidates[0])).toBe("근거 확인 실패");
      expect(canAcceptHazardPhotoCandidate(ui.state.candidates[0])).toBe(false);
    } finally { timer.mockRestore(); latch.resolve(); await work; }
  });

  it("keeps every admission slot until the pending evidence work finishes", async () => {
    // 시험은 한 회원으로 모든 자리를 채운다. 1인 하루 장수 한도가 먼저 걸리지 않게 이 시험에서만 넓힌다.
    vi.stubEnv("SAFECLAW_PHOTO_DAILY_PER_USER", "1000");
    const latch = deferred();
    const normal = resolveEvidence.getMockImplementation()!;
    resolveEvidence.mockImplementation(async input => { await latch.promise; return normal(input); });
    const names = Array.from({ length: PUBLIC_PHOTO_ANALYSIS_ADMISSION_POLICY.concurrency }, (_, index) => `slot-${index + 1}.jpg`);
    const holders = names.map(() => workspace());
    const active = holders.map((holder, index) => holder.run(names[index], true));
    try {
      await vi.waitFor(() => expect(holders.map(holder => holder.state.summary)).toEqual(names), { timeout: 10_000 });
      const overflow = workspace();
      await overflow.run("overflow.jpg", true);
      expect(overflow.state.status).toBe("failed");
      expect(resolveEvidence).toHaveBeenCalledTimes(names.length);
    } finally { latch.resolve(); await Promise.all(active); }
    const next = workspace();
    await next.run("next.jpg", true);
    vi.unstubAllEnvs();
    expect(canAcceptHazardPhotoCandidate(next.state.candidates[0])).toBe(true);
  }, 20_000);

  it("cancels old evidence and ignores its late completion after replacement", async () => {
    const latch = deferred();
    let signal: AbortSignal | undefined;
    const normal = resolveEvidence.getMockImplementation()!;
    resolveEvidence.mockImplementationOnce(async input => {
      signal = input.signal;
      await latch.promise;
      return normal(input);
    });
    const ui = workspace();
    const old = ui.run("old.jpg", true);
    try {
      await vi.waitFor(() => expect(ui.state.summary).toBe("old.jpg"));
      await ui.run("new.jpg", true);
      expect(signal?.aborted).toBe(true);
    } finally { latch.resolve(); await old; }
    expect(ui.state.summary).toBe("new.jpg");
    expect(canAcceptHazardPhotoCandidate(ui.state.candidates[0])).toBe(true);
  });
});

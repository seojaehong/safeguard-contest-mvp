import { describe, expect, it, vi } from "vitest";

import {
  createEmptyInputHazardPhotoAnalysis,
  runInputHazardPhotoAnalysis,
  type InputHazardPhotoAnalysisState
} from "@/lib/operation-improvements";
import { createLatestOnlyRequestGate } from "@/lib/request-version-guard";

describe("command center request lifecycle", () => {
  it("shows photo size guidance for a plain-text platform 413", async () => {
    const store = createHarnessStore();
    await runInputHazardPhotoAnalysis({
      ...store, question: "", photos: [createPhoto("site.jpg")],
      readAccessToken: async () => "token",
      fetchAnalysis: async () => new Response("FUNCTION_PAYLOAD_TOO_LARGE", { status: 413 }),
      mapCandidate: candidate => ({ ...candidate, source: "vision" as const })
    });
    expect(store.state.status).toBe("failed");
    expect(store.state.message).toContain("사진 용량 초과");
    expect(store.uiMessage).toBe(store.state.message);
  });

  it("sends only photos that fit and names each skipped photo in the partial result", async () => {
    const store = createHarnessStore();
    const photos = [3_000_000, 1_500_000, 200_000].map((size, i) => ({
      name: `현장-${i}.jpg`, file: new File([new Uint8Array(size)], `현장-${i}.jpg`, { type: "image/jpeg" })
    }));
    const sent: string[] = [];
    await runInputHazardPhotoAnalysis({
      ...store, question: "현장", photos, readAccessToken: async () => "token",
      fetchAnalysis: async ({ formData }) => {
        sent.push(...formData.getAll("photos").map(value => (value as File).name));
        expect((await new Response(formData).arrayBuffer()).byteLength).toBeLessThan(4_500_000);
        return createJsonResponse(buildWorkspaceAnalysisPayload({ message: "완료", photoNames: sent, candidateLabel: "발판" }));
      },
      mapCandidate: candidate => ({ ...candidate, source: "vision" as const })
    });
    expect(sent).toEqual(["현장-0.jpg", "현장-2.jpg"]);
    expect(store.state.status).toBe("partial");
    expect(store.state.failures.map(f => f.name)).toEqual(["현장-1.jpg"]);
    expect(store.state.counts).toMatchObject({ submitted: 3, rejected: 1, analyzed: 2 });
    expect(store.uiMessage).toContain("일부");
  });

  it("does not post a multipart request when no fallback original fits", async () => {
    const store = createHarnessStore();
    const file = new File([new Uint8Array(4_500_000)], "site.heic");
    const fetchAnalysis = vi.fn();
    await runInputHazardPhotoAnalysis({
      ...store, question: "", photos: [{ name: file.name, file }], fetchAnalysis,
      readAccessToken: async () => "token", mapCandidate: c => ({ ...c, source: "vision" as const })
    });
    expect(fetchAnalysis).not.toHaveBeenCalled();
    expect(store.uiMessage).toContain("사진 용량 초과");
  });

  it("aborts the previous photo-analysis request when a newer 1-10 photo set starts", () => {
    const gate = createLatestOnlyRequestGate();

    const first = gate.begin();
    const second = gate.begin();

    expect(first.signal.aborted).toBe(true);
    expect(gate.isCurrent(first.requestId)).toBe(false);
    expect(second.signal.aborted).toBe(false);
    expect(gate.isCurrent(second.requestId)).toBe(true);
  });

  it("does not let a stale request finish clear the latest request guard", () => {
    const gate = createLatestOnlyRequestGate();

    const first = gate.begin();
    const second = gate.begin();
    gate.finish(first.requestId);

    expect(gate.isCurrent(second.requestId)).toBe(true);
    gate.finish(second.requestId);
    expect(gate.isCurrent(second.requestId)).toBe(false);
  });

  it("ignores a stale response after a newer 10-photo analysis resolves first", async () => {
    const photosOne = [createPhoto("single-scaffold.jpg")];
    const photosTen = Array.from({ length: 10 }, (_, index) => createPhoto(`deck-zone-${index + 1}.jpg`));
    const firstResponse = createDeferred<ResponseLike>();
    const secondResponse = createDeferred<ResponseLike>();
    const fetchAnalysis = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
      return fetchAnalysis.mock.calls.length === 1
        ? firstResponse.promise
        : secondResponse.promise;
    });
    const store = createHarnessStore();

    const firstRun = runInputHazardPhotoAnalysis({
      question: "비계 작업 점검",
      photos: photosOne,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: async () => "token-alpha",
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    await Promise.resolve();

    const secondRun = runInputHazardPhotoAnalysis({
      question: "비계 작업 점검",
      photos: photosTen,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: async () => "token-beta",
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    secondResponse.resolve(createJsonResponse(buildWorkspaceAnalysisPayload({
      message: "10장 사진에서 최신 후보를 찾았습니다.",
      photoNames: photosTen.map((photo) => photo.name),
      candidateLabel: "최신 10장 후보"
    })));
    await secondRun;

    expect(store.state.candidates).toHaveLength(1);
    expect(store.state.candidates[0]?.label).toBe("최신 10장 후보");
    expect(store.uiMessage).toContain("위험요인 후보를 도출");

    firstResponse.resolve(createJsonResponse(buildWorkspaceAnalysisPayload({
      message: "오래된 1장 응답입니다.",
      photoNames: photosOne.map((photo) => photo.name),
      candidateLabel: "오래된 1장 후보"
    })));
    await firstRun;

    expect(store.state.candidates).toHaveLength(1);
    expect(store.state.candidates[0]?.label).toBe("최신 10장 후보");
    expect(store.state.message).toBe("10장 사진에서 최신 후보를 찾았습니다.");
    expect(store.uiMessage).toContain("위험요인 후보를 도출");
  });

  it("ignores a stale token wait so the aborted 1-photo analysis never fetches or rewrites the newer 10-photo state", async () => {
    const photosOne = [createPhoto("single-signal.jpg")];
    const photosTen = Array.from({ length: 10 }, (_, index) => createPhoto(`line-check-${index + 1}.jpg`));
    const firstToken = createDeferred<string | null>();
    const secondResponse = createDeferred<ResponseLike>();
    const store = createHarnessStore();
    const fetchAnalysis = vi.fn(async () => secondResponse.promise);

    const firstRun = runInputHazardPhotoAnalysis({
      question: "통로 점검",
      photos: photosOne,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: () => firstToken.promise,
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    await Promise.resolve();

    const secondRun = runInputHazardPhotoAnalysis({
      question: "통로 점검",
      photos: photosTen,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: async () => "token-latest",
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    secondResponse.resolve(createJsonResponse(buildWorkspaceAnalysisPayload({
      message: "최신 10장 통로 분석 완료",
      photoNames: photosTen.map((photo) => photo.name),
      candidateLabel: "통로 최신 후보"
    })));
    await secondRun;

    firstToken.resolve("token-stale");
    await firstRun;

    expect(fetchAnalysis).toHaveBeenCalledTimes(1);
    expect(store.state.candidates[0]?.label).toBe("통로 최신 후보");
    expect(store.state.message).toBe("최신 10장 통로 분석 완료");
  });

  it("ignores a stale error and stale finally while the newer 10-photo request keeps loading and then succeeds", async () => {
    const photosOne = [createPhoto("single-forklift.jpg")];
    const photosTen = Array.from({ length: 10 }, (_, index) => createPhoto(`forklift-lane-${index + 1}.jpg`));
    const firstResponse = createDeferred<ResponseLike>();
    const secondResponse = createDeferred<ResponseLike>();
    const store = createHarnessStore();
    const fetchAnalysis = vi.fn(async () => {
      return fetchAnalysis.mock.calls.length === 1
        ? firstResponse.promise
        : secondResponse.promise;
    });

    const firstRun = runInputHazardPhotoAnalysis({
      question: "지게차 동선 점검",
      photos: photosOne,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: async () => "token-old",
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    await Promise.resolve();

    const secondRun = runInputHazardPhotoAnalysis({
      question: "지게차 동선 점검",
      photos: photosTen,
      requestGate: store.requestGate,
      clearCandidateDecisions: store.clearCandidateDecisions,
      setAnalysis: store.setAnalysis,
      setMessage: store.setMessage,
      readAccessToken: async () => "token-new",
      fetchAnalysis,
      mapCandidate: (candidate) => ({ ...candidate, source: "vision" })
    });

    expect(store.state.status).toBe("analyzing");

    firstResponse.reject(new Error("stale provider failure"));
    await firstRun;

    expect(store.state.status).toBe("analyzing");
    expect(store.state.candidates).toHaveLength(0);
    expect(store.uiMessage).toBe("");

    secondResponse.resolve(createJsonResponse(buildWorkspaceAnalysisPayload({
      message: "최신 지게차 동선 후보 확정",
      photoNames: photosTen.map((photo) => photo.name),
      candidateLabel: "지게차 최신 후보"
    })));
    await secondRun;

    expect(store.state.status).toBe("analyzed");
    expect(store.state.candidates[0]?.label).toBe("지게차 최신 후보");
    expect(store.state.message).toBe("최신 지게차 동선 후보 확정");
    expect(store.uiMessage).toContain("위험요인 후보를 도출");
  });
});

type ResponseLike = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

type VisionCandidate = {
  label: string;
  detail: string;
  source: "vision";
  severity?: "high" | "medium" | "low" | "review";
  evidence?: string;
  reflectedDocuments?: readonly string[];
  sourcePhotoNames?: readonly string[];
};

function createPhoto(name: string): { name: string; file: File } {
  return {
    name,
    file: new File(["image"], name, { type: "image/jpeg" })
  };
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((innerResolve, innerReject) => {
    resolve = innerResolve;
    reject = innerReject;
  });
  return { promise, resolve, reject };
}

function createJsonResponse(body: unknown, status = 200): ResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}

function buildWorkspaceAnalysisPayload(input: {
  message: string;
  photoNames: string[];
  candidateLabel: string;
}) {
  return {
    ok: true,
    message: input.message,
    analysis: {
      status: "analyzed",
      provider: "openai",
      providerMode: "live",
      model: "gpt-4.1-mini",
      providerResponses: [{
        photoId: input.photoNames[0] || "photo-1",
        responseId: `resp-${input.candidateLabel}`,
        model: "gpt-4.1-mini",
        createdAt: Date.now()
      }],
      summary: `${input.candidateLabel} 요약`,
      ocrText: "",
      siteSignals: input.photoNames,
      candidates: [{
        label: input.candidateLabel,
        detail: `${input.candidateLabel} 상세`,
        severity: "review",
        sourcePhotoNames: input.photoNames
      }],
      counts: {
        submitted: input.photoNames.length,
        analyzed: input.photoNames.length,
        rejected: 0,
        failed: 0,
        unconfigured: 0,
        candidates: 1,
        harnessConfirmed: 0,
        harnessInsufficient: 0
      },
      images: []
    }
  };
}

function createHarnessStore() {
  const requestGate = createLatestOnlyRequestGate();
  const store = {
    state: createEmptyInputHazardPhotoAnalysis<VisionCandidate>(),
    uiMessage: "",
    clears: 0
  };

  return {
    requestGate,
    get state() {
      return store.state;
    },
    get uiMessage() {
      return store.uiMessage;
    },
    clearCandidateDecisions() {
      store.clears += 1;
    },
    setAnalysis(update: InputHazardPhotoAnalysisState<VisionCandidate> | ((current: InputHazardPhotoAnalysisState<VisionCandidate>) => InputHazardPhotoAnalysisState<VisionCandidate>)) {
      store.state = typeof update === "function"
        ? update(store.state)
        : update;
    },
    setMessage(message: string) {
      store.uiMessage = message;
    }
  };
}

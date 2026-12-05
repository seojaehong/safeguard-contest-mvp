import { afterEach, describe, expect, it, vi } from "vitest";

import { HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA } from "@/lib/photo-vision-analysis-policy";
import { publicPhotoAnalysis } from "@/lib/photo-vision-public";
import {
  analyzeHazardPhotos,
  analyzeImprovementPhotos,
  buildHazardPhotoVisionPrompt,
  createOpenAiHazardPhotoVisionProvider,
  parseHazardPhotoVisionOutput
} from "@/lib/photo-vision-analysis";

// 261204 사진 위험요인 1차 측정(eval_photo_v1)에서 운영 모델(gpt-4.1-mini)이 낸 응답 모양을 합성 값으로 옮겼다.
// ① siteSignals 를 배열이 아니라 쉼표로 이은 문자열 하나로 보냈다(50장 중 50장) → 「siteSignals must be an array」로 사진 전체 거부.
// ② 후보 하나의 inference 가 「현장 점검 필요」로 끝났다 → 통제 표현 정규식에 걸려 정상 후보까지 사진 전체 거부(10장).

const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).buffer as ArrayBuffer;

function jpeg(name: string): File {
  return new File([JPEG_BYTES], name, { type: "image/jpeg" });
}

const STRING_SITE_SIGNALS_OUTPUT = `\`\`\`json
{
  "summary": "실험실 안에 파란 뚜껑 금속 용기 두 개와 호스가 보입니다.",
  "observations": [
    { "kind": "visual", "text": "파란 뚜껑이 달린 금속 용기 두 개가 바닥에 놓여 있습니다." }
  ],
  "candidates": [
    {
      "label": "저온 액체 용기 취급 시 접촉 위험 가능성",
      "observation": "파란 뚜껑이 달린 금속 용기 두 개가 바닥에 놓여 있습니다.",
      "inference": "용기 내용물 취급 중 피부 접촉 가능성이 있어 현장 확인 필요"
    }
  ],
  "ocrText": "",
  "siteSignals": "세포배양실, 실험실, 금속 용기, 호스"
}
\`\`\``;

function mixedCandidatesOutput(overrides: { second?: Record<string, string> } = {}) {
  return JSON.stringify({
    summary: "기기실에 압력계가 달린 스테인리스 기기와 플라스틱 용기가 보입니다.",
    observations: [
      { kind: "visual", text: "스테인리스 기기 상단에 압력계와 손잡이가 있습니다." },
      { kind: "visual", text: "기기 옆 플라스틱 용기 두 개가 호스로 이어져 있습니다." }
    ],
    candidates: [
      {
        label: "압력 기기 내부 압력 상승 위험 가능성",
        observation: "스테인리스 기기 상단에 압력계와 손잡이가 있습니다.",
        inference: "내부 압력이 오를 경우 파열 위험 가능성이 있어 현장 확인 필요."
      },
      {
        label: "호스 연결부 화학물질 누출 위험 가능성",
        observation: "기기 옆 플라스틱 용기 두 개가 호스로 이어져 있습니다.",
        inference: "연결 부위 누출 가능성이 있어 현장 점검 필요.",
        ...overrides.second
      },
      {
        label: "기기 주변 바닥 미끄러짐 위험 가능성",
        observation: "기기 둘레 바닥에 노란색·검은색 테이프가 붙어 있습니다.",
        inference: "바닥이 젖을 경우 미끄러짐 가능성이 있어 현장 확인 필요."
      }
    ],
    ocrText: "",
    siteSignals: ["기기실", "압력계", "호스"]
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("사진 위험요인 모델 출력 형식 (261204 1차 측정 결함)", () => {
  it("쉼표로 이은 siteSignals 문자열 하나를 현장 명사 배열로 받는다", () => {
    const parsed = parseHazardPhotoVisionOutput(STRING_SITE_SIGNALS_OUTPUT, {
      model: "gpt-4.1-mini",
      photoNames: ["lab.jpg"]
    });

    expect(parsed.errorMessage).toBeUndefined();
    expect(parsed.status).toBe("analyzed");
    expect(parsed.siteSignals).toEqual(["세포배양실", "실험실", "금속 용기", "호스"]);
    expect(parsed.candidates).toHaveLength(1);
  });

  it("문자열로 온 siteSignals 안의 통제 표현은 여전히 사진 전체를 거부한다", () => {
    const parsed = parseHazardPhotoVisionOutput(
      STRING_SITE_SIGNALS_OUTPUT.replace("세포배양실, 실험실, 금속 용기, 호스", "실험실, 보호구 착용 필요"),
      { model: "gpt-4.1-mini", photoNames: ["lab.jpg"] }
    );

    expect(parsed.status).toBe("failed");
    expect(parsed.errorMessage).toContain("candidate-only");
  });

  it("「점검 필요」가 든 후보만 빼고 나머지 후보는 살린다", () => {
    const parsed = parseHazardPhotoVisionOutput(mixedCandidatesOutput(), {
      model: "gpt-4.1-mini",
      photoNames: ["device.jpg"]
    });

    expect(parsed.errorMessage).toBeUndefined();
    expect(parsed.status).toBe("analyzed");
    expect(parsed.candidates.map((candidate) => candidate.label)).toEqual([
      "압력 기기 내부 압력 상승 위험 가능성",
      "기기 주변 바닥 미끄러짐 위험 가능성"
    ]);
    expect(parsed.candidates.map((candidate) => candidate.id)).toEqual(["candidate-1", "candidate-2"]);
    expect(parsed.excludedCandidateCount).toBe(1);
  });

  it("법적 근거를 주장하는 후보도 그 후보만 뺀다", () => {
    const parsed = parseHazardPhotoVisionOutput(mixedCandidatesOutput({
      second: {
        inference: "산업안전보건법 기준 위반 가능성이 있어 현장 확인 필요.",
        label: "호스 연결부 누출 위험 가능성"
      }
    }), { model: "gpt-4.1-mini", photoNames: ["device.jpg"] });

    expect(parsed.status).toBe("analyzed");
    expect(parsed.candidates).toHaveLength(2);
    expect(parsed.candidates.some((candidate) => candidate.inference.includes("산업안전보건법"))).toBe(false);
    expect(parsed.excludedCandidateCount).toBe(1);
  });

  it("후보가 전부 통제 표현에 걸리면 사진은 여전히 실패한다", () => {
    const parsed = parseHazardPhotoVisionOutput(JSON.stringify({
      summary: "작업대 위에 시약병이 보입니다.",
      observations: [{ kind: "visual", text: "작업대 위에 시약병 세 개가 있습니다." }],
      candidates: [
        {
          label: "시약병 전도 위험 가능성",
          observation: "작업대 위에 시약병 세 개가 있습니다.",
          inference: "전도 가능성이 있어 정기 점검이 필요."
        },
        {
          label: "시약 노출 위험 가능성",
          observation: "작업대 위에 시약병 세 개가 있습니다.",
          inference: "보호장갑 착용 필요."
        }
      ],
      ocrText: "",
      siteSignals: ["작업대"]
    }), { model: "gpt-4.1-mini", photoNames: ["bench.jpg"] });

    expect(parsed.status).toBe("failed");
    expect(parsed.candidates).toEqual([]);
    expect(parsed.errorMessage).toContain("candidate-only");
  });

  it("사진별 결과에 뺀 후보 수를 남기고 나머지 후보를 화면 후보로 넘긴다", async () => {
    const provider = {
      name: "contract-stub",
      model: "vision-contract-v1",
      mode: "mock" as const,
      analyze: vi.fn(async () => mixedCandidatesOutput())
    };

    const analysis = await analyzeHazardPhotos({
      question: "기기실 압력 기기 작업",
      photos: [jpeg("device.jpg")]
    }, { provider, harness: null });

    expect(analysis.status).toBe("analyzed");
    expect(analysis.counts.candidates).toBe(2);
    expect(analysis.images[0]).toMatchObject({ status: "analyzed", excludedCandidateCount: 1, error: null });
    expect(analysis.candidates.map((candidate) => candidate.id)).toEqual([
      "photo-1-candidate-1",
      "photo-1-candidate-2"
    ]);
  });

  it("OpenAI 위험요인 요청에 strict JSON 스키마로 응답 형식을 건다", async () => {
    let requestBody: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({
        id: "resp_schema",
        model: "gpt-4.1-mini-2025-04-14",
        output_text: mixedCandidatesOutput()
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const provider = createOpenAiHazardPhotoVisionProvider({
      OPENAI_API_KEY: "sk-contract",
      OPENAI_VISION_MODEL: "gpt-4.1-mini"
    });
    if (!provider) throw new Error("Expected configured provider");

    const analysis = await analyzeHazardPhotos({
      question: "기기실 압력 기기 작업",
      photos: [jpeg("device.jpg")]
    }, { provider, harness: null });

    expect(analysis.status).toBe("analyzed");
    expect(requestBody.text).toEqual({
      format: {
        type: "json_schema",
        name: "hazard_photo_candidates",
        strict: true,
        schema: HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA
      }
    });
  });

  it("응답 스키마는 strict 규칙(모든 객체 additionalProperties:false, 모든 속성 required)을 지킨다", () => {
    type SchemaNode = {
      type?: string;
      properties?: Record<string, SchemaNode>;
      required?: string[];
      additionalProperties?: boolean;
      items?: SchemaNode;
    };
    const objects: SchemaNode[] = [];
    const walk = (node: SchemaNode) => {
      if (node.type === "object") objects.push(node);
      Object.values(node.properties ?? {}).forEach(walk);
      if (node.items) walk(node.items);
    };
    walk(HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA as SchemaNode);

    expect(objects).toHaveLength(3);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required ?? [])].sort()).toEqual(Object.keys(node.properties ?? {}).sort());
    }
    const root = HAZARD_PHOTO_MODEL_OUTPUT_SCHEMA as SchemaNode;
    expect(Object.keys(root.properties ?? {}).sort()).toEqual(
      ["candidates", "observations", "ocrText", "siteSignals", "summary"]
    );
    expect(Object.keys(root.properties?.candidates?.items?.properties ?? {}).sort()).toEqual(
      ["inference", "label", "observation"]
    );
    expect(root.properties?.siteSignals).toEqual({ type: "array", items: { type: "string" } });
  });

  it("전후 개선 사진 요청에는 위험요인 응답 스키마를 걸지 않는다", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-contract");
    let requestBody: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({
        id: "resp_improvement",
        output_text: JSON.stringify({
          summary: "개선 전후 사진입니다.",
          detectedHazards: [],
          observedImprovement: "난간이 보입니다.",
          ocrText: "",
          reflectedDocuments: []
        })
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));

    await analyzeImprovementPhotos({
      taskLabel: "외벽 도장",
      hazardLabel: "추락",
      reflectedDocuments: ["위험성평가표"],
      beforePhoto: jpeg("before.jpg"),
      afterPhoto: jpeg("after.jpg")
    });

    expect(requestBody.model).toBeTruthy();
    expect(requestBody).not.toHaveProperty("text");
  });

  it("지시문이 필드 형식과 「현장 확인 필요」 문형을 분명히 적는다", () => {
    const prompt = buildHazardPhotoVisionPrompt({ question: "실험실 작업", photoNames: ["lab.jpg"] });

    expect(prompt).toContain("siteSignals는 문자열 배열");
    expect(prompt).toContain("kind는 observations의 각 객체에서만");
    expect(prompt).toContain("「현장 확인 필요」");
    expect(prompt).toContain("「점검 필요」");
  });
});

// 261204 코드 리뷰 지적: 쉼표에 걸친 통제 문구, label·observation 위반, 뺀 후보 문구의 유출.
describe("사진 위험요인 후보 제외 경계 (261204 리뷰)", () => {
  it("쉼표에 걸친 통제 문구는 나누기 전에 문자열 전체로 거부한다", () => {
    const parsed = parseHazardPhotoVisionOutput(
      STRING_SITE_SIGNALS_OUTPUT.replace("세포배양실, 실험실, 금속 용기, 호스", "실험실, 난간 설치, 즉시 필요"),
      { model: "gpt-4.1-mini", photoNames: ["lab.jpg"] }
    );

    expect(parsed.status).toBe("failed");
    expect(parsed.errorMessage).toContain("candidate-only");
  });

  it("label 에 통제 표현이 든 후보도 그 후보만 뺀다", () => {
    const parsed = parseHazardPhotoVisionOutput(mixedCandidatesOutput({
      second: { label: "호스 연결부 보호덮개 설치 필요", inference: "연결부에 틈이 보입니다." }
    }), { model: "gpt-4.1-mini", photoNames: ["device.jpg"] });

    expect(parsed.status).toBe("analyzed");
    expect(parsed.excludedCandidateCount).toBe(1);
    expect(parsed.candidates.map((candidate) => candidate.label)).not.toContain("호스 연결부 보호덮개 설치 필요");
  });

  it("observation 에 법적 근거 주장이 든 후보도 그 후보만 뺀다", () => {
    const parsed = parseHazardPhotoVisionOutput(mixedCandidatesOutput({
      second: {
        observation: "산업안전보건법상 표시 대상인 용기 두 개가 호스로 이어져 있습니다.",
        inference: "연결 부위 누출 가능성이 있어 현장 확인 필요."
      }
    }), { model: "gpt-4.1-mini", photoNames: ["device.jpg"] });

    expect(parsed.status).toBe("analyzed");
    expect(parsed.excludedCandidateCount).toBe(1);
    expect(parsed.candidates).toHaveLength(2);
  });

  it("뺀 후보의 라벨·추론 문구는 분석 결과 어디에도 남지 않는다", async () => {
    const provider = {
      name: "contract-stub",
      model: "vision-contract-v1",
      mode: "mock" as const,
      analyze: vi.fn(async () => mixedCandidatesOutput())
    };

    const analysis = await analyzeHazardPhotos({
      question: "기기실 압력 기기 작업",
      photos: [jpeg("device.jpg")]
    }, { provider, harness: null });
    const serialized = JSON.stringify(analysis);

    expect(analysis.images[0]).toMatchObject({ excludedCandidateCount: 1 });
    expect(serialized).not.toContain("호스 연결부 화학물질 누출 위험 가능성");
    expect(serialized).not.toContain("현장 점검 필요");
  });
});

describe("G4 photo output", () => {
  const candidate = { label: "바닥 단차", observation: "바닥에 턱이 보입니다.", inference: "넘어질 가능성" };
  const fixture = {
    summary: "바닥에 턱이 보입니다.", observations: [{ kind: "visual", text: "단차" }],
    candidates: [candidate], ocrText: "", siteSignals: ["통로"]
  };
  const parse = (fields: Record<string, unknown>) => parseHazardPhotoVisionOutput(
    JSON.stringify({ ...fixture, ...fields }), { model: "fixture", photoNames: ["floor.jpg"] });

  it("distinguishes all exclusions from malformed output in public results and logs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const analysis = await analyzeHazardPhotos({ question: "", photos: [jpeg("floor.jpg"), jpeg("invalid.jpg")] }, {
        harness: null, provider: { name: "fixture", model: "fixture", mode: "mock", analyze: async ({ photo }) =>
          photo.name === "invalid.jpg" ? "{}" : JSON.stringify({ ...fixture, candidates: [
            { ...candidate, label: "난간 설치 필요" }, { ...candidate, inference: "법적 근거" }
          ] }) }
      });
      expect(publicPhotoAnalysis(analysis).images).toMatchObject([
        { status: "failed", excludedCandidateCount: 2, error: { code: "all_candidates_excluded", message: "사진에서 확정할 후보 없음" } },
        { status: "failed", excludedCandidateCount: 0, error: { code: "invalid_model_output" } }
      ]);
      const lines = warn.mock.calls.flat().join("\n");
      expect(lines).toMatch(/all_candidates_excluded.*candidates\[0\]\.label.*candidates\[1\]\.inference/);
      expect(warn.mock.calls.filter(([line]) => String(line).includes("invalid_model_output"))).toEqual([
        ['[photo-vision] invalid_model_output {"stage":"schema","rule":"expected_array","path":"observations"}']
      ]);
      expect(lines).not.toMatch(/invalid\.jpg|floor\.jpg/);
    } finally { warn.mockRestore(); }
  });

  it("masks policy-sensitive OCR in both output fields and preserves neutral signs", () => {
    const fields = { ocrText: "보호구 착용\n필요", observations: [
      { kind: "ocr", text: "보호구 착용\n필요" }, { kind: "ocr", text: "통로 A" }
    ] };
    const parsed = parse(fields);
    expect(parsed.status).toBe("analyzed");
    expect(parsed.ocrText).not.toContain("착용");
    expect(parsed.observations[0].text).not.toContain("착용");
    expect(parsed.observations[1].text).toBe("통로 A");
    expect(parse({ ocrText: "통로 A" }).ocrText).toBe("통로 A");
  });

  it.each([
    { summary: "제４２조" }, { summary: "설 치 필 요" },
    { observations: [{ kind: "visual", text: "설\u200b치\n필요" }] },
    { siteSignals: "난간 설치\r\n필요" }, { siteSignals: ["난간 설치 즉시 필요"] },
    { candidates: [{ ...candidate, label: "ｍｕｓｔ" }] }
  ])("checks normalized evidence and split items %#", (fields) => {
    expect(parse(fields).status).toBe("failed");
  });

  const visual = (text: string) => ({ kind: "visual", text });
  const ocr = { kind: "ocr", text: "표지 A" };
  it.each([
    { name: "original signal pair", fields: { siteSignals: ["난간 설치", "필요"] }, kept: { siteSignals: [] }, removed: 2 },
    { name: "original visual pair", fields: { observations: [visual("난간 설치"), visual("필요")] },
      kept: { observations: [] }, removed: 2 },
    { name: "ordinary signals", fields: { siteSignals: ["안전난간 설치됨", "추가 확인 필요", "압력계"] },
      kept: { siteSignals: ["압력계"] }, removed: 2 },
    { name: "ordinary visual observations", fields: { observations: [ocr, visual("안전난간 설치됨"), visual("추가 확인 필요"), visual("압력계")] },
      kept: { observations: [ocr, visual("압력계")] }, removed: 2 },
    { name: "split control claim", fields: { siteSignals: ["난간 설치", "즉시 필요"] }, kept: { siteSignals: [] }, removed: 2 },
    { name: "three-item span", fields: { siteSignals: ["통로", "난간 설치", "현장", "필요", "압력계"] },
      kept: { siteSignals: ["통로", "압력계"] }, removed: 3 },
    { name: "overlapping pairs across both fields", fields: {
      siteSignals: ["난간 설치", "필요, 점검", "필요"], observations: [visual("난간 설치"), ocr, visual("필요")]
    }, kept: { siteSignals: [], observations: [ocr] }, removed: 5 },
    { name: "newly adjacent fragments", fields: { siteSignals: ["법", "난간 설치", "즉시 필요", "령", "압력계"] },
      kept: { siteSignals: ["압력계"] }, removed: 4 }
  ])("drops only cross-item evidence and warns once: $name", ({ fields, kept, removed }) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const parsed = parse(fields);
      expect(parsed.status).toBe("analyzed");
      expect(parsed.candidates).toHaveLength(1);
      if (kept.siteSignals) expect(parsed.siteSignals).toEqual(kept.siteSignals);
      if (kept.observations) expect(parsed.observations).toEqual(kept.observations);
      expect(warn.mock.calls).toEqual([[`[photo-vision] Dropped split evidence {"removed":${removed}}`]]);
    } finally { warn.mockRestore(); }
  });

  it("rejects a control claim in the complete comma-delimited string", () => {
    const signals = Array.from({ length: 12 }, (_, index) => `표지 ${index}`);
    for (const prefix of ["", signals.join(", ") + ", "]) {
      const parsed = parse({ siteSignals: prefix + "난간 설치, 즉시 필요" });
      expect(parsed.status).toBe("failed");
      expect(parsed.errorMessage).toContain("candidate-only");
    }
  });

  it("keeps twelve site signals and warns once for overflow", async () => {
    const signals = Array.from({ length: 13 }, (_, i) => `표지 ${i + 1}`);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const analysis = await analyzeHazardPhotos({ question: "", photos: [jpeg("floor.jpg")] }, {
        harness: null, provider: { name: "fixture", model: "fixture", mode: "mock",
          analyze: async () => JSON.stringify({ ...fixture, siteSignals: signals }) }
      });
      expect(analysis.status).toBe("analyzed");
      expect(analysis.siteSignals).toEqual(signals.slice(0, 12));
      expect(warn.mock.calls.flat().filter(line => /siteSignals/.test(String(line)))).toHaveLength(1);
      expect(parse({ siteSignals: signals.slice(0, 12) }).siteSignals).toHaveLength(12);
    } finally { warn.mockRestore(); }
  });
});

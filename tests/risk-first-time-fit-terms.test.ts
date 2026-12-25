// 검수에서 고친 문장이 라이브러리 개념의 원인물·작업·재해 낱말과 어긋날 때, 그 짝에만 낱말을 바꿔 질문 문구를 맞춘다.
// 바꾼 짝은 같은 개념을 쓰는 다른 공정과 한 질문으로 묶이지 않는다(「없어요」 한 번에 같이 빠지지 않게).
import { describe, expect, it, vi } from "vitest";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

const sentence = (hazard: string) => ({ hazard, measures: ["대책"], legalBasis: [] });
vi.mock("@/lib/risk-v0/first-time/industry-fit.json", () => ({
  default: {
    version: "test",
    reviewedProcessAliases: [],
    unreviewed: { default: "field-check", groups: {} },
    pairs: [
      // 낱말을 바꾼 짝 두 개(같은 낱말) — 서로는 한 질문으로 묶인다
      { industry: "90001", job: "T1", concept: "C-X", fit: false, review: "human",
        sentence: { ...sentence("고친 문장 하나"), agent: { code: "STRUCTURE", label: "구조물·적재물" } } },
      { industry: "90001", job: "T2", concept: "C-X", fit: false, review: "human",
        sentence: { ...sentence("고친 문장 둘"), agent: { code: "STRUCTURE", label: "구조물·적재물" } } },
      // 낱말을 바꾸지 않은 짝 — 라이브러리 질문 그대로
      { industry: "90001", job: "T3", concept: "C-X", fit: false, review: "human", sentence: sentence("그대로 문장") },
      // 작업 낱말만 뺀 짝
      { industry: "90001", job: "T5", concept: "C-X", fit: false, review: "human", sentence: { ...sentence("작업 뺀 문장"), task: null } },
      // 재해까지 바꾼 짝
      { industry: "90001", job: "T4", concept: "C-Y", fit: false, review: "human",
        sentence: { ...sentence("감전 문장"), harm: { code: "ELECTRIC", label: "감전" }, agent: { code: "ELECTRICAL", label: "전기설비" } } }
    ]
  }
}));

const { buildFirstTimeDraft } = await import("@/lib/risk-v0/first-time/draft");

function item(id: string): HazardSuggestion {
  return {
    id, source: "library", hazard: `원문 ${id}`, measures: ["원 대책"],
    harm: { code: "COLLAPSE", label: "무너짐·붕괴" }, agent: { code: "EXCAVATION", label: "굴착면·지반" },
    task: { code: "MATERIAL_HANDLING", label: "운반·적재·하역" }, hazardGroup: null,
    severity: 3, legalBasis: [], sources: [], status: "published", statusLabel: null, restricted: null, weight: 1, libraryVersion: 1
  };
}
const def = { id: "90001", jobs: ["T1", "T2", "T3", "T4", "T5"].map(id => ({ id, label: id, procCodes: [id] })) };

function rows(order: string[]) {
  const byProc = new Map(order.map(j => [j, [item(j === "T4" ? "C-Y" : "C-X")]]));
  return buildFirstTimeDraft({ business: def.id, jobs: order, presence: {} }, byProc, { ...def, jobs: order.map(id => ({ id, label: id, procCodes: [id] })) }).rows;
}

describe("짝별 낱말 바꾸기", () => {
  it("바꾼 뒤 낱말이 같은 업종의 다른 개념과 같으면 그 개념과 한 질문으로 묻는다(같은 문구 두 번 금지)", () => {
    const natural = { ...item("C-COLLAPSE-STRUCTURE-MATERIAL_HANDLING"), agent: { code: "STRUCTURE", label: "구조물·적재물" } };
    const byProc = new Map([["T1", [item("C-X"), natural]], ["T3", [item("C-X")]]]);
    const draft = buildFirstTimeDraft({ business: def.id, jobs: ["T1", "T3"], presence: {} }, byProc,
      { ...def, jobs: ["T1", "T3"].map(id => ({ id, label: id, procCodes: [id] })) });
    const groups = new Map<string, Set<string>>();
    for (const r of draft.rows) groups.set(r.question.group, (groups.get(r.question.group) ?? new Set()).add(r.question.text));
    // 질문 문구 하나 = 묶음 하나
    const texts = [...groups.values()].flatMap(s => [...s]);
    expect(new Set(texts).size).toBe(texts.length);
    const t1 = draft.rows.filter(r => r.jobId === "T1");
    expect(t1[0].question.group).toBe(t1[1].question.group);
    expect(t1[0].question.group).toBe("C-COLLAPSE-STRUCTURE-MATERIAL_HANDLING");
  });

  it.each([[["T1", "T2", "T3", "T4"]], [["T3", "T2", "T1", "T4"]]])("순서 %j 와 관계없이 바꾼 짝은 바꾼 낱말로, 나머지는 라이브러리 낱말로 묻는다", (order) => {
    const q = Object.fromEntries(rows(order).map(r => [r.jobId, r.question]));
    expect(q.T1.text).toBe("운반·적재·하역 · 구조물·적재물 · 무너짐·붕괴 위험");
    expect(q.T3.text).toBe("운반·적재·하역 · 굴착면·지반 · 무너짐·붕괴 위험");
    // 같은 낱말로 바꾼 두 짝은 한 질문, 바꾸지 않은 짝과는 다른 질문
    expect(q.T1.group).toBe(q.T2.group);
    expect(q.T1.group).not.toBe(q.T3.group);
    expect(q.T3.group).toBe("C-X");
  });

  it("낱말을 null 로 두면 그 낱말을 질문에서 빼고, 다른 짝과 묶이지 않는다", () => {
    const r = rows(["T5", "T3"]);
    const q = Object.fromEntries(r.map(x => [x.jobId, x.question]));
    expect(q.T5.text).toBe("굴착면·지반 · 무너짐·붕괴 위험");
    expect(q.T5.group).not.toBe(q.T3.group);
  });

  it("질문이 40개를 넘어 재해별로 묶을 때도 바꾼 재해 코드로 묶는다", async () => {
    const { firstTimePreview } = await import("@/lib/risk-v0/first-time/assessment");
    const filler = Array.from({ length: 45 }, (_, i) => ({ ...item(`C-F${i}`), harm: { code: "ELECTRIC", label: "감전" }, agent: { code: "ELECTRICAL", label: `설비 ${i}` } }));
    const suggest = async (proc: string) => proc === "T4" ? [item("C-Y"), ...filler] : [];
    const readIndustry = async () => ({ id: "90001", jobs: [{ id: "T4", label: "T4", procCodes: ["T4"] }] });
    const preview = await firstTimePreview({ answers: { business: "90001", jobs: [] }, suggest, readIndustry });
    const row = preview.rows.find(r => r.key === "T4:C-Y")!;
    expect(row.harmLabel).toBe("감전");
    expect(row.harmCode).toBe("ELECTRIC");
  });

  it("재해를 바꾸면 재해유형 칸도 바뀐다", () => {
    const r = rows(["T4"]).find(x => x.jobId === "T4")!;
    expect(r.question.text).toBe("운반·적재·하역 · 전기설비 · 감전 위험");
    expect(r.fields.accidentType).toBe("감전");
  });
});

import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft, RESTAURANT_QSET, procCodesFor, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

function item(id: string, hazard: string, extra: Partial<HazardSuggestion> = {}): HazardSuggestion {
  return {
    source: "library",
    id,
    hazard,
    measures: [`${hazard} 대책 1`, `${hazard} 대책 2`],
    harm: { code: "BURN", label: "화상" },
    agent: null,
    task: null,
    hazardGroup: null,
    severity: 3,
    legalBasis: [{ law: "산업안전보건기준에 관한 규칙", article: "제3조" }],
    sources: [],
    status: "overlap_passed",
    statusLabel: null,
    restricted: null,
    weight: 1,
    ...extra
  };
}

// 공정 코드별 제안(엔진 정렬 순서 그대로)
const byProc = new Map<string, HazardSuggestion[]>([
  ["T07285", [item("C-A", "냉장고 문에 손 끼임"), item("C-B", "무거운 식자재 들다 허리 다침")]],
  ["T07287", [item("C-C", "뜨거운 국물에 화상"), item("C-D", "칼에 베임")]],
  ["T07289", [item("C-E", "젖은 바닥에 미끄러짐")]],
  ["T07280", [item("C-C", "뜨거운 국물에 화상"), item("C-F", "웍 불꽃에 화상")]]
]);

const base: FirstTimeAnswers = { business: "korean", jobs: ["storage", "cooking", "washing"], presence: {} };

describe("처음 만들어요 — 답 → 초안", () => {
  it("한식 업종은 한식 공정 코드만, 그 밖의 음식점은 한식·중식을 합친다", () => {
    expect(procCodesFor("korean", "cooking")).toEqual(["T07287"]);
    expect(procCodesFor("chinese", "cooking")).toEqual(["T07280"]);
    expect(procCodesFor("other", "cooking")).toEqual(["T07287", "T07280"]);
  });

  it("고른 일의 순서는 질문 목록 순서(고정)이고, 공정 안 순서는 엔진 순서를 따른다", () => {
    const draft = buildFirstTimeDraft({ ...base, jobs: ["washing", "storage", "cooking"] }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-A", "C-B", "C-C", "C-D", "C-E"]);
    expect(draft.rows.map((r) => r.fields.process)).toEqual(["재료 받아 보관", "재료 받아 보관", "조리", "조리", "설거지·세척"]);
  });

  it("같은 답이면 같은 초안이다(재현)", () => {
    const a = buildFirstTimeDraft(base, byProc);
    const b = buildFirstTimeDraft(base, byProc);
    expect(a).toEqual(b);
    expect(a.qsetVersion).toBe(RESTAURANT_QSET.version);
  });

  it("「없음」 행은 빠지고 「모르겠음」 행은 남아 확인할 곳이 된다", () => {
    const draft = buildFirstTimeDraft({ ...base, presence: { "cooking:C-D": "no", "storage:C-B": "unknown" } }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-A", "C-B", "C-C", "C-E"]);
    expect(draft.rows.find((r) => r.conceptId === "C-B")?.needsCheck).toBe(true);
    expect(draft.rows.find((r) => r.conceptId === "C-A")?.needsCheck).toBe(false);
  });

  it("그 밖의 음식점에서 한식·중식에 같은 개념이 있으면 한 일 안에서 한 행으로 합친다", () => {
    const draft = buildFirstTimeDraft({ ...base, business: "other", jobs: ["cooking"] }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-C", "C-D", "C-F"]);
  });

  it("행 문장은 라이브러리 원문 그대로, 위험성 수준·담당·기한은 빈칸이다", () => {
    const [row] = buildFirstTimeDraft({ ...base, jobs: ["cooking"] }, byProc).rows;
    expect(row.fields.hazard).toBe("뜨거운 국물에 화상");
    expect(row.fields.controlMeasure).toBe("뜨거운 국물에 화상 대책 1\n뜨거운 국물에 화상 대책 2");
    expect(row.fields.accidentType).toBe("화상");
    expect(row.fields.legalRequirement).toBe("(참고) 산업안전보건기준에 관한 규칙 제3조");
    expect(row.fields.owner).toBeUndefined();
    expect(row.scale).toEqual({});
  });

  it("일을 하나도 고르지 않았거나 「모르겠어요」면 일곱 가지 전부로 진행한다", () => {
    const draft = buildFirstTimeDraft({ ...base, jobs: [] }, byProc);
    expect(draft.jobs).toEqual(RESTAURANT_QSET.jobs.map((j) => j.id));
  });

  it("모르는 업종·일 코드는 거부한다", () => {
    expect(() => buildFirstTimeDraft({ ...base, business: "cafe" as never }, byProc)).toThrow();
    expect(() => buildFirstTimeDraft({ ...base, jobs: ["mining" as never] }, byProc)).toThrow();
  });
});

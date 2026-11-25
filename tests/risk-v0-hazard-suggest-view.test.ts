// 위험요인 추천 응답(727bdcb9 모양) → 화면 글. 근거 조문 「법령 제N조 제목」 링크 · 중대성 짧은 말 · 내부 값 미노출.
import { describe, expect, it } from "vitest";

import type { HazardSuggestResult, HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import { legalText, presentSuggestion, presentSuggestions, severityWord } from "@/lib/risk-v0/hazard-suggest-view";

const library: HazardSuggestion = {
  source: "library",
  id: "C-0001",
  hazard: "크레인 인양물 낙하",
  measures: ["해지장치 사용", ""],
  harm: { code: "H03", label: "맞음" },
  agent: { code: "A12", label: "크레인" },
  task: { code: "T7", label: "인양" },
  hazardGroup: "MECHANICAL",
  severity: 4,
  legalBasis: [
    { law: "산업안전보건기준에 관한 규칙", article: "제149조", paragraph: null, item: null, title: "해지장치의 사용", url: "https://www.law.go.kr/x" },
    { law: "산업안전보건법", article: "38", paragraph: "제1항", item: null, title: null, url: "javascript:alert(1)" }
  ],
  sources: [{ kind: "kosha_guide", id: "G-1", title: "크레인 작업 안전지침", publisher: "한국산업안전보건공단", license: "KOGL-1", url: "https://kosha.or.kr/g" }],
  status: "law_verified",
  statusLabel: null,
  restricted: "noncommercial",
  weight: 3
};

const pending: HazardSuggestion = {
  ...library,
  source: "safeclaw_taxonomy",
  id: "T-9",
  hazard: "편의점 진열대 전도",
  harm: null,
  agent: null,
  task: null,
  severity: null,
  legalBasis: [{ title: "산업안전보건기준에 관한 규칙 제3조(전도의 방지)" }],
  sources: [{ kind: "text", title: "현장 확인 메모" }],
  status: "확인대기",
  statusLabel: "확인 중",
  restricted: null
};

describe("위험요인 추천 화면 글", () => {
  it("근거 조문은 「법령 제N조 제목」, http(s) 주소만 링크", () => {
    const view = presentSuggestion(library);
    expect(view.legal).toEqual([
      { text: "산업안전보건기준에 관한 규칙 제149조 해지장치의 사용", href: "https://www.law.go.kr/x" },
      { text: "산업안전보건법 제38조 제1항", href: null }
    ]);
    expect(legalText({ article: "149의2", law: "산업안전보건기준에 관한 규칙", title: "x" })?.text).toBe("산업안전보건기준에 관한 규칙 제149조의2 x");
    expect(legalText({})).toBeNull();
    expect(presentSuggestion(pending).legal).toEqual([{ text: "산업안전보건기준에 관한 규칙 제3조(전도의 방지)", href: null }]);
  });

  it("중대성은 숫자 대신 짧은 말(경미~사망 가능), 모르는 값은 비운다", () => {
    expect([1, 2, 3, 4].map(severityWord)).toEqual(["경미", "휴업 필요", "중상", "사망 가능"]);
    expect([0, 5, null, "4"].map(severityWord)).toEqual([null, null, null, null]);
    expect(presentSuggestion(library).severity).toBe("사망 가능");
  });

  it("내부 값(source·status·restricted·코드·대문자 열거값)은 화면 글에 없다", () => {
    const view = presentSuggestions({ items: [library, pending], counts: { library: 1, pending: 1, excludedRestricted: 2 } } satisfies HazardSuggestResult);
    const text = JSON.stringify(view);
    for (const internal of ["library", "safeclaw_taxonomy", "law_verified", "확인대기", "noncommercial", "MECHANICAL", "H03", "A12", "T7", "KOGL-1", "kosha_guide", "javascript:"]) expect(text, internal).not.toContain(internal);
    expect(view.items[0]).toMatchObject({ about: "크레인 · 인양 · 맞음", measures: ["해지장치 사용"], pending: false, sources: [{ text: "크레인 작업 안전지침 (한국산업안전보건공단)", href: "https://kosha.or.kr/g" }] });
    expect(view.items[1]).toMatchObject({ about: null, severity: null, pending: true });
    expect(view.summary).toBe("참고 위험요인 1건 · 확인 중 1건 · 이용 조건으로 뺀 2건");
  });
});

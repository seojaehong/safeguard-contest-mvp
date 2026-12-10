// 사업자번호 조회 뒤 「조회한 업종과 가까워요」 추천 — 261208 운영에서 「한식 일반 음식점업」이 일반제재·일반금물·일반산업용기계로 나온 결함.
// 공단 응답의 업종코드(산재 sjEopjongCd·고용 gyEopjongCd=표준산업분류)를 먼저 쓰고, 나머지 후보는 이름으로 찾는다.
import { describe, expect, it } from "vitest";
import options from "@/lib/risk-v0/first-time/industry-options.json";
import { suggestIndustries, type LookedUpIndustry } from "@/lib/risk-v0/first-time/industry-search";
import { parseWorkplaceXml } from "@/lib/risk-v0/first-time/workplace-lookup";

const ids = (found: LookedUpIndustry) => suggestIndustries(options, found).map(option => option.id);

describe("조회한 업종 추천", () => {
  it("표준산업분류 56111(한식)이면 한식 음식점을 맨 위에 둔다 — 이름에 「일반」이 있어도", () => {
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true, ksicCode: "56111" })).toEqual(["korean", "chinese", "other"]);
    expect(ids({ industry: "한식 일반 음식점업", restaurant: false, ksicCode: "56111" })[0]).toBe("korean");
  });
  it.each([
    ["56111", "korean"], ["56112", "korean"], ["56113", "korean"], ["56114", "korean"],
    ["56121", "chinese"], ["56122", "other"], ["56130", "other"], ["56141", "other"], ["56199", "other"]
  ])("이름 없이 고용 코드 %s이면 %s이 첫 추천이다", (ksicCode, first) => {
    expect(ids({ industry: null, restaurant: false, ksicCode })[0]).toBe(first);
  });

  it("음료점은 그 밖의 음식점과 음식및숙박업을 함께 제시한다", () => {
    expect(ids({ industry: null, restaurant: false, ksicCode: "56221" })).toEqual(["other", "91002"]);
  });

  it("음식점 분기에서는 명시된 한식·중식을 코드보다 먼저 쓴다", () => {
    expect(ids({ industry: "중식 음식점업", restaurant: false, ksicCode: "56112" })[0]).toBe("chinese");
    expect(ids({ industry: "한식 면 요리 전문점", restaurant: false, ksicCode: "56121" })[0]).toBe("korean");
    expect(ids({ industry: "치킨 전문점", restaurant: true })[0]).toBe("other");
  });

  it("숙박 고용 코드는 음식점 힌트보다 먼저 판단하고 산재 코드 91002를 보존한다", () => {
    const found = { industry: "음식 및 숙박업", restaurant: true, industryCode: "91002" };
    expect(ids({ ...found, ksicCode: "55101" })).toEqual(["91002"]);
    expect(ids(found)).toEqual(["91002", "other", "korean"]);
  });

  const machinery = { industry: "그 외 기타 일반목적용 기계 제조업", restaurant: false };
  it.each([
    ["49301", ["50106"]], ["29199", ["21831"]], ["35300", ["30003"]], ["41221", []], ["20132", ["20901", "20902"]]
  ] as const)("고용 코드 %s의 대응 업종만 추천한다", (ksicCode, expected) => {
    expect(ids({ industry: null, restaurant: false, ksicCode })).toEqual(expected);
  });

  it.each([
    ["21823", ["21816"]], ["50105", ["50110"]]
  ] as const)("산재 코드 %s의 대체 업종이 고용 대응표보다 앞선다", (industryCode, expected) => {
    expect(ids({ ...machinery, industryCode, ksicCode: "29199" })).toEqual(expected);
  });

  it("산재 코드가 정확하면 다른 고용 대응 업종을 섞지 않는다", () => {
    for (const ksicCode of ["29199", "49301"]) {
      expect(ids({ ...machinery, industryCode: "21831", ksicCode })).toEqual(["21831"]);
    }
  });

  it("대응 업종이 선택지에 없으면 다음 단계의 완전일치를 사용한다", () => {
    const subset = options.filter(option => option.id === "90101");
    const found = { industry: subset[0].label, restaurant: false, ksicCode: "49301", industryCode: "50105" };
    expect(suggestIndustries(subset, found)).toEqual(subset);
  });
  it("산재 코드가 맞으면 그 업종 하나만, 낱말 맞추기는 하지 않는다", () => {
    expect(ids({ ...machinery, industryCode: "21831" })).toEqual(["21831"]);
    expect(ids(machinery)).toEqual([]);
  });

  it("건설 고용 코드여도 산재 코드가 맞으면 그 업종을 낸다", () => {
    expect(ids({ industry: "아파트 건설업", restaurant: false, ksicCode: "41221", industryCode: "90515" })).toEqual(["90515"]);
  });

  it("고용 코드 없이 이름만 음식점이어도 산재 대체표가 먼저다", () => {
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true, industryCode: "50105" })).toEqual(["50110"]);
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true, industryCode: "21823" })).toEqual(["21816"]);
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true, ksicCode: "56111", industryCode: "21823" })[0]).toBe("korean");
  });

  it("표준산업분류 코드의 앞 0 이 빠져 와도(1420) 다섯 자리(01420)로 대응표를 찾는다", () => {
    expect(ids({ industry: null, restaurant: false, ksicCode: "1420" })).toEqual(ids({ industry: null, restaurant: false, ksicCode: "01420" }));
    expect(ids({ industry: null, restaurant: false, ksicCode: "01420" }).length).toBeGreaterThan(0);
  });

  it("산재 코드는 숫자 다섯 자리로 맞추며 건설 공종 C 번호로 확장하지 않는다", () => {
    const found = { industry: null, restaurant: false };
    const reversed = [...options].reverse();
    expect(suggestIndustries(reversed, { ...found, industryCode: "0-1" }).map(o => o.id)).toEqual(["00001"]);
    expect(ids({ ...found, industryCode: "00004" })).toEqual([]);
  });

  it.each([
    "한식 일반 음식점업", "일반 화물자동차 운송업", "건축물 일반 청소업", "승용차 및 기타 여객용 자동차 제조업", "아파트 건설업"
  ])("코드 없이 「%s」 이름만 오면 낱말로 추측하지 않고 빈 추천", industry => {
    expect(ids({ industry, restaurant: false })).toEqual([]);
  });

  it("코드가 없으면 업종명이 선택지와 글자 그대로 같을 때만 추천한다", () => {
    expect(ids({ industry: "건물등의 종합관리사업", restaurant: false })).toEqual(["90101"]);
    expect(ids({ industry: "건물 종합 관리업", restaurant: false })).toEqual([]);
  });

  it("음식점 고용 코드와 산재 코드 91002 가 함께 오면 음식점 분기를 따른다", () => {
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true, ksicCode: "56111", industryCode: "91002" })[0]).toBe("korean");
  });

  it("업종명도 코드도 없으면 추천하지 않는다", () => {
    expect(ids({ industry: null, restaurant: false })).toEqual([]);
  });
});

describe("공단 응답의 업종코드 읽기", () => {
  it("산재 줄의 sjEopjongCd, 고용 줄의 gyEopjongCd 를 읽는다", () => {
    const xml = `<response><header><resultCode>00</resultCode></header><body><items>`
      + `<item><addr>가상시 1</addr><saeopjaDrno>2208162517</saeopjaDrno><saeopjangNm>합성식당</saeopjangNm><sjEopjongCd>91002</sjEopjongCd><sjEopjongNm>음식및숙박업</sjEopjongNm></item>`
      + `<item><addr>가상시 1</addr><saeopjaDrno>2208162517</saeopjaDrno><saeopjangNm>합성식당</saeopjangNm><gyEopjongCd>56111</gyEopjongCd><gyEopjongNm>한식 일반 음식점업</gyEopjongNm></item>`
      + `</items><totalCount>2</totalCount></body></response>`;
    const parsed = parseWorkplaceXml(xml);
    if (!parsed.ok) throw new Error("parse failed");
    expect(parsed.rows.map(row => [row.industryCode, row.ksicCode])).toEqual([["91002", null], [null, "56111"]]);
  });
});

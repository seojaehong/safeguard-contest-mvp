// 사업자번호 조회 뒤 「조회한 업종과 가까워요」 추천 — 261208 운영에서 「한식 일반 음식점업」이 일반제재·일반금물·일반산업용기계로 나온 결함.
// 공단 응답의 업종코드(산재 sjEopjongCd·고용 gyEopjongCd=표준산업분류)를 먼저 쓰고, 이름 맞추기는 코드가 없을 때만.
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
  it("56112 는 중식, 그 밖의 5611x 는 그 밖의 음식점이 맨 위", () => {
    expect(ids({ industry: "중식 음식점업", restaurant: true, ksicCode: "56112" })[0]).toBe("chinese");
    expect(ids({ industry: "일식 음식점업", restaurant: true, ksicCode: "56113" })[0]).toBe("other");
  });
  it("코드 없이 음식점 이름만 있어도 한식·중식을 가른다", () => {
    expect(ids({ industry: "한식 일반 음식점업", restaurant: true })[0]).toBe("korean");
    expect(ids({ industry: "치킨 전문점", restaurant: true })[0]).toBe("other");
  });
  it("산재 업종코드가 선택지 번호와 같으면 그 업종 하나", () => {
    expect(ids({ industry: "연구 및 개발사업", restaurant: false, industryCode: "90703" })).toEqual(["90703"]);
    expect(ids({ industry: "건물등의종합관리사업", restaurant: false, industryCode: "90101" })).toEqual(["90101"]);
  });
  it("코드가 선택지에 없으면 이름으로 찾되 「일반」 같은 흔한 낱말 하나로는 추천하지 않는다", () => {
    const labels = suggestIndustries(options, { industry: "한식 일반 음식점업", restaurant: false, industryCode: "99999" }).map(option => option.label);
    expect(labels.some(label => /일반제재|일반금물|일반산업용기계/u.test(label))).toBe(false);
    const found = suggestIndustries(options, { industry: "그 외 기타 일반목적용 기계 제조업", restaurant: false });
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(3);
    expect(found.every(option => /기계/u.test(option.label))).toBe(true);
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

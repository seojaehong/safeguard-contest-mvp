import { describe, expect, it } from "vitest";
import { industryOptions as options } from "@/lib/risk-v0/first-time/industry-options";
import { findBusinessTypes, findIndustries, nearestBusinesses } from "@/lib/risk-v0/first-time/industry-search";

const types = (query: string) => findBusinessTypes(options, query).map(match => match.type.label);
const near = (query: string) => nearestBusinesses(options, query).map(match => match.type.label);

describe("흔한 업종 말로 찾기", () => {
  it.each([["치과", "의원"], ["피부과", "의원"], ["꽃집", "소매 매장"], ["안경점", "소매 매장"], ["안경원", "소매 매장"], ["휴대폰", "소매 매장"],
    ["서점", "소매 매장"], ["필라테스", "헬스장"], ["요가", "헬스장"], ["고깃집", "한식당"], ["횟집", "일식집·이자카야"], ["피아노", "동네 학원"], ["한의원", "의원"], ["타이어", "카센터"], ["목공소", "목공예 공방"], ["주유소", "주유소"], ["셀프 주유소", "주유소"], ["수영장", "수영장"], ["워터파크", "수영장"], ["신발", "소매 매장"], ["휴대폰매장", "소매 매장"]])(
    "%s → %s", (query, label) => expect(types(query)).toEqual([label]));

  it.each(["노래방", "PC방", "당구장", "키즈카페", "캠핑장", "애견미용", "여행사", "철거", "피부샵", "떡가게", "방역업체"])(
    "맞는 자료가 없는 「%s」에 관계없는 사업을 보이지 않는다", query => {
      expect([...types(query), ...near(query)]).toEqual([]);
    });

  it.each(["공장", "사무실", "점포", "주방", "학교"])("「%s」처럼 넓은 말로 사업 하나를 고르지 않는다", query => {
    expect([...types(query), ...near(query)]).toEqual([]);
  });

  it.each([["축사", "축산업"], ["이사", "구역화물"], ["이사짐센터", "구역화물"], ["타일", "타일"], ["미장", "미장"]])("%s는 이름이 맞는 업종을 먼저 보인다", (query, label) => {
    expect(types(query)).toEqual([]);
    expect(findIndustries(options, query)[0].label).toContain(label);
  });

  it("자판을 잘못 누른 말은 그대로 찾아 준다", () => {
    expect(near("미용싫")[0]).toBe("미용실");
    expect(near("스마트스토엉")).toContain("온라인 쇼핑몰");
  });
});

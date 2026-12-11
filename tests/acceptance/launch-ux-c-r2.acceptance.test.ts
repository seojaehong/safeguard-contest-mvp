// PR C 비평 1차(아스트라·네온) 반례 — Claude 작성(QA), 261211. 구현이 고치면 안 되는 보호 경로.
import { describe, expect, it } from "vitest";
import { itemLabel } from "@/lib/risk-v0/first-time/questions";
import { displayProcessName } from "@/lib/risk-v0/first-time/process-names";

describe("C3 itemLabel — 명사 앞 「위험·우려」는 바꾸지 않는다", () => {
  it.each([
    "냉매 방출 위험", "기계 오일 분실 위험", "감염·생물 위험", "중량물 위험", "구조물·적재물 위험",
    "가스 누설 위험", "지반 함몰 위험", "낙하물 위험", "의식 상실 위험", "고열 위험", "배관 동결 우려",
    "조리실 위험", "칼날 위험", "케이블 위험", "이 일에서 따로 확인할 위험",
  ])("%s → 그대로", (text) => {
    expect(itemLabel(text)).toBe(text);
  });
});

describe("C3 itemLabel — 실제 자료의 동사 끝말은 바꾼다", () => {
  it.each([
    ["바닥에서 넘어질 위험", "바닥에서 넘어질 수 있어요"],
    ["사다리에서 떨어질 위험.", "사다리에서 떨어질 수 있어요"],
    ["불이 날 위험", "불이 날 수 있어요"],
    ["조리흄을 오래 들이마실 위험", "조리흄을 오래 들이마실 수 있어요"],
    ["옷이 말려들 위험", "옷이 말려들 수 있어요"],
    ["설비 모서리에 몸을 부딪칠 위험이 있다.", "설비 모서리에 몸을 부딪칠 수 있어요"],
    ["눈이 피로해질 위험이 있음", "눈이 피로해질 수 있어요"],
    ["손이 끼일 우려가 있습니다.", "손이 끼일 수 있어요"],
    ["가스에 질식할 우려가 있다", "가스에 질식할 수 있어요"],
    ["바닥에서  넘어질   위험", "바닥에서  넘어질 수 있어요"],
  ])("%s → %s", (input, expected) => {
    expect(itemLabel(input)).toBe(expected);
  });
});

describe("C5 공정명 — 원문 이름으로도 찾는다", () => {
  it("변환표에 없는 이름은 그대로", () => {
    expect(displayProcessName("연료가스이송/취급")).toBe("연료가스이송/취급");
  });
});

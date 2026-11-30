// 원장 화면 허용 여부 칸 — 고르기 선택지와 확정 회차 표시 글자(순수 함수). 영문 값이 화면에 나오지 않는다(검수 fable 3·astra 12).
import { describe, expect, it } from "vitest";
import { ACCEPTABLE_OPTIONS, acceptableLabel } from "@/lib/risk-v0/result-view";
import { RISK_V0_ACCEPTABLE } from "@/lib/risk-v0/row";

const ENUM_TEXT = /acceptable|unacceptable|conditional|unknown/u;

describe("허용 여부 선택지·표시", () => {
  it("원장 값 네 가지가 모두 선택지에 있고 「조건부 허용」이 들어 있다", () => {
    expect(ACCEPTABLE_OPTIONS.map((o) => o.key).sort()).toEqual([...RISK_V0_ACCEPTABLE].sort());
    expect(ACCEPTABLE_OPTIONS.find((o) => o.key === "conditional")?.label).toBe("조건부 허용");
  });

  it("확정 회차 표시 글자에 영문 값이 나오지 않는다 — 모르는 값도 「미정」", () => {
    for (const key of RISK_V0_ACCEPTABLE) expect(acceptableLabel(key)).not.toMatch(ENUM_TEXT);
    expect(acceptableLabel("conditional")).toBe("조건부 허용");
    expect(acceptableLabel("unacceptable")).toBe("허용 불가");
    expect(acceptableLabel("maybe")).toBe("미정");
  });
});

// PR C2 — 운영 점검(261211)에서 한식 제안본에 남은 「급식 조리장」(근골격계 조리 개념)
import { describe, expect, it } from "vitest";
import { kitchenHazard } from "@/lib/risk-v0/first-time/fit";

const msd = "급식 조리장에서 큰 솥을 젓고 무거운 식재료 통을 들어 옮기며 어깨·허리에 무리가 갈 위험";

describe("음식점 주방 문구 — 근골격계 조리 개념", () => {
  it("음식점이면 「급식 조리장」을 「주방」으로", () => {
    expect(kitchenHazard("C-MSD-NONE-COOKING", msd, true)).toBe("주방에서 큰 솥을 젓고 무거운 식재료 통을 들어 옮기며 어깨·허리에 무리가 갈 위험");
  });
  it("음식점이 아니면(학교 급식 등) 원문 그대로", () => {
    expect(kitchenHazard("C-MSD-NONE-COOKING", msd, false)).toBe(msd);
  });
  it("대상 밖 개념은 원문 그대로", () => {
    expect(kitchenHazard("C-MSD-OTHER", msd, true)).toBe(msd);
  });
});

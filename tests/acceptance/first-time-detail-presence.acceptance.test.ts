import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("처음 만들어요 화면의 안내 문구", () => {
  const readFlowSource = () => readFileSync("components/RiskFirstTimeFlow.tsx", "utf8");

  it("이전 배너의 저장할 사업장 문구를 제거한다", () => {
    expect(readFlowSource()).not.toContain("저장할 사업장:");
  });
});

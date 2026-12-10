import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  detailInitialLeaves,
  initialDetailLeaves,
  presenceFromGroupAnswers,
  type Question,
  type Presence,
} from "@/lib/risk-v0/first-time/questions";

const question: Question = {
  group: "넘어짐",
  text: "넘어질 수 있나요?",
  items: [
    { key: "a", job: "운반" },
    { key: "b", job: "운반" },
    { key: "c", job: "청소" },
  ],
  jobs: [
    {
      name: "운반",
      rowCount: 2,
      items: [{ keys: ["a", "b"], text: "통로에서 운반해요" }],
    },
    {
      name: "청소",
      rowCount: 1,
      items: [{ keys: ["c"], text: "바닥을 닦아요" }],
    },
  ],
};

const modes = ["yes", "no"] as const;

describe("묶음 질문을 열 때의 처음 체크 상태", () => {
  it.each(modes)("모든 행에 답이 없으면 모든 열쇠를 %s로 채운다", (mode) => {
    const expected = { a: mode, b: mode, c: mode };

    expect(detailInitialLeaves(question, mode, {})).toStrictEqual(expected);
    expect(
      detailInitialLeaves(question, mode, { a: undefined, b: undefined, c: undefined }),
    ).toStrictEqual(expected);
  });

  it.each(modes)("모든 행의 답이 반대이면 모든 열쇠를 %s로 바꾼다", (mode) => {
    const opposite = mode === "yes" ? "no" : "yes";
    const presence = { a: opposite, b: opposite, c: opposite } as const;

    expect(detailInitialLeaves(question, mode, presence)).toStrictEqual({
      a: mode,
      b: mode,
      c: mode,
    });
  });

  it.each(modes)("모든 행이 현장 확인이면 모든 열쇠를 %s로 채운다", (mode) => {
    const presence = { a: "unknown", b: "unknown", c: "unknown" } as const;

    expect(detailInitialLeaves(question, mode, presence)).toStrictEqual({
      a: mode,
      b: mode,
      c: mode,
    });
  });

  it("한 행만 있음이고 나머지는 현장 확인일 때 있어요로 다시 열면 그 행만 남긴다", () => {
    const presence = { a: "yes", b: "unknown", c: "unknown" } as const;

    expect(detailInitialLeaves(question, "yes", presence)).toStrictEqual({ a: "yes" });
  });

  it("한 행만 있음이고 나머지는 현장 확인일 때 없어요로 다시 열면 모두 없음이 된다", () => {
    const presence = { a: "yes", b: "unknown", c: "unknown" } as const;

    expect(detailInitialLeaves(question, "no", presence)).toStrictEqual({
      a: "no",
      b: "no",
      c: "no",
    });
  });

  it("제안본에서 한 행을 있음으로 표시하고 없어요로 열면 미응답 행만 없음으로 채운다", () => {
    expect(detailInitialLeaves(question, "no", { a: "yes" })).toStrictEqual({
      a: "yes",
      b: "no",
      c: "no",
    });
  });

  it("제안본에서 한 행을 없음으로 표시하고 있어요로 열면 미응답 행만 있음으로 채운다", () => {
    expect(detailInitialLeaves(question, "yes", { a: "no" })).toStrictEqual({
      a: "no",
      b: "yes",
      c: "yes",
    });
  });

  it("두 행이 있음인 묶음에 새 행이 들어오면 있어요로 열 때 세 행 모두 있음이 된다", () => {
    expect(detailInitialLeaves(question, "yes", { a: "yes", b: "yes" })).toStrictEqual({
      a: "yes",
      b: "yes",
      c: "yes",
    });
  });

  it("한 체크칸을 공유하는 두 행의 답이 다르면 각 열쇠의 값을 보존한다", () => {
    const presence = { a: "no", b: "yes", c: "unknown" } as const;

    expect(detailInitialLeaves(question, "yes", presence)).toStrictEqual({
      a: "no",
      b: "yes",
    });
  });

  it.each(modes)("상세 일 목록이 없는 질문을 %s로 열면 빈 객체를 반환한다", (mode) => {
    const simpleQuestion: Question = {
      group: "넘어짐",
      text: "넘어질 수 있나요?",
      items: [{ key: "a", job: "운반" }],
    };

    expect(detailInitialLeaves(simpleQuestion, mode, { a: "yes" })).toStrictEqual({});
  });

  it.each(modes)("저장된 답 없이 %s로 열면 기존 초기화 함수와 결과가 같다", (mode) => {
    expect(detailInitialLeaves(question, mode, {})).toStrictEqual(
      initialDetailLeaves(question, mode),
    );
  });
});

describe("묶음 질문 답 확정", () => {
  it("제안본에 있음 한 행이 있을 때 없어요로 열고 그대로 확정하면 그 행은 있음으로 저장한다", () => {
    const presence: Record<string, Presence> = { a: "yes" };
    const leaves = detailInitialLeaves(question, "no", presence);

    expect(
      presenceFromGroupAnswers([question], {
        [question.group]: { presence: "no", leaves },
      }),
    ).toStrictEqual({ a: "yes", b: "no", c: "no" });
  });
});

describe("처음 만들어요 화면의 안내 문구", () => {
  const readFlowSource = () => readFileSync("components/RiskFirstTimeFlow.tsx", "utf8");

  it("체크를 푼 항목은 현장에서 확인한다고 안내한다", () => {
    expect(readFlowSource()).toContain("체크를 푼 것은 현장에서 확인해요");
  });

  it("이전 배너의 저장할 사업장 문구를 제거한다", () => {
    expect(readFlowSource()).not.toContain("저장할 사업장:");
  });
});

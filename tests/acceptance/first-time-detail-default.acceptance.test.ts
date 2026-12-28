import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  planQuestions,
  presenceFromGroupAnswers,
  type Question,
  type QuestionRow,
} from "@/lib/risk-v0/first-time/questions";

// delta_12 §5: identical sentences may share an answer even when their row keys differ.
const rows: QuestionRow[] = [
  { key: "row-a", job: "합성 작업", group: "same-concept", question: "절단면에 손이 닿나요?", hazard: "절단면에 손이 닿는다." },
  { key: "row-b", job: "합성 작업", group: "same-concept", question: "절단면에 손이 닿나요?", hazard: "절단면에 손이 닿는다." },
  { key: "row-c", job: "합성 작업", group: "same-concept", question: "기계에 손이 끼이나요?", hazard: "기계에 손이 끼인다." },
  { key: "row-d", job: "합성 작업", group: "same-concept", question: "계단에서 넘어지나요?", hazard: "계단에서 넘어질 수 있다." },
];

function forRow(questions: Question[], key: string) {
  const match = questions.filter(q => q.items.some(item => item.key === key));
  expect(match).toHaveLength(1);
  return match[0];
}

const simple: Question = {
  group: "합성 일반 묶음",
  text: "위험이 있나요?",
  items: [
    { key: "plain-a", job: "준비" },
    { key: "plain-b", job: "정리" },
  ],
};

const modes = ["yes", "no"] as const;

describe("delta_12 §5 · 위험 문장별 질문의 답을 원장 키로 풀기", () => {
  it("한 문장에 없음, 다른 문장에 있음을 답하면 서로의 값이 유지된다", () => {
    const questions = planQuestions(rows);
    const cut = forRow(questions, "row-a");
    const machine = forRow(questions, "row-c");
    expect(presenceFromGroupAnswers(questions, {
      [cut.group]: { presence: "no" },
      [machine.group]: { presence: "yes" },
    })).toStrictEqual({ "row-a": "no", "row-b": "no", "row-c": "yes" });
  });

  it.each(modes)("같은 문장의 질문에 답하면 그 칸의 행만 답을 받는다 (%s)", mode => {
    const questions = planQuestions(rows);
    const cut = forRow(questions, "row-a");
    expect(presenceFromGroupAnswers(questions, {
      [cut.group]: { presence: mode },
    })).toStrictEqual({ "row-a": mode, "row-b": mode });
  });

  it.each(modes)("같은 문장의 질문은 건너뛰면 답이 없고 다른 문장만 결과에 남는다 (%s)", mode => {
    const questions = planQuestions(rows);
    const stairs = forRow(questions, "row-d");
    expect(presenceFromGroupAnswers(questions, {
      [stairs.group]: { presence: mode },
    })).toStrictEqual({ "row-d": mode });
  });
});

describe("상세 일이 없는 질문의 기존 동작", () => {
  it("있어요에서 열쇠를 지정하지 않으면 모든 행이 있음이다", () => {
    expect(
      presenceFromGroupAnswers([simple], {
        [simple.group]: { presence: "yes" },
      }),
    ).toStrictEqual({ "plain-a": "yes", "plain-b": "yes" });
  });

  it("있어요에서 일부 열쇠만 고르면 고른 행만 있음이고 나머지는 없음이다", () => {
    expect(
      presenceFromGroupAnswers([simple], {
        [simple.group]: { presence: "yes", keys: ["plain-b"] },
      }),
    ).toStrictEqual({ "plain-a": "no", "plain-b": "yes" });
  });

  it("없어요이면 모든 행이 없음이다", () => {
    expect(
      presenceFromGroupAnswers([simple], {
        [simple.group]: { presence: "no" },
      }),
    ).toStrictEqual({ "plain-a": "no", "plain-b": "no" });
  });

  it("모르겠어요이면 모든 행이 현장 확인이다", () => {
    expect(
      presenceFromGroupAnswers([simple], {
        [simple.group]: { presence: "unknown" },
      }),
    ).toStrictEqual({ "plain-a": "unknown", "plain-b": "unknown" });
  });
});

describe("처음 만들어요 화면 문구", () => {
  const source = readFileSync("components/RiskFirstTimeFlow.tsx", "utf8");

  it("delta_12 §5 · 질문을 남겨 두어도 위험이 평가표에 남는다고 안내한다", () => {
    expect(source).toContain("아직 답하지 않은 위험은 평가표에 남겨요");
  });

  it("저장될 사업장을 알려 주는 문구가 있다", () => {
    expect(source).toContain("에 저장해요");
  });

  it("항목을 고르라고 하던 예전 안내가 없다", () => {
    expect(source).not.toContain("항목만 골라 주세요");
  });
});

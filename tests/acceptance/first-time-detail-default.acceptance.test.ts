import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  initialDetailLeaves,
  presenceFromGroupAnswers,
  skipDetailStep,
  type Question,
} from "@/lib/risk-v0/first-time/questions";

// 서로 다른 두 일이 같은 이름을 사용한다. 첫 체크칸은 두 행을 대표한다.
const firstJob = {
  name: "합성 작업",
  rowCount: 3,
  items: [
    { keys: ["row-a", "row-b"], text: "첫 번째 항목" },
    { keys: ["row-c"], text: "두 번째 항목" },
  ],
};

const secondJob = {
  name: "합성 작업",
  rowCount: 1,
  items: [{ keys: ["row-d"], text: "세 번째 항목" }],
};

function detailQuestion(...jobs: NonNullable<Question["jobs"]>): Question {
  return {
    group: "합성 상세 묶음",
    text: "어느 일에 위험이 있나요?",
    items: jobs.flatMap((job) =>
      job.items.flatMap((item) =>
        item.keys.map((key) => ({ key, job: job.name })),
      ),
    ),
    jobs,
  };
}

const detailed = detailQuestion(firstJob, secondJob);

const simple: Question = {
  group: "합성 일반 묶음",
  text: "위험이 있나요?",
  items: [
    { key: "plain-a", job: "준비" },
    { key: "plain-b", job: "정리" },
  ],
};

const modes = ["yes", "no"] as const;

describe("상세 체크칸의 처음 상태", () => {
  it.each(modes)(
    "일 이름이 같아도 모든 체크칸의 모든 행 열쇠를 선택한 값으로 채운다 (%s)",
    (mode) => {
      expect(initialDetailLeaves(detailed, mode)).toStrictEqual({
        "row-a": mode,
        "row-b": mode,
        "row-c": mode,
        "row-d": mode,
      });
    },
  );

  it.each(modes)("상세 일이 없으면 빈 객체를 반환한다 (%s)", (mode) => {
    expect(initialDetailLeaves(simple, mode)).toStrictEqual({});
  });

  it("있어요로 답한 질문을 없어요로 바꾸면 이전 값이 섞이지 않는다", () => {
    const answers = {
      [detailed.group]: {
        presence: "yes" as const,
        leaves: initialDetailLeaves(detailed, "yes"),
      },
    };
    expect(presenceFromGroupAnswers([detailed], answers)).toStrictEqual({
      "row-a": "yes",
      "row-b": "yes",
      "row-c": "yes",
      "row-d": "yes",
    });

    const leaves = initialDetailLeaves(detailed, "no");
    expect(leaves).toStrictEqual({
      "row-a": "no",
      "row-b": "no",
      "row-c": "no",
      "row-d": "no",
    });
    expect(
      presenceFromGroupAnswers([detailed], {
        ...answers,
        [detailed.group]: { presence: "no", leaves },
      }),
    ).toStrictEqual(leaves);
  });
});

describe("상세 단계 건너뛰기", () => {
  it("상세 일이 없으면 건너뛴다", () => {
    expect(skipDetailStep(simple)).toBe(true);
  });

  it("상세 일 목록이 비어 체크칸이 영 개이면 건너뛴다", () => {
    expect(skipDetailStep(detailQuestion())).toBe(true);
  });

  it("일 하나에 체크칸 하나이면 그 칸이 여러 행을 대표해도 건너뛴다", () => {
    const question = detailQuestion({
      name: firstJob.name,
      rowCount: 2,
      items: [{ keys: ["row-a", "row-b"], text: "공유 항목" }],
    });
    expect(skipDetailStep(question)).toBe(true);
  });

  it("일 하나에 체크칸이 두 개이면 상세 단계를 연다", () => {
    expect(skipDetailStep(detailQuestion(firstJob))).toBe(false);
  });

  it("이름이 같은 두 일에 체크칸이 하나씩 있으면 상세 단계를 연다", () => {
    const question = detailQuestion(
      {
        name: firstJob.name,
        rowCount: 1,
        items: [{ keys: ["row-a"], text: "첫 번째 항목" }],
      },
      secondJob,
    );
    expect(skipDetailStep(question)).toBe(false);
  });
});

describe("상세 질문의 답을 행별 결과로 풀기", () => {
  it.each(modes)("처음 체크를 그대로 두면 모든 행에 답이 들어간다 (%s)", (mode) => {
    const leaves = initialDetailLeaves(detailed, mode);
    expect(
      presenceFromGroupAnswers([detailed], {
        [detailed.group]: { presence: mode, leaves },
      }),
    ).toStrictEqual({
      "row-a": mode,
      "row-b": mode,
      "row-c": mode,
      "row-d": mode,
    });
  });

  it.each(modes)("공유 체크칸 하나를 풀면 그 칸의 행들만 빠진다 (%s)", (mode) => {
    const leaves = { ...initialDetailLeaves(detailed, mode) };
    delete leaves["row-a"];
    delete leaves["row-b"];

    expect(
      presenceFromGroupAnswers([detailed], {
        [detailed.group]: { presence: mode, leaves },
      }),
    ).toStrictEqual({ "row-c": mode, "row-d": mode });
  });

  it.each(modes)("모든 체크를 풀면 그 질문의 행이 결과에서 빠진다 (%s)", (mode) => {
    expect(
      presenceFromGroupAnswers([detailed], {
        [detailed.group]: { presence: mode, leaves: {} },
      }),
    ).toStrictEqual({});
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

  it("체크를 모두 풀었을 때의 현장 확인 안내가 있다", () => {
    expect(source).toContain("고른 것이 없어 현장 확인으로 둘게요");
  });

  it("저장될 사업장을 알려 주는 문구가 있다", () => {
    expect(source).toContain("에 저장해요");
  });

  it("항목을 고르라고 하던 예전 안내가 없다", () => {
    expect(source).not.toContain("항목만 골라 주세요");
  });
});

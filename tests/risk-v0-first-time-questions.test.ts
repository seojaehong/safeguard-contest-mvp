import { describe, expect, it } from "vitest";
import { groupQuestions, presenceFromGroupAnswers } from "@/lib/risk-v0/first-time/questions";

const rows = [
  { key: "storage:C-A", job: "재료 받아 보관", group: "C-A", question: "냉장고 문에 손 끼임" },
  { key: "storage:C-MSD", job: "재료 받아 보관", group: "harm:근골격계", question: "근골격계 위험" },
  { key: "cooking:C-A", job: "조리", group: "C-A", question: "냉장고 문에 손 끼임" },
  { key: "serving:C-MSD", job: "음식 나르기", group: "harm:근골격계", question: "근골격계 위험" },
  { key: "cooking:C-C", job: "조리", group: "C-C", question: "뜨거운 국물에 화상" }
];

describe("처음 만들어요 — 위험마다 한 번 묻기(화면)", () => {
  it("같은 묶음은 한 질문으로, 처음 나온 순서대로 모은다", () => {
    expect(groupQuestions(rows).map((q) => [q.group, q.text, q.items.map((i) => i.job)])).toEqual([
      ["C-A", "냉장고 문에 손 끼임", ["재료 받아 보관", "조리"]],
      ["harm:근골격계", "근골격계 위험", ["재료 받아 보관", "음식 나르기"]],
      ["C-C", "뜨거운 국물에 화상", ["조리"]]
    ]);
  });

  it("「있어요」면 고른 일만 있음, 고르지 않은 일은 없음 / 「없어요」는 전부 없음 / 답 없는 묶음은 보내지 않는다", () => {
    const qs = groupQuestions(rows);
    expect(
      presenceFromGroupAnswers(qs, {
        "C-A": { presence: "yes", keys: ["cooking:C-A"] },
        "harm:근골격계": { presence: "no" }
      })
    ).toEqual({ "storage:C-A": "no", "cooking:C-A": "yes", "storage:C-MSD": "no", "serving:C-MSD": "no" });
  });

  it("「있어요」인데 일을 하나도 안 고르면 모든 일에서 있음으로 본다(빠뜨리지 않게) · 「모르겠어요」는 전부 모르겠음", () => {
    const qs = groupQuestions(rows);
    expect(presenceFromGroupAnswers(qs, { "C-A": { presence: "yes", keys: [] }, "C-C": { presence: "unknown" } })).toEqual({
      "storage:C-A": "yes",
      "cooking:C-A": "yes",
      "cooking:C-C": "unknown"
    });
  });
});

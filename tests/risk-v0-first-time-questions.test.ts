import { describe, expect, it } from "vitest";
import { planQuestions, groupQuestions, presenceFromGroupAnswers } from "@/lib/risk-v0/first-time/questions";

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

const longRows = Array.from({ length: 41 }, (_, i) => ({
  key: `T00001:C-${i}`, job: "같은 일", jobId: "T00001", group: `C-${i}`, question: `위험 ${i}`,
  hazard: `세부 위험 ${i}`, harmCode: "FALL", harmLabel: "넘어짐"
}));
const duplicate = { ...longRows[0], jobId: "T00002", key: "T00002:C-0" };

it.each([40, 41])("D12-5 keeps %i distinct sentences separate even for one harm", count => {
  const plan = planQuestions([...longRows.slice(0, count), duplicate]);
  expect(plan).toHaveLength(count);
  expect(plan.every(q => q.text.endsWith("?"))).toBe(true);
  expect(plan[0].items.map(i => i.key)).toEqual([longRows[0].key, duplicate.key]);
  expect(presenceFromGroupAnswers(plan, { [plan[1].group]: { presence: "no" } })).toEqual({ [longRows[1].key]: "no" });
});

it("D12-5 separates hazards within a concept and merges only identical descriptions", () => {
  const questions = planQuestions(["소재 들기", "차량 적재", "소재 들기"].map((hazard,i) =>
    ({ ...rows[0], hazard, key: String(i) })));
  expect(questions.map(q => q.text)).toEqual([expect.stringContaining("소재 들기"),expect.stringContaining("차량 적재")]);
  expect(presenceFromGroupAnswers(questions, { [questions[0].group]: { presence: "no" } })).toEqual({ 0: "no", 2: "no" });
});

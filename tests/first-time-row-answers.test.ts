import { describe, expect, it } from "vitest";
import { carryRows, readCarry, saveCarry } from "@/lib/risk-v0/first-time/carry";
import { answerOf, beginDetail, confirmRows, deferRows, reconcileRows, toSubmittedPresence, unanswered } from "@/lib/risk-v0/first-time/row-answers";
import { canCreateProposal, proposalMark } from "@/lib/risk-v0/first-time/proposal";

describe("row answers", () => {
  const items = ["a", "b", "c"].map(key => ({ key }));
  const saved = { a: { value: "no", source: "proposal", legacy: true }, b: { value: "unknown", source: "question" } } as const;
  const answers = reconcileRows(items, { ...saved, stale: unanswered });

  it("treats missing keys as unanswered when showing, deferring and counting rows", () => {
    expect(answerOf(saved, "c")).toEqual(unanswered);
    expect(proposalMark(undefined)).toBe("suggested");
    expect(beginDetail(items, saved, "no")).toEqual({ c: "no" });
    expect(deferRows(items, saved)).toEqual({ b: "unknown", c: "unknown" });
    const row = { key: "a", job: "", group: "", question: "", hazard: "", controlMeasure: "" };
    expect(canCreateProposal([row], {}, 0, 0)).toBe(true);
    expect(canCreateProposal([row], saved, 0, 0)).toBe(false);
    expect(canCreateProposal([row], saved, 1, 0)).toBe(true);
    expect(canCreateProposal([row], saved, 0, 1)).toBe(true);
  });

  it("reconciles preview keys and stages defaults without changing the saved answers", () => {
    expect(answers).toEqual({ ...saved, c: unanswered });
    const pending = beginDetail(items, answers, "yes");
    expect(pending).toEqual({ c: "yes" });
    expect(confirmRows(answers, pending)).toEqual({ ...saved, c: { value: "yes", source: "question" } });
    expect(answers.c).toEqual(unanswered);
  });

  it("protects proposal marks until an explicit edit", () => {
    expect(deferRows(items, answers)).toEqual({ b: "unknown", c: "unknown" });
    const edited = confirmRows(answers, { a: "yes" });
    expect(edited.a).toEqual({ value: "yes", source: "question" });
    expect(deferRows(items, edited)).toEqual({ a: "unknown", b: "unknown", c: "unknown" });
  });

  it("projects only the current question format at submission", () => {
    expect(toSubmittedPresence(answers, false)).toEqual({ a: "no", b: "unknown" });
    expect(toSubmittedPresence(answers, true)).toEqual({ a: "no" });
  });

  it("migrates untraceable marks and retains their protection through a v2 round trip", () => {
    const selection = { business: "90101", jobs: ["a"] };
    let raw: string | null = JSON.stringify({ v: 1, savedAt: 100,
      answers: { ...selection, presence: { a: "no", b: "unknown" } } });
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; },
      removeItem: () => { raw = null; } };
    const old = readCarry(storage, 101, () => true);
    expect(old && carryRows(old)).toEqual(saved);
    const migrated = { ...selection, rowAnswers: answers };
    saveCarry(storage, migrated, 101);
    expect(readCarry(storage, 102, () => true)).toEqual(migrated);
    expect(readCarry(storage, 102, () => true)).toBeNull();
  });

  it("only restores permitted fields on each v2 row", () => {
    const rowAnswers = Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, { ...value, extra: "old" }]));
    const raw = JSON.stringify({ v: 2, savedAt: 100, answers: { business: "90101", jobs: [], rowAnswers } });
    expect(readCarry({ getItem: () => raw, removeItem: () => {} }, 101, () => true))
      .toStrictEqual({ business: "90101", jobs: [], rowAnswers: answers });
  });

  it.each([
    { value: "unknown", source: "proposal" },
    { value: "unanswered", source: "question" },
    { value: "yes", source: "question", legacy: true },
  ])("rejects invalid v2 row combinations", answer => {
    const raw = JSON.stringify({ v: 2, savedAt: 100, answers: { business: "90101", jobs: [], rowAnswers: { a: answer } } });
    expect(readCarry({ getItem: () => raw, removeItem: () => {} }, 101, () => true)).toBeNull();
  });
});

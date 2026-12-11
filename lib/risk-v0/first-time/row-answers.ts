import type { Presence } from "./questions";

export type RowAnswer =
  | { value: "unanswered"; source: "proposal" }
  | { value: "yes" | "no"; source: "proposal"; legacy?: true }
  | { value: Presence; source: "question" };

export type RowAnswers = Readonly<Record<string, RowAnswer>>;
export type PendingAnswers = Readonly<Record<string, Presence>>;
type Items = readonly { key: string }[];
export const unanswered: RowAnswer = { value: "unanswered", source: "proposal" };

export function answerOf(answers: RowAnswers, key: string): RowAnswer {
  return answers[key] ?? unanswered;
}

export function reconcileRows(items: Items, previous: RowAnswers): RowAnswers {
  return Object.fromEntries(items.map(({ key }) => [key, answerOf(previous, key)]));
}

export function beginDetail(items: Items, answers: RowAnswers, mode: "yes" | "no"): PendingAnswers {
  return Object.fromEntries(items.filter(({ key }) => answerOf(answers, key).value === "unanswered")
    .map(({ key }) => [key, mode]));
}

export function deferRows(items: Items, answers: RowAnswers): PendingAnswers {
  return Object.fromEntries(items.filter(({ key }) => {
    const answer = answerOf(answers, key);
    return answer.value === "unanswered" || answer.source === "question";
  }).map(({ key }) => [key, "unknown"]));
}

export function confirmRows(answers: RowAnswers, pending: PendingAnswers): RowAnswers {
  const next = { ...answers };
  for (const [key, value] of Object.entries(pending)) next[key] = { value, source: "question" };
  return next;
}

export function toSubmittedPresence(answers: RowAnswers, longQuestions: boolean): Record<string, Presence> {
  const presence: Record<string, Presence> = {};
  for (const [key, { value }] of Object.entries(answers)) {
    if (value !== "unanswered" && !(longQuestions && value === "unknown")) presence[key] = value;
  }
  return presence;
}

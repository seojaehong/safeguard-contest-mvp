import { answerOf, unanswered, type RowAnswer, type RowAnswers } from "./row-answers";

export const PROPOSAL_DIRECT_MAX_JOBS = 12;

export function initialProposalJobs(options: readonly { id: string }[]) {
  return {
    jobs: options.map(option => option.id),
    skipJobStep: options.some(option => option.id !== "unlisted") && options.length <= PROPOSAL_DIRECT_MAX_JOBS
  };
}

export type PreviewRow = {
  key: string; job: string; group: string; question: string;
  hazard: string; controlMeasure: string; harmLabel?: string;
};
export type ProposalCategory = { id: string; label: string; rows: PreviewRow[] };
export type ProposalMark = "suggested" | "present" | "removed";

export function proposalMark(answer: RowAnswer = unanswered): ProposalMark {
  if (answer.value === "yes") return "present";
  if (answer.value === "no") return "removed";
  return "suggested";
}

export function canCreateProposal(rows: PreviewRow[], answers: RowAnswers, fieldJobs: number, customJobs: number): boolean {
  return fieldJobs + customJobs > 0 || rows.some(({ key }) => answerOf(answers, key).value !== "no");
}

export function proposalCategories(rows: PreviewRow[]): ProposalCategory[] {
  const categories = new Map<string, ProposalCategory>();
  for (const row of rows) {
    const label = row.harmLabel?.trim() ? row.harmLabel : row.group;
    const category = categories.get(label);
    if (category) category.rows.push(row);
    else categories.set(label, { id: label, label, rows: [row] });
  }
  return [...categories.values()];
}

export function presenceFromProposal(rows: PreviewRow[], marks: Record<string, ProposalMark>): Record<string, "yes" | "no"> {
  const presence: Record<string, "yes" | "no"> = {};
  for (const { key } of rows) {
    if (marks[key] === "present") presence[key] = "yes";
    if (marks[key] === "removed") presence[key] = "no";
  }
  return presence;
}

export function markCategory(category: ProposalCategory, marks: Record<string, ProposalMark>, mark: ProposalMark) {
  const next = { ...marks };
  for (const { key } of category.rows) next[key] = mark;
  return next;
}

export function proposalSummary(rows: PreviewRow[], marks: Record<string, ProposalMark>) {
  let removed = 0;
  let needsCheck = 0;
  for (const { key } of rows) {
    if (marks[key] === "removed") removed++;
    else if (marks[key] !== "present") needsCheck++;
  }
  return { kept: rows.length - removed, needsCheck, removed };
}

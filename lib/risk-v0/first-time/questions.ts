// 「처음 만들어요」 화면 — 미리보기 행을 위험마다 한 질문으로 묶고, 묶음 답을 행 답(열쇠 → 있음·없음·모르겠음)으로 푼다.
export type Presence = "yes" | "no" | "unknown";
export type QuestionRow = {
  key: string; job: string; group: string; question: string;
  jobId?: string; originalJob?: string; harmCode?: string | null; harmLabel?: string; hazard?: string;
};
type QuestionItem = { key: string; job: string };
export type Question = { group: string; text: string; items: QuestionItem[] };
/** keys = 「어느 일에서요?」에서 고른 행 열쇠(「있어요」일 때만) */
export type GroupAnswer = { presence: Presence; keys?: string[] };

export function groupQuestions(rows: readonly QuestionRow[]): Question[] {
  const byGroup = new Map<string, Question>();
  for (const r of rows) {
    const group = r.hazard || r.group;
    const q = byGroup.get(group) ?? { group, text: r.hazard ? `‘${r.hazard}’ 이런 위험이 있나요?` : r.question, items: [] };
    q.items.push({ key: r.key, job: r.job });
    byGroup.set(group, q);
  }
  return [...byGroup.values()];
}

export const planQuestions = groupQuestions;

export function presenceFromGroupAnswers(questions: readonly Question[], answers: Readonly<Record<string, GroupAnswer>>): Record<string, Presence> {
  const out: Record<string, Presence> = {};
  for (const q of questions) {
    const a = answers[q.group];
    if (!a) continue;
    // 「있어요」인데 일을 안 골랐으면 전부 있음 — 위험을 조용히 빼지 않는다
    const picked = a.presence === "yes" && a.keys && a.keys.length > 0 ? new Set(a.keys) : null;
    for (const item of q.items) {
      out[item.key] = a.presence === "yes" ? (picked && !picked.has(item.key) ? "no" : "yes") : a.presence;
    }
  }
  return out;
}

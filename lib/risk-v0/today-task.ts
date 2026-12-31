// The one thing to do next on the start screen. Rules only, no AI, and it never writes.
import type { QualityFinding } from "@/lib/risk-v0/quality";

export type TodayTaskKind = "worker_reports" | "overdue_actions" | "open_cycle" | "share_result";
export type TodayTask = { kind: TodayTaskKind; cycleId: string; cycleLabel: string; count?: number; confirmed?: boolean; rowId?: string };
type Cycle = { id: string; cycle_label: string };
type Checked = { cycle: Cycle; findings: readonly QualityFinding[] };

export function todayTasks({ waiting, draft, emptyDraft, confirmed }: { waiting?: number; draft?: Checked; emptyDraft?: Cycle; confirmed?: Checked }): TodayTask[] {
  const about = (checked: Checked) => ({ cycleId: checked.cycle.id, cycleLabel: checked.cycle.cycle_label,
    ...(checked === confirmed ? { confirmed: true } : {}) });
  const tasks: TodayTask[] = [];
  const target = draft ?? (emptyDraft ? { cycle: emptyDraft, findings: [] } : confirmed);
  if (waiting && target) tasks.push({ kind: "worker_reports", ...about(target), count: waiting });
  for (const checked of [confirmed, draft]) {
    if (!checked) continue;
    // Rows are closed once confirmed. Only action records can still be updated there.
    const late = checked.findings.filter(f => f.ruleId === "RQ-R08" && (checked === draft || f.target.kind === "action")).map(f => f.target);
    // With no action record the date lives on the row itself, so open that row.
    const row = late.some(t => t.kind === "action") ? undefined : late.find(t => t.kind === "row");
    if (late.length) tasks.push({ kind: "overdue_actions", ...about(checked), count: late.length, ...(row?.kind === "row" ? { rowId: row.assessmentId } : {}) });
  }
  if (draft) tasks.push({ kind: "open_cycle", ...about(draft) });
  if (confirmed?.findings.some(f => f.ruleId === "RQ-S02")) tasks.push({ kind: "share_result", ...about(confirmed) });
  return tasks;
}

export function todayTaskText(task: TodayTask): { title: string; reason: string; action: string; why?: string } {
  const label = `「${task.cycleLabel}」`;
  switch (task.kind) {
    case "worker_reports":
      return { title: `받은 위험 ${task.count}건이 답을 기다려요`, action: "받은 위험 보기",
        reason: task.confirmed ? "내용을 먼저 확인해 주세요. 확정한 평가표에는 넣을 수 없어서, 넣을 위험이 있으면 새 평가표를 만들어야 해요."
          : "작업자가 알린 위험이에요. 새로 받은 것과 「아직 위험해요」라고 답한 것이 함께 들어 있어요.",
        why: "위험성평가에는 근로자를 참여시켜야 해요(산업안전보건법 제36조제2항)." };
    case "overdue_actions":
      return { title: `기한 지난 조치 ${task.count}건이 있어요`, action: "조치 확인하기",
        reason: `${label}에 기한이 지나 다시 확인할 조치가 있어요.`,
        why: "위험을 줄일 대책은 세우고 실제로 이행해야 해요(산업안전보건법 제36조제1항)." };
    case "open_cycle":
      return { title: "하던 평가표를 이어서 할까요?", action: "이어서 하기", reason: `${label} 평가표가 아직 확정 전이에요.` };
    case "share_result":
      return { title: "결과를 알린 기록을 채워 주세요", action: "공유 기록 남기기",
        reason: `${label} 결과를 작업자에게 모두 알렸는지 기록에서 확인할 수 없어요. 이미 알렸다면 기록만 남기면 돼요.`,
        why: "평가를 마치면 파악한 위험, 위험성 결정 결과, 개선대책과 이행 결과를 근로자에게 알려야 해요(산업안전보건법 시행규칙 제37조의3)." };
  }
}

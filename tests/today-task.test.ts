import { describe, expect, it } from "vitest";
import type { QualityFinding } from "@/lib/risk-v0/quality";
import { todayTasks, todayTaskText } from "@/lib/risk-v0/today-task";

const late = (kind: "row" | "action"): QualityFinding => ({ ruleId: "RQ-R08", level: "warning", message: "late", basis: [],
  target: kind === "row" ? { kind, assessmentId: "a", anchorRow: 1, hazardId: null } : { kind, actionId: "x", assessmentId: "a" } });
const unshared: QualityFinding = { ruleId: "RQ-S02", level: "warning", message: "share", basis: [], target: { kind: "cycle" } };
const checked = (id: string, findings: QualityFinding[] = []) => ({ cycle: { id, cycle_label: id }, findings });

describe("today's task", () => {
  it("puts waiting reports first, then late actions, the open cycle, and sharing", () => {
    expect(todayTasks({ waiting: 2, draft: checked("draft", [late("row"), late("action")]), confirmed: checked("done", [late("action"), unshared]) })
      .map(t => [t.kind, t.cycleId, t.count])).toEqual([
      ["worker_reports", "draft", 2], ["overdue_actions", "done", 1], ["overdue_actions", "draft", 2],
      ["open_cycle", "draft", undefined], ["share_result", "done", undefined]
    ]);
  });

  it("does not ask for a late row that can no longer be edited", () => {
    expect(todayTasks({ confirmed: checked("done", [late("row")]) })).toEqual([]);
  });

  it("says a report needs a new cycle when only a confirmed one is left", () => {
    const [task] = todayTasks({ waiting: 1, confirmed: checked("done") });
    expect(task).toMatchObject({ kind: "worker_reports", cycleId: "done", confirmed: true });
    expect(todayTaskText(task).reason).toContain("새 평가표를 만들어야 해요");
  });

  it("stays quiet with nothing to do or nowhere to open", () => {
    expect(todayTasks({ waiting: 0, confirmed: checked("done") })).toEqual([]);
    expect(todayTasks({ waiting: 3 })).toEqual([]);
  });
});

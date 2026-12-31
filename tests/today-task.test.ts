import { describe, expect, it, vi } from "vitest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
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

  it("opens the row when the late date has no action record, and an empty draft for new reports", () => {
    expect(todayTasks({ draft: checked("draft", [late("row")]) })[0]).toMatchObject({ kind: "overdue_actions", count: 1, rowId: "a" });
    expect(todayTasks({ draft: checked("draft", [late("row"), late("action")]) })[0]).not.toHaveProperty("rowId");
    expect(todayTasks({ waiting: 1, emptyDraft: { id: "empty", cycle_label: "empty" }, confirmed: checked("done") })[0])
      .toEqual({ kind: "worker_reports", cycleId: "empty", cycleLabel: "empty", count: 1 });
  });

  it("answers with the plain list when the extras are late or the report count is unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const list = (tasks: () => Promise<unknown>, waiting: () => Promise<number>) => handleLedgerApi(
      { listCycles: async () => ({ cycles: [{ id: "c" }] }), todayTasks: tasks } as never, "user",
      { method: "GET", segments: ["cycles"], body: {}, query: new URLSearchParams({ organizationId: "o", siteId: "s", today: "1" }) },
      { reports: { waiting } as never });
    const never = await list(() => new Promise(() => {}), async () => 2);
    expect(never).toEqual({ status: 200, body: { ok: true, cycles: [{ id: "c" }], waitingReports: 2 } });
    const unknown = await list(async () => [{ kind: "open_cycle" }], async () => { throw new Error("offline"); });
    expect(unknown).toEqual({ status: 200, body: { ok: true, cycles: [{ id: "c" }] } });
  }, 5_000);

  it("stays quiet with nothing to do or nowhere to open", () => {
    expect(todayTasks({ waiting: 0, confirmed: checked("done") })).toEqual([]);
    expect(todayTasks({ waiting: 3 })).toEqual([]);
  });
});

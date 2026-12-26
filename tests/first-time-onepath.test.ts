import { describe, expect, it, vi } from "vitest";
import { finishSteps, remainingReason } from "@/lib/risk-v0/first-time/finish";
import { assignmentChanges, commonAssignment, groupRisks, saveAssignments, stripGuide } from "@/lib/risk-v0/first-time/review";

it("resumes after a failed export without another participation or confirmation", async () => {
  const state = { joined: false, confirmed: false };
  const calls: string[] = [];
  const actions = {
    record: async () => { calls.push("record"); },
    join: async () => { calls.push("join"); },
    confirm: async () => { calls.push("confirm"); },
    download: vi.fn(async () => { calls.push("download"); }).mockRejectedValueOnce(new Error("offline"))
  };
  await expect(finishSteps(state, actions)).rejects.toMatchObject({ message: "평가는 확정했어요. 엑셀만 다시 받으면 돼요.", cause: expect.any(Error) });
  await finishSteps(state, actions);
  expect(calls).toEqual(["record", "join", "confirm", "download"]);
  expect(remainingReason(2, true)).toContain("근로자 참여 기록은 나중에 적을 예정");
});

it.each([
  ["record", "아직 저장하지 못했어요. 다시 눌러 주세요."],
  ["join", "아직 저장하지 못했어요. 다시 눌러 주세요."],
  ["confirm", "참여 기록까지 저장했어요. 다시 누르면 확정부터 이어서 해요."],
] as const)("shows progress after %s fails", async (step, message) => {
  const ok = async () => {};
  const actions = { record: ok, join: ok, confirm: ok, download: ok };
  const cause = new Error("offline");
  actions[step] = async () => { throw cause; };
  await expect(finishSteps({ joined: false, confirmed: false }, actions)).rejects.toMatchObject({ message, cause });
});

const guide = "준비 — 어떤 상황인지 현장에서 확인해 적어 주세요";
const rows = ["하", "상", "중", "상"].map((riskLevel, i) => ({
  id: String(i), fields: { process: "주방", hazard: i === 2 ? guide : "화상", owner: "Kim", due: "2026-01-01" },
  scale: { riskLevel }, defaultAssignment: i === 0
}));

describe("first-time review", () => {
  it("keeps unrated ordinary rows after the ranked rows", () => {
    const unranked = { ...rows[0], id: "unknown", scale: {} };
    expect(groupRisks([unranked, ...rows])[1].rows.map(row => row.id)).toEqual(["1", "3", "0", "unknown"]);
  });

  it("pauses for Retry-After, then halts the rest on repeated rate limiting", async () => {
    vi.useFakeTimers();
    try {
      const start: number[] = [];
      const run = saveAssignments(rows.map(({ id }) => ({ id, fields: { owner: "Lee" } })), {
        stop: () => false, progress: vi.fn(), reconcile: async item => item,
        write: async () => {
          start.push(Date.now());
          throw Object.assign(new Error("wait"), { status: 429, retryAfter: 3200 });
        }
      });
      await vi.runAllTimersAsync();
      expect(await run).toHaveLength(4);
      expect(start).toHaveLength(2);
      expect(start[1] - start[0]).toBeGreaterThanOrEqual(3200);
    } finally { vi.useRealTimers(); }
  });

  it("retains completed rows on stop and retries only after checking current values", async () => {
    const calls: string[] = [];
    const failed = await saveAssignments(rows.map(({ id }) => ({ id, fields: { owner: "Lee" } })), {
      stop: () => calls.length > 2, progress: vi.fn(),
      write: async ({ id }) => {
        calls.push(id);
        if (calls.length === 1) throw Object.assign(new Error("offline"), { status: 503 });
        if (id === "1") throw Object.assign(new Error("invalid"), { status: 400 });
      },
      reconcile: async item => item
    });
    expect(calls).toEqual(["0", "0", "1"]);
    expect(failed.map(item => item.id)).toEqual(["1", "2", "3"]);
  });
  it("groups field writing first and sorts levels stably", () => {
    expect(groupRisks(rows).map(group => group.rows.map(row => row.id))).toEqual([["2"], ["1", "3", "0"]]);
    expect(stripGuide(guide)).toBe("준비");
    expect(stripGuide(guide + " 추가")).toBe(guide + " 추가");
  });

  it("excludes manually cleared rows and unchanged defaults from the send count", () => {
    const cleared = { ...rows[0], id: "cleared", defaultAssignment: false, manualAssignment: true, fields: { owner: "", due: "" } };
    const blank = { ...cleared, id: "blank", manualAssignment: false };
    const missing = new Map([cleared, blank].map(row => [row.id, new Set(["RQ-R03", "RQ-R04"])]));
    expect(assignmentChanges([rows[0], cleared, blank], missing, rows[0].fields, null).map(r => r.id)).toEqual(["blank"]);
  });

  it("never counts a conflict or a partial write as saved", async () => {
    const progress = vi.fn();
    const preserved = vi.fn();
    const items = ["full", "partial", "changed"].map(id => ({ id, fields: { owner: "Lee", due: "2027-01-05" } }));
    const failed = await saveAssignments(items, {
      progress, preserved, stop: () => false,
      write: async item => {
        if (item.id === "changed") throw Object.assign(new Error("changed"), { status: 409 });
        return { ...item, fields: { ...item.fields, due: item.id === "partial" ? "" : item.fields.due } };
      },
      reconcile: async () => "preserved" as const
    });
    expect(failed).toEqual([]);
    expect(progress.mock.calls).toEqual([[1]]);
    expect(preserved.mock.calls.map(([row]) => row.id)).toEqual(["partial", "changed"]);
  });

  it("changes defaults and required blanks but keeps edited fields", () => {
    const targets = [...rows, { ...rows[0], id: "empty", defaultAssignment: false, fields: { owner: "", due: "later" } }];
    const missing = new Map([["empty", new Set(["RQ-R03"])]]);
    const values = { owner: "Lee", due: "" };
    expect(assignmentChanges(targets, missing, values, null)).toEqual([
      { id: "0", fields: { owner: "Lee" }, expectedAssignment: { owner: rows[0].fields.owner, due: rows[0].fields.due } }, { id: "empty", fields: { owner: "Lee" }, expectedAssignment: { owner: "", due: "later" } }
    ]);
    expect(assignmentChanges(targets, missing, values, "0").map(item => item.id)).toEqual(["empty"]);
  });

  it("limits starts and concurrent writes", async () => {
    vi.useFakeTimers();
    try {
      const start: number[] = [];
      let active = 0;
      const result = saveAssignments(rows.map(row => ({ id: row.id, fields: { owner: "Lee" } })), {
        stop: () => false, progress: vi.fn(), reconcile: async item => item,
        write: async () => {
          start.push(Date.now());
          expect(++active).toBeLessThanOrEqual(2);
          await new Promise(resolve => setTimeout(resolve, 600));
          active--;
        }
      });
      await vi.runAllTimersAsync();
      expect(await result).toEqual([]);
      expect(start).toHaveLength(4);
      expect(start.slice(1).every((time, i) => time - start[i] >= 250)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});

import { CARRY_KEY as key11, saveCarry as save11, readCarry as read11 } from "@/lib/risk-v0/first-time/carry";
it.each([12,18])("D12-%i drops old packets and keeps current ones readable", n => {
  const values = new Map<string,string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, removeItem: (k: string) => { values.delete(k); },
    setItem: (k: string, v: string) => { values.set(k,v); } };
  const answers = { business: "91002", jobs: [], presence: {} };
  if (n === 18) {
    save11(storage, { ...answers, typeId: "pub", customJobs: ["A", "B"] }, 1);
    expect(JSON.parse(values.get(key11)!).v).toBeGreaterThan(2);
  } else {
    storage.setItem("safeclaw:first-time-carry", JSON.stringify({ v: 1, savedAt: 1, answers }));
    expect(read11(storage, 2, () => true)).toBeNull();
    expect(values.has(key11)).toBe(false);
  }
});

it("D11-06 counts a rejected conditional write even when the other tab wrote the requested value", async () => {
  const progress = vi.fn(), preserved = vi.fn();
  const item = { id: "r", fields: { owner: "Lee" }, expectedAssignment: { owner: "Kim", due: "" } };
  const failures = await saveAssignments([item], {
    stop: () => false, progress, preserved,
    write: async () => { throw Object.assign(new Error("changed"), { status: 409 }); },
    reconcile: async () => null,
  });
  expect(failures).toEqual([]);
  expect(preserved).toHaveBeenCalledWith(item);
  expect(progress).not.toHaveBeenCalled();
});

it("D11-06 spaces bulk requests even when the first dispatch takes 50 ms", async () => {
  vi.useFakeTimers();
  try {
    const arrivals: number[] = [];
    const run = saveAssignments(rows.slice(0, 2).map(({ id }) => ({ id, fields: { owner: "Lee" } })), {
      stop: () => false, progress: vi.fn(), reconcile: async item => item,
      write: async () => {
        if (!arrivals.length) await new Promise<void>(resolve => setTimeout(resolve, 50));
        arrivals.push(Date.now());
      }
    });
    await vi.runAllTimersAsync();
    expect(await run).toEqual([]);
    expect(arrivals[1] - arrivals[0]).toBeGreaterThanOrEqual(250);
  } finally { vi.useRealTimers(); }
});

it.each([
  ["1줄만 바뀌고 멈춤", ["B", "A", "A", "A"], "A"], ["절반에서 멈춤", ["B", "B", "A", "A"], "A"],
  ["첫 줄만 실패", ["A", "B", "B"], "B"], ["모두 바뀜", ["B", "B"], "B"], ["빈칸이 더 많음", ["", "", "B"], "B"], ["모두 빈칸", ["", " "], ""],
])("윗줄 담당자는 직접 고친 줄까지 모든 줄에서 가장 많은 값이다: %s", (_, owners, expected) => {
  const rows = owners.map((owner, i) => ({ defaultAssignment: i % 2 === 0, fields: { owner, due: "2027-01-01" } }));
  expect(commonAssignment(rows).owner).toBe(expected);
});

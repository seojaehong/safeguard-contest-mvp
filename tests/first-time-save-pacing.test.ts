import { expect, it } from "vitest";
import { saveAssignments } from "@/lib/risk-v0/first-time/review";

// Measures when a write starts. Arrival times also include transport jitter, so they can be closer together.
it("starts bulk writes at least 250ms apart even while slow writes overlap", async () => {
  const starts: number[] = [];
  const items = Array.from({ length: 10 }, (_, i) => ({ id: String(i), fields: { owner: "합성 담당" } }));
  const failed = await saveAssignments(items, {
    write: async () => { starts.push(Date.now()); await new Promise(resolve => setTimeout(resolve, 310)); },
    reconcile: async () => null, progress: () => {}, stop: () => false,
  });
  expect(failed).toEqual([]);
  expect(starts).toHaveLength(10);
  expect(Math.min(...starts.slice(1).map((at, i) => at - starts[i]))).toBeGreaterThanOrEqual(250);
}, 15_000);

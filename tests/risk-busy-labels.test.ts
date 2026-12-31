import { describe, expect, it } from "vitest";
import { createBusyLabels } from "@/lib/risk-v0/busy-labels";

describe("진행 표시 — 겹친 작업이 모두 끝나야 풀린다", () => {
  it("먼저 끝난 작업이 아직 도는 작업의 표시를 지우지 않는다", () => {
    const shown: string[] = [];
    const labels = createBusyLabels((label) => shown.push(label));

    const endSave = labels.begin("acceptable");
    const endRead = labels.begin("photo-refresh");
    endRead();
    expect(shown.at(-1)).toBe("acceptable");
    endSave();
    expect(shown).toEqual(["acceptable", "photo-refresh", "acceptable", ""]);
  });

  it("끝내기를 두 번 불러도 한 번만 센다", () => {
    const shown: string[] = [];
    const labels = createBusyLabels((label) => shown.push(label));
    const endA = labels.begin("record");
    const endB = labels.begin("record");
    endA();
    endA();
    expect(shown.at(-1)).toBe("record");
    endB();
    expect(shown.at(-1)).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { ACTION_STATUSES, ACTION_TRANSITIONS, transitionError, type ActionStatus } from "@/lib/risk-v0/action-status";

const ok = (from: ActionStatus, to: ActionStatus, extra: Partial<Parameters<typeof transitionError>[0]> = {}) =>
  transitionError({ from, to, existingEvidence: 1, newEvidence: 0, checkedBy: "합성 확인자", checkedOn: "2026-11-23", ...extra });

describe("조치 상태 전이표(FR-07)", () => {
  it("허용 전이 = 예정→진행→증빙 제출→효과 확인 / 증빙 제출·효과 확인→재조치 / 재조치→진행", () => {
    const allowed = ACTION_STATUSES.flatMap((from) => ACTION_TRANSITIONS[from].map((to) => `${from}>${to}`));
    expect(allowed.sort()).toEqual(
      ["planned>in_progress", "in_progress>evidence_submitted", "evidence_submitted>effect_verified", "evidence_submitted>redo", "effect_verified>redo", "redo>in_progress"].sort()
    );
  });

  it("허용 전이는 통과, 그 밖의 모든 쌍(같은 상태 포함)은 거절", () => {
    for (const from of ACTION_STATUSES) {
      for (const to of ACTION_STATUSES) {
        const error = ok(from, to);
        if (ACTION_TRANSITIONS[from].includes(to)) expect(error, `${from}>${to}`).toBeNull();
        else expect(error, `${from}>${to}`).toMatch(/바꿀 수 없다/u);
      }
    }
  });

  it("증빙 제출·효과 확인은 증빙이 하나 이상, 효과 확인은 확인자·확인일", () => {
    expect(ok("in_progress", "evidence_submitted", { existingEvidence: 0, newEvidence: 0 })).toMatch(/증빙/u);
    expect(ok("in_progress", "evidence_submitted", { existingEvidence: 0, newEvidence: 1 })).toBeNull();
    expect(ok("evidence_submitted", "effect_verified", { checkedBy: " " })).toMatch(/확인자/u);
    expect(ok("evidence_submitted", "effect_verified", { checkedOn: "오늘" })).toMatch(/확인일/u);
  });

  it("모르는 상태(보류 등)는 거절", () => {
    expect(transitionError({ from: "planned", to: "on_hold", existingEvidence: 0, newEvidence: 0 })).toMatch(/모르는 상태/u);
  });
});

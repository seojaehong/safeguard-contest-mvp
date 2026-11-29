import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RiskWorkflowMenu, riskWorkflowSteps } from "@/components/RiskWorkflowMenu";

const start = { hasSource: false, hasRows: false, remaining: null, confirmed: false, downloadReady: false };

describe("risk assessment workflow", () => {
  it("locks later steps until the evaluation table and findings are available", () => {
    expect(riskWorkflowSteps(start).map((step) => Boolean(step.reason))).toEqual([false, true, true, true, true]);
    expect(riskWorkflowSteps({ ...start, hasSource: true }).map((step) => Boolean(step.reason))).toEqual([false, false, true, true, true]);
    expect(riskWorkflowSteps({ ...start, hasRows: true, remaining: 2 }).every((step) => !step.reason)).toBe(true);
  });

  it("shows the current step, locked reasons, and work left", () => {
    const render = (steps: ReturnType<typeof riskWorkflowSteps>) => renderToStaticMarkup(createElement(RiskWorkflowMenu, {
      current: "start", steps, onStep: () => undefined
    }));
    expect(render(riskWorkflowSteps(start))).toContain('aria-current="step"');
    expect(render(riskWorkflowSteps(start))).toContain("서식을 먼저 올려 주세요.");
    const ready = riskWorkflowSteps({ ...start, hasRows: true, remaining: 2 });
    expect(render(ready)).toContain("고칠 것 2");
    expect(render(ready)).toContain("평가표 확인");
    expect(render(ready)).not.toContain("원장");
    expect(riskWorkflowSteps({ ...start, hasRows: true, remaining: 0, confirmed: true, downloadReady: true }).map((step) => step.status)).toEqual(Array(5).fill("끝남"));
  });
});

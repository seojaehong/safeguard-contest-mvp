import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RiskWorkflowMenu, riskWorkflowSteps } from "@/components/RiskWorkflowMenu";
import { buildResultCards } from "@/lib/risk-v0/result-view";

const start = { hasSource: false, hasRows: false, remaining: null, confirmed: false, downloadReady: false };

describe("risk assessment workflow", () => {
  it("locks later steps until the evaluation table and findings are available", () => {
    expect(riskWorkflowSteps(start).map((step) => Boolean(step.reason))).toEqual([false, true, true, true, true]);
    expect(riskWorkflowSteps({ ...start, hasSource: true }).map((step) => Boolean(step.reason))).toEqual([false, false, true, true, true]);
    expect(riskWorkflowSteps({ ...start, hasRows: true })[2].reason).toBe("점검 결과를 먼저 불러와 주세요.");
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

describe("workspace step wiring", () => {
  it("exposes reading, round trip, and existing evidence at their workflow steps", () => {
    const source = readFileSync("components/RiskLedgerWorkspace.tsx", "utf8");
    const [review, results, fix, finish] = source.split(/<div id="risk-step-(?:review|results|fix|finish)"/u).slice(1);
    expect(review).toContain("실제 위험 문장 열");
    expect(review).toContain("판독 범위 다시 확인");
    expect(results).toContain("onFocus={openSourceCell}");
    expect(fix).toContain("수정 후 다시 점검");
    expect(fix).toContain("RowRiskEditor");
    expect(finish).toContain("내려받기 전 변경 확인");
    expect(finish).toContain("근로자 참여·공유 기록");
  });
  const source = readFileSync("components/RiskLedgerWorkspace.tsx", "utf8");

  it("keeps all five input panels mounted when going back", () => {
    for (const step of ["start", "review", "results", "fix", "finish"]) {
      expect(source).toContain(`id="risk-step-${step}" hidden={activeStep !== "${step}"}`);
    }
  });

  it("moves from file reading to table review and resets results for a different source", () => {
    expect(source).toMatch(/call<Registered>\("POST", "sources"[\s\S]*?resetResult\(\)[\s\S]*?setActiveStep\("review"\)/u);
    expect(source).toMatch(/function resetResult\(\) \{[\s\S]*?setQuality\(null\)[\s\S]*?setDownload\(null\)/u);
  });

  it("keeps exact assessment IDs when a result groups rows without an original cell", () => {
    const cards = buildResultCards({ findings: ["one", "two"].map((assessmentId) => ({
      ruleId: "RQ-X", level: "warning", message: "담당자를 확인해 주세요.", basis: [],
      target: { kind: "row", assessmentId, anchorRow: null, hazardId: null },
    })) });
    expect(cards[0]).toMatchObject({ editRows: [{ id: "one", label: "추가행" }, { id: "two", label: "추가행" }] });
  });

  it("wires 「처음 만들어요」 to the question flow and a standard download, and sends the sample to upload", () => {
    expect(source).toContain("처음 만들어요");
    expect(source).not.toContain("준비 중");
    expect(source).toContain("<RiskFirstTimeFlow");
    expect(source).toContain('"standard-exports"');
    const flow = readFileSync("components/RiskFirstTimeFlow.tsx", "utf8");
    expect(flow).toContain('"first-time-preview"');
    expect(flow).toContain('"first-time"');
    // 화면 번들에는 공정 코드를 싣지 않는다(질문 목록 서버 모듈을 import 하지 않는다)
    expect(flow).not.toContain("first-time/draft");
    expect(flow).not.toMatch(/T0\d{4}/u);
    const trial = readFileSync("components/RiskSampleTrial.tsx", "utf8");
    expect(trial).toContain("내 서식으로 같은 점검 하기");
    expect(trial).toContain("onOwnUpload");
  });
});

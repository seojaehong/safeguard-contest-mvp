import { expect, it } from "vitest";
import { BUILTIN_SPECS } from "@/lib/risk-v0/scale-spec";
import { evaluateQuality, type QualityInput } from "@/lib/risk-v0/quality";
import { parseParticipation } from "@/lib/risk-v0/legal-records";
import { suggestTarget } from "@/lib/risk-v0/sheet-binding";

function sample(): QualityInput {
  const spec = BUILTIN_SPECS.checklist_v1;
  return {
    today: "2027-04-10", cycle: { conductedFrom: "2027-04-01", personInCharge: "관리자" },
    scales: [{ id: "s", axes: spec.axes, formula: null, scaleKey: "checklist_v1", spec }],
    rows: [{ id: "a", hazardId: null, anchorRow: null, scaleId: "s", acceptable: "unacceptable",
      fields: { hazard: "접촉", controlMeasure: "칸막이" }, scale: { riskLevel: "미흡" } }],
    actions: [], sharing: [], participation: []
  };
}

it("안내서 28~29쪽 대표 요구 후 불참·미확인 경고와 협의 기록", () => {
  const x = sample();
  for (const requested of [true, false]) {
    for (const participated of [false, null, true]) {
      x.participation = [{ stage: "risk_determination", method: "survey", walkthroughExceptionReason: null,
        workerRepRequested: requested, workerRepParticipated: participated, participantCount: 2 }];
      const warned = evaluateQuality(x).some(f => f.ruleId === "RQ-P05");
      expect(warned).toBe(requested && !participated);
    }
  }
  const input = { stage: "risk_determination", method: "survey", heldAt: x.today, participantCount: 2,
    workerRepRequested: true, consultation: "오전 / 포장 / 면담", note: "회의록" };
  const parsed = parseParticipation(input);
  expect(parsed).toMatchObject({ value: { note: expect.stringContaining(input.consultation) } });
  expect(parsed).toMatchObject({ value: { note: expect.stringContaining(input.note) } });
  expect(parseParticipation({ ...input, note: "가".repeat(2000) })).toHaveProperty("errors");
});

it("요구 여부 미기재(P04)와 요구 후 미확인(P05)은 같은 기록 집합을 보아 동시에 나지 않는다", () => {
  const x = sample();
  x.participation = [
    { stage: "risk_determination", method: "survey", walkthroughExceptionReason: null, workerRepRequested: null, participantCount: 2 },
    { stage: "risk_determination", method: "survey", walkthroughExceptionReason: null, workerRepRequested: true, workerRepParticipated: false, participantCount: 0 }
  ];
  const ids = evaluateQuality(x).map(f => f.ruleId);
  expect(ids).toContain("RQ-P05");
  expect(ids).not.toContain("RQ-P04");
  expect(parseParticipation({ stage: "risk_determination", method: "survey", heldAt: x.today, participantCount: 2, consultation: { a: 1 } })).toHaveProperty("errors");
});

it("안내서 53~55쪽 잠정조치 및 이행 후 감소 확인은 경고만 발생", () => {
  const x = sample();
  const checks = () => evaluateQuality(x).filter(f => ["RQ-R17", "RQ-R18"].includes(f.ruleId)).map(f => [f.ruleId, f.level]);
  expect(checks()).toEqual([["RQ-R17", "warning"]]);
  const row = x.rows[0];
  row.fields.interimMeasure = "출입 통제";
  expect(checks()).toEqual([]);
  row.fields.completedDate = x.today;
  expect(checks()).toEqual([["RQ-R18", "warning"]]);
  row.fields.verificationDate = x.today;
  row.scale.residualRiskLevel = "적정";
  expect(checks()).toEqual([]);
  row.scale.residualRiskLevel = "미흡";
  expect(checks()).toEqual([["RQ-R18", "warning"]]);
  x.actions.push({ id: "z", assessmentId: "a", status: "evidence_submitted", measure: "차단", controlStage: null, owner: "현장", dueOn: null });
  expect(checks()).toEqual([["RQ-R18", "warning"]]);
  x.actions[0].status = "effect_verified";
  row.scale.residualRiskLevel = "적정";
  expect(checks()).toEqual([]);
  expect(suggestTarget("잠정조치")).toBe("field:interimMeasure");
  expect(suggestTarget("이행 확인 / 확인 일자")).toBe("field:verificationDate");
});

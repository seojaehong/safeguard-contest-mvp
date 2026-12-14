import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyRiskInput, BUILTIN_SPECS, suggestScale, withinBoundary } from "@/lib/risk-v0/scale-spec";
import { suggestTarget } from "@/lib/risk-v0/sheet-binding";
import { evaluateQuality, type QualityInput } from "@/lib/risk-v0/quality";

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

it.each([["적정", "미흡"], ["O", "X"]])("안내서 36~37쪽 체크리스트 %s/%s 판독·저장·점검", (good, bad) => {
  const spec = BUILTIN_SPECS.checklist_v1;
  expect(suggestScale([{ header: "조치 여부", target: "scale:riskLevel", samples: [good, bad] }])?.id).toBe("checklist_v1");
  expect(suggestScale([good, bad].map(value => ({ header: "조치 여부 / " + value, target: "check", samples: ["√"] })))?.id).toBe("checklist_v1");
  for (const level of [good, bad, "?"]) {
    const x = sample();
    x.rows[0].scale.riskLevel = level;
    expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05")).toBe(level === "?");
    if (level === "?") continue;
    expect(suggestTarget("조치 여부 / " + level)).toBe("check");
    expect(applyRiskInput(spec, { riskLevel: level }, {}).errors).toEqual([]);
    expect(withinBoundary(spec, { level })).toBe(level === good);
  }
  expect(suggestTarget("조치 여부")).toBe("scale:riskLevel");
});

const workspace = readFileSync("components/RiskLedgerWorkspace.tsx", "utf8");

it("안내서 61쪽 보존은 이행일과 구분한 수립 완료 다음 날부터 3년", () => {
  expect(workspace).toContain("개선대책 수립 완료일");
  expect(workspace).toContain("수립을 완료한 다음 날부터 3년");
  expect(workspace).not.toContain("감소대책 완료일");
  expect(workspace).toContain("measuresCompletedOn: completedOn");
});

import { parseParticipation } from "@/lib/risk-v0/legal-records";

it("안내서 28~29쪽 대표 요구 후 불참·미확인 경고와 협의 기록", () => {
  const x = sample();
  for (const requested of [true, false]) {
    for (const participated of [false, null, true]) {
      x.participation = [{ stage: "risk_determination", method: "survey", walkthroughExceptionReason: null,
        workerRepRequested: requested, workerRepParticipated: participated, participantCount: 2 }];
      expect(evaluateQuality(x).some(f => f.ruleId === "RQ-P04" && f.level === "warning")).toBe(requested && !participated);
    }
  }
  const input = { stage: "risk_determination", method: "survey", heldAt: x.today, participantCount: 2,
    workerRepRequested: true, consultation: "오전 / 포장 / 면담", note: "회의록" };
  const parsed = parseParticipation(input);
  expect(parsed).toMatchObject({ value: { note: expect.stringContaining(input.consultation) } });
  expect(parsed).toMatchObject({ value: { note: expect.stringContaining(input.note) } });
  expect(parseParticipation({ ...input, note: "가".repeat(2000) })).toHaveProperty("errors");
});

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

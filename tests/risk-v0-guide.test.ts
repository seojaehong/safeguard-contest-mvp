import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyRiskInput, BUILTIN_SPECS, specFromRow, suggestScale, withinBoundary } from "@/lib/risk-v0/scale-spec";
import { isResultSharingMethod, parseParticipation, parseSharing, PARTICIPATION_STAGES, recordProgress, SHARING_METHODS } from "@/lib/risk-v0/legal-records";
import { exportNotices } from "@/components/risk-finish/export-notices";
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

it("안내서 27·58~60쪽 일정만 알리면 신규·변경 결과 경고 유지, 일곱 방법은 네 항목 확인 후 인정", () => {
  const x = sample();
  x.sharing = [{ timing: "before", forNewOrChangedWorkers: true }];
  const warnings = () => evaluateQuality(x).filter(f => f.ruleId.startsWith("RQ-S")).map(f => f.ruleId);
  expect(warnings()).toEqual(["RQ-S02", "RQ-S03"]);
  for (const { key: method } of SHARING_METHODS) {
    for (const resultConfirmed of [false, true]) {
      const parsed = parseSharing({ method, timing: "after", sharedAt: x.today, audience: "생산팀", methodDetail: "현장 공지",
        audienceCount: 2, resultConfirmed, forNewOrChangedWorkers: true });
      if ("errors" in parsed) throw Error(JSON.stringify(parsed.errors));
      expect(isResultSharingMethod(parsed.value)).toBe(resultConfirmed);
      expect(isResultSharingMethod({ ...parsed.value, audience_count: 0 })).toBe(false);
      x.sharing = [{ timing: "after", resultSharingMethod: isResultSharingMethod(parsed.value), forNewOrChangedWorkers: true }];
      expect(warnings()).toEqual(resultConfirmed ? ["RQ-S01"] : ["RQ-S01", "RQ-S02", "RQ-S03"]);
    }
  }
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

it("안내서 61쪽 보존 기록 다섯 묶음은 빈 값·0명·일부 단계·예정만으로 채워지지 않는다", () => {
  const [row] = sample().rows;
  const people = PARTICIPATION_STAGES.map(({ key }) => ({ stage: key, participant_count: 1, participant_roles: "조립반",
    held_at: "2027-03-01", worker_rep_requested: false, worker_rep_participated: null }));
  const cycle = { conducted_from: "2027-03-01", person_in_charge: "관리자" };
  const progress = () => recordProgress(cycle, people, [row], []).map(item => item.recorded);
  expect(recordProgress(null, [], [], []).map(item => item.recorded)).toEqual(Array(5).fill(false));
  expect(progress()).toEqual([true, true, true, true, false]);
  row.fields.completedDate = "2027-03-02";
  expect(progress()).toEqual(Array(5).fill(true));
  people[0].participant_count = 0;
  row.fields.hazard = " ";
  row.scale.riskLevel = "";
  cycle.person_in_charge = " ";
  expect(progress()).toEqual([false, false, false, false, true]);
  people.shift();
  expect(progress()[1]).toBe(false);
  expect(workspace).not.toContain("법에서 남기라는 기록 3가지");
  expect(workspace).toContain("명단·서명부");
});

it("안내서 58~60쪽 자료에서 빠진 항목·넘침·작업자 경고는 지우지 않는다", () => {
  expect(exportNotices({})).toEqual([]);
  const text = exportNotices({ omitted: ["누락1"], picks: [{ omitted: ["누락2"] }],
    overflowEstimates: [{ slide: 2, ref: "대상", field: "measures" }], warnings: ["직접 확인"] }).join(" ");
  for (const item of ["누락1", "누락2", "2", "대상", "대책", "직접 확인"]) expect(text).toContain(item);
  expect(workspace).toContain("exportNotices(");
});

it("안내서 36~37쪽 이전 회차 내장 체크리스트도 새 표기를 받되 자체 경계를 보존한다", () => {
  const stored = { id: "s", scale_key: "checklist_v1", name: "이전 체크리스트", formula: null,
    axes: [{ key: "riskLevel", label: "결과", values: ["적정", "보완", "○", "X"] }],
    acceptable_boundary: { acceptableGrades: ["적정", "○"] } };
  const spec = specFromRow(stored);
  const x = sample();
  x.scales[0] = { ...x.scales[0], axes: stored.axes, spec };
  expect(applyRiskInput(spec, { riskLevel: "미흡" }, {}).errors).toEqual([]);
  expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05")).toBe(false);
  expect(spec.acceptableBoundary).toEqual(stored.acceptable_boundary);
  expect(withinBoundary(spec, { level: "O" })).toBe(false);
  const own = specFromRow({ ...stored, acceptable_boundary: { acceptableGrades: ["적정"] } });
  expect(withinBoundary(own, { level: "O" })).toBe(false);
  expect(specFromRow({ ...stored, scale_key: "custom" }).axes).toEqual(stored.axes);
  expect(stored.axes[0].values).not.toContain("미흡");
});

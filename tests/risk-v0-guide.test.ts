import { expect, it } from "vitest";
import { applyRiskInput, BUILTIN_SPECS, specFromRow, suggestScale, withinBoundary } from "@/lib/risk-v0/scale-spec";
import { evaluateQuality, retentionProgress, type QualityInput } from "@/lib/risk-v0/quality";
import { parseParticipation } from "@/lib/risk-v0/legal-records";
import { PARTICIPATION_STAGES } from "@/lib/risk-v0/quality";
import { suggestTarget } from "@/lib/risk-v0/sheet-binding";

function sample(): QualityInput {
  const spec = BUILTIN_SPECS.checklist_v1;
  return {
    today: "2027-04-10", cycle: { conductedFrom: "2027-04-01", personInCharge: "관리자" },
    scales: [{ id: "s", axes: spec.axes, formula: null, scaleKey: "checklist_v1", spec }],
    rows: [{ id: "a", hazardId: null, anchorRow: null, scaleId: "s", acceptable: "unacceptable",
      fields: { hazard: "접촉", controlMeasure: "칸막이" }, scale: { riskLevel: "보완" } }],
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
  row.scale.residualRiskLevel = "보완 ";
  expect(checks()).toEqual([["RQ-R18", "warning"]]);
  x.actions.push({ id: "z", assessmentId: "a", status: "evidence_submitted", measure: "차단", controlStage: null, owner: "현장", dueOn: null });
  expect(checks()).toEqual([["RQ-R18", "warning"]]);
  x.actions[0].status = "effect_verified";
  row.scale.residualRiskLevel = "적정";
  expect(checks()).toEqual([]);
  expect(suggestTarget("잠정조치")).toBe("field:interimMeasure");
  expect(suggestTarget("이행 확인 / 확인 일자")).toBe("field:verificationDate");
});

it("안내서 53~55쪽 표본은 등록된 체크리스트 값만 쓴다(RQ-R05 없음)", () => {
  const x = sample();
  x.rows[0].scale.residualRiskLevel = "적정";
  expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05")).toBe(false);
});

it("안내서 53~55쪽 미래·역순 날짜는 이행 증거가 아니다", () => {
  const checks = (completedDate: string, verificationDate: string) => {
    const x = sample();
    Object.assign(x.rows[0].fields, { completedDate, verificationDate });
    x.rows[0].scale.residualRiskLevel = "적정";
    return evaluateQuality(x).filter(f => ["RQ-R17", "RQ-R18"].includes(f.ruleId)).map(f => f.ruleId);
  };
  expect(checks("2027-04-05", "2027-04-01")).toEqual(["RQ-R18"]); // 확인일이 완료일보다 앞섬
  expect(checks("2027-04-05", "2027-04-30")).toEqual(["RQ-R18"]); // 확인일이 오늘 뒤
  expect(checks("", "2029-12-17")).toEqual(["RQ-R17"]); // 미래 확인일만
  expect(checks("2027-04-30", "")).toEqual(["RQ-R17"]); // 미래 완료일만 — 아직 이행 전
  expect(checks("2027-04-05", "2027-04-06")).toEqual([]);
  expect(checks("2/30", "")).toEqual(["RQ-R17"]); // 없는 날짜
  expect(checks("4. 30.", "")).toEqual(["RQ-R18"]);
});

it("안내서 53~55쪽 개선 전후가 같으면 허용 여부 미정·조건부여도 감소 확인 경고", () => {
  for (const acceptable of ["unknown", "conditional", "acceptable"] as const) {
    const x = sample();
    Object.assign(x.rows[0], { acceptable });
    Object.assign(x.rows[0].fields, { completedDate: "2027-04-05", verificationDate: "2027-04-06" });
    x.rows[0].scale.residualRiskLevel = " 보완";
    const r18 = evaluateQuality(x).some(f => f.ruleId === "RQ-R18");
    expect(r18, acceptable).toBe(acceptable !== "acceptable");
  }
});

it("안내서 53~55쪽 머리글: 잠정조치 내용만 잠정조치 칸, 점검 확인일은 이행 확인일이 아니다", () => {
  expect(suggestTarget("잠정조치 담당자")).toBe("field:owner");
  expect(suggestTarget("임시조치 예정일")).toBe("field:due");
  expect(suggestTarget("잠정조치 완료일")).toBe("field:completedDate");
  expect(suggestTarget("점검 확인일")).toBe("unbound");
  expect(suggestTarget("최초 확인일")).toBe("unbound");
  expect(suggestTarget("개선후 확인일")).toBe("scale:residualRiskLevel");
  expect(suggestTarget("위험 감소 확인일")).toBe("field:verificationDate");
});

it.each([["적정", "미흡"], ["O", "X"]])("안내서 36~37쪽 체크리스트 %s/%s 판독·저장·점검", (good, bad) => {
  const spec = BUILTIN_SPECS.checklist_v1;
  expect(suggestScale([{ header: "위험성 확인 결과", target: "scale:riskLevel", samples: [good, bad] }])?.id).toBe("checklist_v1");
  for (const level of [good, bad, "?"]) {
    const x = sample();
    x.rows[0].scale.riskLevel = level;
    expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05")).toBe(level === "?");
    if (level === "?") continue;
    expect(applyRiskInput(spec, { riskLevel: level }, {}).errors).toEqual([]);
    expect(withinBoundary(spec, { level })).toBe(level === good);
  }
  expect(suggestTarget("위험성 확인 결과")).toBe("scale:riskLevel");
});

it("안내서 36~37쪽 적정·미흡 두 열은 점검 열로 묶고 체크리스트로 추천", () => {
  expect(suggestScale(["적정", "미흡"].map(value => ({ header: "점검 결과 / " + value, target: "check", samples: ["√"] })))?.id).toBe("checklist_v1");
  expect(suggestTarget("점검 결과 / 미흡")).toBe("check");
  expect(suggestScale(["양호", "불량"].map(value => ({ header: value, target: "check", samples: ["√"] })))?.id).not.toBe("checklist_v1");
});

it("안내서 36~37쪽 조치 여부·단독 O/X 머리글은 묶지 않는다(완료 여부·좌표 열 보호)", () => {
  expect(suggestTarget("조치 여부")).not.toBe("scale:riskLevel");
  for (const header of ["O", "X", "좌표 / X", "조치 여부 / O"]) expect(suggestTarget(header), header).not.toBe("check");
});

it("안내서 36~37쪽 이전 회차 내장 체크리스트는 O·미흡 값을 받되 허용 경계는 넓히지 않는다", () => {
  const stored = { id: "s", scale_key: "checklist_v1", name: "이전 체크리스트", formula: null,
    axes: [{ key: "riskLevel", label: "결과", values: ["적정", "보완", "○", "X"] }],
    acceptable_boundary: { acceptableGrades: ["적정", "○"] } };
  const spec = specFromRow(stored);
  for (const level of ["O", "미흡"]) {
    const x = sample();
    x.scales[0] = { ...x.scales[0], axes: stored.axes, spec };
    x.rows[0].scale.riskLevel = level;
    expect(applyRiskInput(spec, { riskLevel: level }, {}).errors, level).toEqual([]);
    expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05"), level).toBe(false);
  }
  expect(withinBoundary(spec, { level: "O" })).toBe(false); // 경계는 사람이 정한다
  expect(specFromRow({ ...stored, scale_key: "custom" }).axes).toEqual(stored.axes);
  expect(stored.axes[0].values).not.toContain("미흡");
  // 내장 값이 아닌 자체 축(예/아니오)은 넓히지 않아 O 는 여전히 RQ-R05
  const own = { ...stored, axes: [{ key: "riskLevel", label: "결과", values: ["예", "아니오"] }] };
  const x = sample();
  x.scales[0] = { ...x.scales[0], axes: own.axes, spec: specFromRow(own) };
  x.rows[0].scale.riskLevel = "O";
  expect(evaluateQuality(x).some(f => f.ruleId === "RQ-R05")).toBe(true);
  expect(() => specFromRow({ ...stored, acceptable_boundary: { acceptableGrades: {} } })).not.toThrow();
});

it("안내서 61쪽 보존 항목 다섯은 빈 값·0명·일부 단계·대표 미확인·미래 완료일로 채워지지 않는다", () => {
  const x = sample();
  const row = x.rows[0];
  x.participation = PARTICIPATION_STAGES.map(({ key }) => ({ stage: key, method: "survey", walkthroughExceptionReason: null,
    workerRepRequested: false as boolean | null, workerRepParticipated: null as boolean | null, participantCount: 1 }));
  x.cycle = { conductedFrom: "2027-03-01", personInCharge: "관리자" };
  const progress = () => retentionProgress(x).map((item) => item.recorded);
  expect(retentionProgress({ ...sample(), cycle: { conductedFrom: null, personInCharge: null }, rows: [] }).map((item) => item.recorded)).toEqual(Array(5).fill(false));
  expect(progress()).toEqual([true, true, true, true, false]);
  row.fields.completedDate = "2027-04-30"; // 미래 완료일은 이행 결과가 아니다
  expect(progress()[4]).toBe(false);
  row.fields.verificationDate = "2027-04-01"; // 확인일이 미래 완료일보다 앞서도 아니다(RQ-R17 과 같은 판정)
  expect(progress()[4]).toBe(false);
  row.fields.verificationDate = "";
  row.fields.completedDate = "4. 5."; // 연도 없는 실제 날짜는 이행으로 인정(품질 점검과 같음)
  expect(progress()).toEqual(Array(5).fill(true));
  x.participation[0].workerRepRequested = true; // 요구했는데 참여 미확인
  expect(progress()[1]).toBe(false);
  x.participation[0].workerRepParticipated = true;
  expect(progress()[1]).toBe(true);
  x.actions = [{ id: "z", assessmentId: "a", status: "in_progress", measure: "차단", controlStage: null, owner: "현장", dueOn: null }];
  expect(progress()[4]).toBe(false);
  x.actions = [];
  x.participation[0].participantCount = 0;
  row.fields.hazard = " ";
  row.scale.riskLevel = "";
  x.cycle.personInCharge = " ";
  expect(progress()).toEqual([false, false, false, false, true]);
});

it("안내서 61쪽 보존 항목 — 대표 요구 여부는 0명 기록까지, 추가 조치 없음은 허용 경계, 위험성은 지금 척도로", () => {
  const x = sample();
  x.participation = [...PARTICIPATION_STAGES.map(({ key }) => ({ stage: key, method: "survey", walkthroughExceptionReason: null, workerRepRequested: null, participantCount: 1 })),
    { stage: "risk_determination", method: "survey", walkthroughExceptionReason: null, workerRepRequested: false, participantCount: 0 }];
  expect(retentionProgress(x)[1].recorded).toBe(true);
  // 체크리스트 「적정」(허용 경계 안)·허용 여부 미정·「추가 조치 없음」 → 이행 결과로 인정(RQ-R03·R04 가 안 나는 것과 같음)
  Object.assign(x.rows[0], { acceptable: "unknown" });
  x.rows[0].scale.riskLevel = "적정";
  x.rows[0].fields.controlMeasure = "추가 조치 없음";
  expect(retentionProgress(x)[4].recorded).toBe(true);
  expect(evaluateQuality(x).some((f) => ["RQ-R03", "RQ-R04"].includes(f.ruleId))).toBe(false);
  // OPS 값(needsImprovement)이 남아 있어도 지금 척도가 등급 척도면 위험성 수준 칸을 본다
  x.rows[0].scale.riskLevel = "";
  x.rows[0].ops = { needsImprovement: "no" };
  expect(retentionProgress(x)[3].recorded).toBe(false);
  const ops = BUILTIN_SPECS.direct_v1;
  x.scales = [{ id: "s", axes: ops.axes, formula: null, scaleKey: "direct_v1", spec: ops }];
  expect(retentionProgress(x)[3].recorded).toBe(true);
});

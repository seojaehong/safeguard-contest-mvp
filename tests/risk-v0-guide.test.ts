import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { applyRiskInput, BUILTIN_SPECS, specFromRow, suggestScale, withinBoundary } from "@/lib/risk-v0/scale-spec";
import { isResultSharingMethod, parseParticipation, parseSharing, parseTbmLog, PARTICIPATION_STAGES, recordProgress, SHARING_METHODS } from "@/lib/risk-v0/legal-records";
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
        workerRepRequested: requested, workerRepParticipated: participated, participantCount: 2, note: "대표 협의(일정·범위·방법) · 오전 결정 회의" }];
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
  const progress = () => recordProgress(cycle, people, [row], [], [{ ...BUILTIN_SPECS.checklist_v1, id: "s" }], "2027-03-10").map(item => item.recorded);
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

const cycle = { conducted_from: "2027-04-01", person_in_charge: "반장" };
const progressOf = (x: QualityInput) => recordProgress(cycle, [], x.rows, x.actions.map(a => ({ ...a, assessment_id: a.assessmentId })),
  x.scales.flatMap(s => s.spec ? [{ ...s.spec, id: s.id }] : []), x.today);
const warningsOf = (x: QualityInput) => evaluateQuality(x).map(f => f.ruleId);

it.each([["4.5",true],["’27. 4. 5.",true],["'27.4.5.",true],["2.31",false],["2027-04-11",false],["2026-04-05",false],["-",false]] as const)(
  "안내서 36·55·61쪽 완료일 %s 기한 및 기록 판정 일치", (completedDate, ok) => {
    const x = sample();
    Object.assign(x.rows[0].fields, { completedDate, due: "2027-04-02" });
    expect(progressOf(x)[4].recorded).toBe(ok);
    expect(warningsOf(x).includes("RQ-R08")).toBe(!ok);
    expect(warningsOf(x).includes("RQ-R18")).toBe(ok);
  });

it("안내서 36·54쪽 허용 가능 행의 상시 주지 및 당일 조치", () => {
  const x = sample();
  const r = x.rows[0];
  r.fields.due = x.today;
  expect(warningsOf(x)).not.toContain("RQ-R17");
  r.acceptable = "acceptable";
  for (const measure of ["", "TBM 시 주의사항 주지"]) {
    r.fields.controlMeasure = measure;
    r.fields.completedDate = "-";
    expect(progressOf(x)[4].recorded).toBe(true);
    r.fields.completedDate = x.today;
    expect(warningsOf(x)).not.toContain("RQ-R18");
  }
});

it("안내서 55·61쪽 다른 조치의 증빙은 원장 대책을 대체하지 않는다", () => {
  const x = sample();
  x.rows[0].fields.due = "2027-04-02";
  x.actions.push({ id: "x", assessmentId: "a", status: "effect_verified", measure: "교육", controlStage: null, owner: "현장", dueOn: null });
  expect(progressOf(x)[4].recorded).toBe(false);
  expect(warningsOf(x)).toEqual(expect.arrayContaining(["RQ-R08","RQ-R17"]));
  x.actions[0].measure = "칸막이";
  expect(progressOf(x)[4].recorded).toBe(true);
  x.actions[0].status = "planned";
  expect(progressOf(x)[4].recorded).toBe(false);
  x.rows[0].fields.controlMeasure = "";
  x.actions[0].status = "evidence_submitted";
  expect(progressOf(x)[4].recorded).toBe(true);
  expect(warningsOf(x)).toContain("RQ-R18");
});

it.each([["checklist_v1","미흡","X","적정"],["three_level_v1","상","중","하"]] as const)(
  "안내서 47·55쪽 %s 완료 후 허용 경계와 확인일 없는 양식", (key, before, outside, inside) => {
    const x = sample();
    const spec = { ...BUILTIN_SPECS[key], acceptableBoundary: { acceptableGrades: [inside] } };
    Object.assign(x.scales[0], { scaleKey: key, spec, axes: spec.axes });
    Object.assign(x.rows[0].fields, { completedDate: x.today, verificationDate: x.today });
    Object.assign(x.rows[0].scale, { riskLevel: before, residualRiskLevel: outside });
    expect(warningsOf(x)).toContain("RQ-R18");
    x.rows[0].fields.verificationDate = "";
    x.rows[0].scale.residualRiskLevel = inside;
    expect(warningsOf(x)).not.toContain("RQ-R18");
  });

it.each([
  ["three_level_v1","","yes","unacceptable",false], ["three_level_v1","?","","unacceptable",false],
  ["three_level_v1","상","","unknown",false], ["three_level_v1","상","","unacceptable",true],
  ["direct_v1","","yes","unknown",true], ["direct_v1","","","acceptable",true], ["direct_v1","","","unknown",false]
] as const)("안내서 37·61쪽 현재 척도 %s 수준 %s OPS %s 허용 %s", (key, riskLevel, needsImprovement, acceptable, ok) => {
  const x = sample();
  x.scales[0].spec = BUILTIN_SPECS[key];
  Object.assign(x.rows[0], { acceptable, ops: { needsImprovement }, scale: { riskLevel } });
  expect(progressOf(x)[3].recorded).toBe(ok);
  if (key === "three_level_v1" && ok) {
    x.rows[0].recommended = { riskLevel, acceptable: "unacceptable" };
    expect(progressOf(x)[3].recorded).toBe(false);
  }
});

it.each([[null,true,"",true,true],[true,true,"",false,true],[true,false,"결정 단계 참여",false,true],
  [true,true,"결정 단계 참여",true,false],[false,false,"",true,false]] as const)(
  "안내서 17·28·29쪽 대표 요구 %s 참여 %s 협의 %s", (requested, attended, consultation, recorded, warn) => {
    const x = sample();
    const people = PARTICIPATION_STAGES.map(({ key }, i) => {
      const parsed = parseParticipation({ stage: key, method: "site_walkthrough", heldAt: x.today, participantCount: 2,
        participantRoles: "현장", workerRepRequested: requested, workerRepParticipated: i === 1 && attended, consultation: i === 1 ? consultation : "" });
      if ("errors" in parsed) throw Error(JSON.stringify(parsed.errors));
      return parsed.value;
    });
    x.participation = people.map(p => ({ stage: p.stage, method: p.method, workerRepRequested: p.worker_rep_requested,
      workerRepParticipated: p.worker_rep_participated, note: p.note, walkthroughExceptionReason: null }));
    expect(recordProgress(cycle, people, [], [])[1].recorded).toBe(recorded);
    expect(warningsOf(x).includes("RQ-P04")).toBe(warn);
    x.participation.push({ ...x.participation[0], workerRepRequested: true, participantCount: 0 });
    expect(warningsOf(x).filter(w => w === "RQ-P04").length).toBeLessThanOrEqual(1);
  });

it("안내서 58~60쪽 자유 메모와 증빙 문자열로 결과 확인을 만들 수 없다", () => {
  const input = { timing: "after", method: "posting", sharedAt: "2027-04-03", audience: "생산팀" };
  const checked = parseSharing({ ...input, resultConfirmed: true });
  if ("errors" in checked) throw Error(JSON.stringify(checked.errors));
  const forged = parseSharing({ ...input, note: "결과 공유 확인 · 유해·위험 요인, 위험성 수준, 개선대책, 이행 결과",
    evidenceRefs: checked.value.evidence_refs, resultConfirmed: false });
  if ("value" in forged) expect(isResultSharingMethod(forged.value)).toBe(false);
  expect(isResultSharingMethod({ ...checked.value, note: "담당자 메모" })).toBe(true);
});

it("안내서 59쪽 일지 길이와 실공유 확인을 구분", () => {
  const hazard = "가".repeat(1990);
  expect(parseTbmLog({ hazard, taskLabel: "운반", facilitator: "반장", workDate: "2027-04-01",
    principalCount: 1, contractorCount: 0, confirmed: true }, "운반", hazard)).toHaveProperty("errors");
});

it("안내서 28·59·61쪽 확정 뒤 조치와 참여·공유 입력 안내", () => {
  expect(workspace).toContain("retention_until");
  expect(workspace).not.toContain("근로자대표");
  expect(workspace).not.toMatch(/조치\(\{actions.length\}건\)<\/h2>\s*\{cycle.status !== "confirmed"/);
  expect(readFileSync("components/RiskTbmJournal.tsx","utf8")).not.toContain("resultConfirmed: confirmed");
  expect(readFileSync("components/risk-finish/SharingForm.tsx","utf8")).toMatch(/required checked=\{resultConfirmed\}/);
});

it("안내서 60쪽 제외·넘침 알림에서 식별자와 미해석 필드는 숨긴다", () => {
  const notices = exportNotices({ omitted: ["추가-a1b2c3d4", "11111111", "abcdef012345:Sheet1:15"],
    overflowEstimates: [{ field: "consequence", slide: 2 }, { unknown: true }] }).join(" ");
  expect(notices).not.toMatch(/a1b2c3d4|11111111|Sheet1|consequence|unknown/);
  expect(notices).toContain("2쪽");
});

it("안내서 60쪽 확인값이 없는 과거 결과에는 결과 확인 경고를 유지한다", () => {
  const x = sample();
  x.sharing = [{ timing: "after", forNewOrChangedWorkers: true }];
  expect(warningsOf(x)).toEqual(expect.arrayContaining(["RQ-S02", "RQ-S03"]));
  x.sharing[0].resultSharingMethod = true;
  expect(warningsOf(x)).not.toContain("RQ-S02");
  expect(exportNotices({ picks: [{ omitted: ["추가-a1b2c3d4"] }], omittedLabels: { "추가-a1b2c3d4": "운반 중 접촉" } }).join(" ")).toContain("운반 중 접촉");
});

it("안내서 37·47·61쪽 숫자와 등급을 같이 쓴 계산값의 원문 및 OPS 상충", () => {
  const x = sample();
  x.scales[0].spec = BUILTIN_SPECS.kosha_3x3_v1;
  x.rows[0].scale = { likelihood: 3, severity: 2, riskLevel: "6 (상)" };
  expect(progressOf(x)[3].recorded).toBe(true);
  x.rows[0].scale.riskLevel = "7 (상)";
  expect(progressOf(x)[3].recorded).toBe(false);
  x.scales[0].spec = BUILTIN_SPECS.direct_v1;
  Object.assign(x.rows[0], { scale: {}, ops: { needsImprovement: "no" } });
  expect(progressOf(x)[3].recorded).toBe(false);
  expect(progressOf(x)[4].recorded).toBe(false);
});

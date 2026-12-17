import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  QUALITY_BASIS,
  NO_FURTHER_ACTION,
  QUALITY_RULE_IDS,
  evaluateQuality,
  parseLooseDate,
  qualityGate,
  qualityPolicyFromEnv,
  type QualityInput,
  type QualityRuleId
} from "@/lib/risk-v0/quality";
import { PROCESS_HARM_REFERENCE } from "@/lib/risk-v0/process-harm-reference";

// 합성 표본 — 실제 사업장 자료가 아니다.
const SCALE = { id: "s1", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3] }, { key: "severity", values: [1, 2, 3, 4] }] };

/** 아무 규칙에도 걸리지 않는 회차 */
function clean(): QualityInput {
  return {
    cycle: { conductedFrom: "2026-11-01", personInCharge: "합성 담당" },
    scales: [SCALE],
    rows: [
      {
        id: "r1",
        hazardId: null,
        anchorRow: 6,
        scaleId: "s1",
        acceptable: "unacceptable",
        fields: { hazard: "합성 위험요인", controlMeasure: "합성 대책", owner: "합성 담당", interimMeasure: "출입 통제", due: "2026-12-31" },
        scale: { likelihood: 3, severity: 2, riskLevel: 6, residualLikelihood: 1, residualSeverity: 2, residualRiskLevel: 2 }
      },
      { id: "r2", hazardId: null, anchorRow: 7, scaleId: "s1", acceptable: "acceptable", fields: { hazard: "합성 위험요인 2" }, scale: { likelihood: 1, severity: 2, riskLevel: 2 } }
    ],
    actions: [{ id: "a1", assessmentId: "r1", measure: "합성 대책", controlStage: "engineering", owner: "합성 담당", dueOn: "2026-12-31", status: "planned" }],
    participation: [
      { stage: "hazard_identification", method: "site_walkthrough", walkthroughExceptionReason: null, workerRepRequested: false },
      { stage: "risk_determination", method: "interview", walkthroughExceptionReason: null, workerRepRequested: null },
      { stage: "control_planning", method: "survey", walkthroughExceptionReason: null, workerRepRequested: null },
      { stage: "post_control_check", method: "interview", walkthroughExceptionReason: null, workerRepRequested: null }
    ],
    sharing: [
      { timing: "before", forNewOrChangedWorkers: false },
      { timing: "after", forNewOrChangedWorkers: true, resultSharingMethod: true }
    ],
    today: "2026-11-23"
  };
}

const ids = (input: QualityInput) => new Set(evaluateQuality(input).map((f) => f.ruleId));

it("실시 일정은 별도 확인 없이 세고 네 항목 확인이 없는 과거 결과는 확인 필요로 남긴다", () => {
  const input = clean();
  input.sharing = [{ timing: "before", forNewOrChangedWorkers: false }];
  expect(ids(input).has("RQ-S01")).toBe(false);
  input.sharing.push({ timing: "after", forNewOrChangedWorkers: true });
  expect(evaluateQuality(input).find(f => f.ruleId === "RQ-S02")?.message).toContain("결과 공유 확인 필요");
  input.sharing[0].resultSharingMethod = true;
  expect(ids(input).has("RQ-S02")).toBe(true);
  input.sharing[1].resultSharingMethod = true;
  expect(ids(input).has("RQ-S02")).toBe(false);
});

/** 내용 점검(RQ-Q) 표본 — 5×5 척도에 재해형태가 다른 좋은 행 5개 + 합성 참고 데이터. 이 상태로는 0건이다(아래 시험) */
const CONTENT_ROWS = [
  ["개구부 단부에서 자재를 옮기다 떨어짐", "떨어짐", 2, 4, "개구부 덮개·안전난간 설치", 4],
  ["컨베이어 벨트 회전부에 손 끼임", "끼임", 3, 3, "회전부 방호덮개 설치", 3],
  ["분전반 충전부 노출로 감전", "감전", 2, 4, "충전부 절연덮개 부착·분전반 잠금", 4],
  ["젖은 바닥에서 미끄러져 넘어짐", "넘어짐", 3, 2, "미끄럼방지 매트·배수로 정비", 2],
  ["절단기 날에 손 베임", "베임", 2, 3, "절단기 날 방호판 설치", 3]
] as const;
function useContent(x: QualityInput) {
  x.scales = [{ id: "s5", formula: "product", axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4, 5] }], scaleKey: "safeclaw_5x5" }];
  x.actions = [];
  x.rows = CONTENT_ROWS.map(([hazard, accidentType, l, s, controlMeasure, rs], i) => ({
    id: `c${i}`,
    hazardId: `H-${i}`,
    anchorRow: 10 + i,
    scaleId: "s5",
    acceptable: "unacceptable" as const,
    fields: { hazard, accidentType, controlMeasure, owner: "합성 담당", interimMeasure: "출입 통제", due: "2026-12-31" },
    scale: { likelihood: l, severity: s, riskLevel: l * s, residualLikelihood: 1, residualSeverity: rs, residualRiskLevel: rs }
  }));
  x.content = {
    reference: {
      basis: "library",
      harms: [
        { harmCode: "FALL_HEIGHT", label: "떨어짐(추락)", prevalence: 0.8, severityFloor: 3 },
        { harmCode: "CAUGHT_IN", label: "끼임·말림", prevalence: 0.6, severityFloor: 2 },
        { harmCode: "ELECTRIC", label: "감전", prevalence: 0.2, severityFloor: 3 }
      ]
    },
    previousRows: new Map()
  };
}

/** 규칙마다 양성 표본(그 규칙만 새로 뜨게 바꾼 회차) */
const POSITIVE: Record<QualityRuleId, (x: QualityInput) => void> = {
  "RQ-C01": (x) => void (x.cycle.conductedFrom = null),
  "RQ-C02": (x) => void (x.cycle.personInCharge = " "),
  "RQ-C04": (x) => { x.checkTaskClassification = true; },
  "RQ-R15": (x) => { x.checkTaskClassification = true; },
  "RQ-C03": (x) => void (x.rows[1].scaleId = null),
  "RQ-P01": (x) => void (x.participation = []),
  "RQ-P02": (x) => void (x.participation = x.participation.filter((p) => p.stage !== "post_control_check")),
  "RQ-P03": (x) => void (x.participation[0].method = "survey"),
  "RQ-P04": (x) => void (x.participation[0].workerRepRequested = null),
  "RQ-P05": (x) => { x.participation[0].workerRepRequested = true; x.participation[0].workerRepParticipated = false; },
  "RQ-S01": (x) => void (x.sharing = x.sharing.filter((s) => s.timing !== "before")),
  "RQ-S02": (x) => void (x.sharing = [{ timing: "before", forNewOrChangedWorkers: true }]),
  "RQ-S03": (x) => void (x.sharing[1].forNewOrChangedWorkers = false),
  "RQ-R01": (x) => void delete x.rows[1].scale.riskLevel,
  "RQ-R02": (x) => {
    x.rows[0].fields.controlMeasure = "";
    x.actions = [];
  },
  "RQ-R03": (x) => {
    x.rows[0].fields.owner = "";
    x.actions[0].owner = "";
  },
  "RQ-R04": (x) => {
    x.rows[0].fields.due = "";
    x.actions[0].dueOn = null;
  },
  "RQ-R05": (x) => void (x.rows[0].scale.likelihood = 5),
  "RQ-R06": (x) => void (x.actions[0].controlStage = "ppe"),
  "RQ-R07": (x) => void delete x.rows[0].scale.residualRiskLevel,
  "RQ-R08": (x) => void (x.actions[0].dueOn = "2026-11-22"),
  "RQ-R09": (x) => void (x.rows[1].acceptable = "unknown"),
  "RQ-R10": (x) => {
    x.actions = [];
    x.rows[0].fields.due = "12. 15.";
  },
  "RQ-R11": (x) => {
    delete x.rows[0].scale.residualLikelihood;
    delete x.rows[0].scale.residualSeverity;
  },
  "RQ-R12": (x) => void (x.rows[1].scale.riskLevel = 4),
  // 척도 경계가 없는 s1 — 서식이 허용으로 표시한 최고 점수(2)보다 개선 후 4 가 높다
  "RQ-R13": (x) => void Object.assign(x.rows[0].scale, { residualLikelihood: 2, residualSeverity: 2, residualRiskLevel: 4 }),
  "RQ-R14": (x) => void (x.rows[0].needsFieldCheck = true),
  // 261201 — 처음 만든 평가표의 추천값을 사람이 아직 확인하지 않음(위험성·허용 여부가 추천값 그대로)
  // MOEL guide pp. 53–55
  "RQ-R17": x => void delete x.rows[0].fields.interimMeasure,
  "RQ-R18": x => void (x.actions[0].status = "evidence_submitted"),
  "RQ-R16": (x) => void (x.rows[0].recommended = { riskLevel: 6, acceptable: "unacceptable" }),
  "RQ-Q01": (x) => {
    useContent(x);
    x.rows = x.rows.slice(2);
  },
  "RQ-Q02": (x) => {
    useContent(x);
    Object.assign(x.rows[2].scale, { severity: 1, riskLevel: 2, residualSeverity: 1, residualRiskLevel: 1 });
  },
  "RQ-Q03": (x) => {
    useContent(x);
    x.content!.previousRows = new Map(x.rows.map((r) => [r.hazardId!, { fields: { ...r.fields, due: "2025-12-31" }, scale: { ...r.scale } }]));
  },
  "RQ-Q04": (x) => {
    useContent(x);
    for (const r of x.rows) r.fields.controlMeasure = "작업 전 점검표 작성";
  },
  "RQ-Q05": (x) => {
    useContent(x);
    for (const r of x.rows) Object.assign(r.scale, { residualLikelihood: 1, residualSeverity: 2, residualRiskLevel: 2 });
  },
  "RQ-Q06": (x) => {
    useContent(x);
    x.rows[0].fields.hazard = "작업자 부주의";
  },
  "RQ-Q07": (x) => {
    useContent(x);
    x.rows[0].fields.controlMeasure = "안전교육 실시";
  },
  // 참고 데이터 없이(체험 경로) — 있으면 같은 행에 RQ-Q02 가 먼저 난다
  "RQ-Q08": (x) => {
    useContent(x);
    x.content!.reference = null;
    Object.assign(x.rows[0], { fields: { ...x.rows[0].fields, hazard: "높이 3m 비계에서 자재를 옮기다 떨어짐" } });
    Object.assign(x.rows[0].scale, { severity: 2, riskLevel: 4, residualSeverity: 2, residualRiskLevel: 2 });
  },
  // 참고 데이터 없이 오프라인 공정 표(체험 경로) — 프레스 공정 행에 끼임이 없음
  "RQ-Q09": (x) => {
    useContent(x);
    x.content!.reference = null;
    x.content!.processReference = PROCESS_HARM_REFERENCE;
    x.rows[0].fields.process = "프레스";
  }
};

/** 양성 표본 하나하나의 결과를 모은 것 */
function allPositive() {
  return Object.values(POSITIVE).flatMap((mutate) => {
    const input = clean();
    mutate(input);
    return evaluateQuality(input);
  });
}

describe("품질 점검(FR-12) — 결정적 규칙", () => {
  it("깨끗한 회차는 점검 결과 0건(모든 규칙의 음성 표본)", () => {
    expect(evaluateQuality(clean())).toEqual([]);
  });

  it("내용 점검(content)을 붙여도 좋은 행만 있는 회차는 0건", () => {
    const input = clean();
    useContent(input);
    expect(evaluateQuality(input)).toEqual([]);
  });

  it("내용 점검(RQ-Q*)은 전부 warning 이고 근거 조문이 없다(경험칙 — 확정을 막지 않는다)", () => {
    const content = allPositive().filter((f) => f.ruleId.startsWith("RQ-Q"));
    expect(new Set(content.map((f) => f.ruleId)).size).toBe(QUALITY_RULE_IDS.filter((id) => id.startsWith("RQ-Q")).length);
    for (const f of content) {
      expect(f.level).toBe("warning");
      expect(f.basis).toEqual([]);
      expect(f.message).not.toMatch(/보장|적정성 확인/u);
    }
  });

  it.each(QUALITY_RULE_IDS.map((id) => [id]))("%s 양성 표본은 그 규칙을 낸다", (ruleId) => {
    const input = clean();
    POSITIVE[ruleId as QualityRuleId](input);
    expect(ids(input).has(ruleId as QualityRuleId)).toBe(true);
  });

  it("양성 표본 표가 규칙 ID 전부를 덮는다", () => {
    expect(Object.keys(POSITIVE).sort()).toEqual([...QUALITY_RULE_IDS].sort());
  });

  it("메시지는 모두 「확인 필요」로 끝나고 적법·위법 판정 문구가 없다", () => {
    const findings = allPositive();
    expect(new Set(findings.map((f) => f.ruleId)).size).toBe(QUALITY_RULE_IDS.length);
    for (const f of findings) {
      expect(f.message.endsWith("확인 필요")).toBe(true);
      expect(f.message).not.toMatch(/적법|위법|불법|합법/u);
    }
  });

  it("근거 문구는 PRD v1.1 §3 원문 대조표의 부분 문자열이다(지어낸 조문 없음)", () => {
    const fixture = readFileSync(join(__dirname, "fixtures/risk-v0/prd-v1.1-section3.md"), "utf8").replace(/\r\n/gu, "\n").replaceAll("**", "");
    for (const basis of Object.values(QUALITY_BASIS)) {
      expect(fixture, basis.quote).toContain(basis.quote);
      // 조문 번호도 §3 에 있는 것만
      const article = /제\d+조(?:의\d+)?/u.exec(basis.ref)?.[0];
      expect(article && fixture.includes(article), basis.ref).toBe(true);
    }
  });

  it("작업본에 PRD 초안이 있으면 고정본(§3)이 그 글과 같다", () => {
    const prd = join(__dirname, "../.ralph/prd-v1.1-draft.md");
    if (!existsSync(prd)) return;
    const lf = (path: string) => readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
    const text = lf(prd);
    const section = text.slice(text.indexOf("## 3. 법적 근거"), text.indexOf("## 4."));
    expect(lf(join(__dirname, "fixtures/risk-v0/prd-v1.1-section3.md")).trim()).toBe(section.trim());
  });

  it("수준: 제37조의4 기록 항목·담당·기한은 required, 나머지는 warning", () => {
    const level = new Map(allPositive().map((f) => [f.ruleId, f.level]));
    for (const id of ["RQ-C01", "RQ-C02", "RQ-R01", "RQ-R02"] as const) expect(level.get(id)).toBe("required");
    for (const id of ["RQ-C03", "RQ-P02", "RQ-S01", "RQ-R05", "RQ-R06", "RQ-R07", "RQ-R08", "RQ-R09"] as const) expect(level.get(id)).toBe("warning");
  });

  it("참여 인원 0명 기록은 근로자 참여로 세지 않는다(261201 interrogate — 0명 한 건으로 RQ-P01 이 꺼졌다)", () => {
    const input = clean();
    input.participation = input.participation.map((p) => ({ ...p, participantCount: 0 }));
    expect(ids(input).has("RQ-P01")).toBe(true);
    input.participation[0].participantCount = 2;
    expect(ids(input).has("RQ-P01")).toBe(false);
  });

  it("조치 행이 없으면 원장 칸 기한(점 표기 포함)·완료일로 기한 경과를 본다", () => {
    const input = clean();
    input.actions = [];
    input.rows[0].fields.due = "2026.11.01";
    expect(ids(input).has("RQ-R08")).toBe(true);
    input.rows[0].fields.completedDate = "2026.11.02";
    expect(ids(input).has("RQ-R08")).toBe(false);
  });

  it("보류(on_hold) 조치도 기한이 지나면 RQ-R08 경고가 남고, 메시지에 보류 중임을 밝힌다 · 기한 전이면 없다", () => {
    const input = clean();
    input.actions[0].dueOn = "2026-11-01";
    input.actions[0].status = "on_hold";
    const r08 = evaluateQuality(input).filter((f) => f.ruleId === "RQ-R08");
    expect(r08).toHaveLength(1);
    expect(r08[0].level).toBe("warning");
    expect(r08[0].message).toMatch(/\(보류 중\)\. 확인 필요$/u);
    input.actions[0].dueOn = "2026-12-31";
    expect(ids(input).has("RQ-R08")).toBe(false);
  });

  it("효과 확인된 조치는 기한이 지나도 경과로 보지 않는다", () => {
    const input = clean();
    input.actions[0].dueOn = "2026-01-01";
    input.actions[0].status = "effect_verified";
    expect(ids(input).has("RQ-R08")).toBe(false);
  });

  it("순회 점검을 못 한 사정을 적었으면 RQ-P03 이 뜨지 않는다", () => {
    const input = clean();
    input.participation[0].method = "survey";
    input.participation[0].walkthroughExceptionReason = "합성: 야간 교대로 순회 불가";
    expect(ids(input).has("RQ-P03")).toBe(false);
  });

  it("행렬 척도 등 축 값 목록이 없으면 범위 검사를 하지 않는다", () => {
    const input = clean();
    input.scales = [{ id: "s1", formula: "matrix", axes: [] }];
    input.rows[0].scale.likelihood = "Ⅵ";
    expect(ids(input).has("RQ-R05")).toBe(false);
  });

  it("parseLooseDate — 없는 날짜·문장은 날짜로 읽지 않는다", () => {
    expect(parseLooseDate("2026.2.3")).toBe("2026-02-03");
    expect(parseLooseDate("2026-02-30")).toBeNull();
    expect(parseLooseDate("연내")).toBeNull();
  });

  // 엔진(extract_xlsx_rows_bytes)은 엑셀 날짜 칸을 ExcelJS Date → toISOString() 으로 준다.
  // ExcelJS 는 엑셀 일련값(벽시계)을 UTC 로 읽으므로 Z 는 「엑셀에 적힌 시각」이다(교차시험 261128 가람정밀 P열)
  it("parseLooseDate — 엔진 Z 표기는 시각과 무관하게 적힌 연월일, 명시적 오프셋만 KST 로 옮긴다", () => {
    expect(parseLooseDate("2026-12-31T00:00:00.000Z")).toBe("2026-12-31");
    expect(parseLooseDate("2026-12-31T00:00:00Z")).toBe("2026-12-31");
    expect(parseLooseDate("2026-12-30T15:00:00.000Z")).toBe("2026-12-30");
    expect(parseLooseDate("2026-12-31T23:59:59.000Z")).toBe("2026-12-31");
    expect(parseLooseDate("2026-12-31T00:00:00+09:00")).toBe("2026-12-31");
    expect(parseLooseDate("2026-12-30T20:00:00-05:00")).toBe("2026-12-31");
    expect(parseLooseDate("2026-12-30T15:00:00+00:00")).toBe("2026-12-31");
    expect(parseLooseDate("2026-02-30T00:00:00.000Z")).toBeNull();
    expect(parseLooseDate("즉시")).toBeNull();
  });

  it("parseLooseDate — 시·분·초가 범위 밖이면 날짜로 읽지 않는다", () => {
    expect(parseLooseDate("2026-12-31T99:99")).toBeNull();
    expect(parseLooseDate("2026-12-31T24:00:00Z")).toBeNull();
    expect(parseLooseDate("2026-12-31T23:60:00Z")).toBeNull();
    expect(parseLooseDate("2026-12-31T23:59:60Z")).toBeNull();
    expect(parseLooseDate("2026-12-31T25:00:00+09:00")).toBeNull();
    expect(parseLooseDate("2026-12-31T23:59")).toBe("2026-12-31");
  });

  // 하인리히형 서식은 대책마다 기한을 한 칸에 이어 적는다(교차시험 261128 「2026-12-12 2026-12-12」)
  it("parseLooseDate — 한 칸에 날짜가 여럿이면 가장 이른 날짜", () => {
    expect(parseLooseDate("2026-12-12 2026-12-12")).toBe("2026-12-12");
    expect(parseLooseDate("2026-12-12\n2027-01-05")).toBe("2026-12-12");
    expect(parseLooseDate("2027.1.5, 2026.12.12")).toBe("2026-12-12");
    expect(parseLooseDate("2026-12-12T00:00:00.000Z 2026-11-01T00:00:00.000Z")).toBe("2026-11-01");
    // 하나라도 날짜가 아니면 짐작하지 않는다
    expect(parseLooseDate("2026-12-12 즉시")).toBeNull();
    expect(parseLooseDate("2026-12-12, 2026-02-30")).toBeNull();
    expect(parseLooseDate("즉시 즉시")).toBeNull();
  });

  it.each([
    ["2030-04-09 2030-04-08", ["RQ-R08"]],
    ["2030-04-09\n2030-04-11", ["RQ-R08"]],
    ["2030-04-11,2030-04-09", ["RQ-R08"]],
    ["2030/4/11/2030/4/9", ["RQ-R08"]],
    ["2030/4/11 / 2030/4/10", []],
    ["2030/4/10", []],
    ["2030-04-09 / 미정 / 2030-04-11", ["RQ-R10"]],
    ["2030/4/09/2030/2/30", ["RQ-R10"]]
  ] as const)("대책별 기한 %s의 경과·형식 지적", (due, expected) => {
    const input = clean();
    input.today = "2030-04-10";
    input.actions = [];
    input.rows[0].fields.due = due;
    const findings = evaluateQuality(input).filter((f) => f.ruleId === "RQ-R08" || f.ruleId === "RQ-R10");
    expect(findings.map((f) => f.ruleId)).toEqual(expected);
  });

  it("ISO 기한이 지났으면 RQ-R08, 「즉시」는 계속 RQ-R10", () => {
    const past = clean();
    past.actions = [];
    past.rows[0].fields.due = "2026-11-20T00:00:00.000Z";
    const found = evaluateQuality(past);
    expect(found.filter((f) => f.ruleId === "RQ-R08").map((f) => f.message)).toEqual(["6행: 감소대책 기한(2026-11-20)이 지났는데 완료일·확인 일자가 없습니다. 확인 필요"]);
    expect(found.some((f) => f.ruleId === "RQ-R10")).toBe(false);

    const future = clean();
    future.actions = [];
    future.rows[0].fields.due = "2026-12-31T00:00:00.000Z";
    expect(ids(future).has("RQ-R08")).toBe(false);
    expect(ids(future).has("RQ-R10")).toBe(false);

    const now = clean();
    now.actions = [];
    now.rows[0].fields.due = "즉시";
    expect(ids(now).has("RQ-R10")).toBe(true);

    const badTime = clean();
    badTime.actions = [];
    badTime.rows[0].fields.due = "2020-01-01T99:99";
    expect(ids(badTime).has("RQ-R10")).toBe(true);
    expect(ids(badTime).has("RQ-R08")).toBe(false);
  });
});

describe("확정 정책(PRD §13-2 미결 — 설정 하나로 바꾼다)", () => {
  const required = evaluateQuality({ ...clean(), cycle: { conductedFrom: null, personInCharge: "x" } });

  it("기본 = reason: 필수 누락이 있으면 사유를 적어야 확정", () => {
    expect(qualityPolicyFromEnv({})).toBe("reason");
    expect(qualityGate(required, "reason", "")).toEqual({ allowed: false, code: "QUALITY_REASON_REQUIRED" });
    expect(qualityGate(required, "reason", "합성 사유")).toEqual({ allowed: true, reasonRequired: true });
  });

  it("block: 필수 누락이 있으면 사유가 있어도 확정 불가", () => {
    expect(qualityPolicyFromEnv({ SAFECLAW_RISK_CONFIRM_POLICY: "block" })).toBe("block");
    expect(qualityGate(required, "block", "합성 사유")).toEqual({ allowed: false, code: "QUALITY_BLOCKED" });
  });

  it("필수 누락이 없으면 경고만 있어도 사유 없이 확정", () => {
    const warnings = evaluateQuality({ ...clean(), sharing: [] });
    expect(warnings.length).toBeGreaterThan(0);
    expect(qualityGate(warnings, "block", "")).toEqual({ allowed: true, reasonRequired: false });
  });

  it("모르는 설정 값은 기본(reason)", () => {
    expect(qualityPolicyFromEnv({ SAFECLAW_RISK_CONFIRM_POLICY: "maybe" })).toBe("reason");
  });
});

describe("척도 모양별 위험성 수준 규칙(행별 입력 연동)", () => {
  const withScale = (scale: QualityInput["scales"][number]) => {
    const input = clean();
    input.scales = [scale];
    return input;
  };
  const OPS = { id: "s1", formula: null, axes: [], scaleKey: "direct_v1" };
  const THREE = { id: "s1", formula: null, axes: [{ key: "riskLevel", values: ["상", "중", "하"] }], scaleKey: "three_level_v1" };

  it("OPS(핵심요인 기술법): 수준·개선 후 공란을 누락으로 보지 않고, 미등록 척도(RQ-C03)도 아니다", () => {
    const input = withScale(OPS);
    for (const row of input.rows) row.scale = {};
    const found = ids(input);
    expect(found.has("RQ-R01")).toBe(false);
    expect(found.has("RQ-R07")).toBe(false);
    expect(found.has("RQ-C03")).toBe(false);
  });

  it("OPS ②-2 「추가 조치 없음」·「현재 조치 유지」는 결정 기록 — 감소대책·담당·기한 누락(RQ-R02~R04)이 아니다", () => {
    for (const measure of ["추가 조치 없음", "현재 조치 유지", "추가조치 없음"]) {
      const input = withScale(OPS);
      input.actions = [];
      for (const row of input.rows) {
        row.scale = {};
        row.acceptable = "unknown";
        row.fields = { ...row.fields, controlMeasure: measure, owner: "", due: "" };
      }
      const found = ids(input);
      for (const rule of ["RQ-R02", "RQ-R03", "RQ-R04"] as const) expect(found.has(rule)).toBe(false);
    }
    // OPS 가 아니면 같은 글이어도 담당·기한 누락은 그대로 잡는다
    const three = withScale(THREE);
    three.actions = [];
    for (const row of three.rows) row.fields = { ...row.fields, controlMeasure: "추가 조치 없음", owner: "", due: "" };
    expect(ids(three).has("RQ-R03")).toBe(true);
  });

  it("같은 공란이라도 OPS 가 아니면 RQ-R01(필수)·RQ-R07 이 뜬다 — 입력하면 풀린다", () => {
    const input = withScale(THREE);
    for (const row of input.rows) row.scale = {};
    const found = evaluateQuality(input);
    expect(found.filter((f) => f.ruleId === "RQ-R01").map((f) => f.level)).toEqual(["required", "required"]);
    expect(found.some((f) => f.ruleId === "RQ-R07")).toBe(true);
    input.rows[0].scale = { riskLevel: "상", residualRiskLevel: "하" };
    input.rows[1].scale = { riskLevel: "하" };
    const after = ids(input);
    expect(after.has("RQ-R01")).toBe(false);
    expect(after.has("RQ-R07")).toBe(false);
    expect(after.has("RQ-C03")).toBe(false);
    expect(after.has("RQ-R05")).toBe(false);
  });

  it("3단계 척도에서 값 목록 밖이면(개선 후 포함) RQ-R05", () => {
    const input = withScale(THREE);
    input.rows[0].scale = { riskLevel: "상", residualRiskLevel: "매우낮음" };
    input.rows[1].scale = { riskLevel: "하" };
    const r05 = evaluateQuality(input).filter((f) => f.ruleId === "RQ-R05");
    expect(r05.map((f) => [f.field, f.message.includes("개선 후 위험성")])).toEqual([["residualRiskLevel", true]]);
  });

  it("개선 후 가능성·중대성도 축 값으로 범위를 본다", () => {
    const input = clean();
    input.rows[0].scale = { ...input.rows[0].scale, residualLikelihood: 9 };
    expect(evaluateQuality(input).some((f) => f.ruleId === "RQ-R05" && f.field === "residualLikelihood" && f.message.includes("개선 후 가능성"))).toBe(true);
  });

  it("이름만 등록한 척도(축·산식 없음)는 여전히 미등록(RQ-C03)", () => {
    expect(ids(withScale({ id: "s1", formula: null, axes: [], scaleKey: "custom-1" })).has("RQ-C03")).toBe(true);
  });
});

describe("조치 없음 결정(현 수준 유지) — 등급 있는 척도에도(교차시험 261128 C3)", () => {
  const withMeasure = (acceptable: "acceptable" | "unacceptable" | "unknown", measure: string) => {
    const input = clean();
    input.actions = [];
    input.rows = [{ id: "r1", hazardId: null, anchorRow: 6, scaleId: "s1", acceptable, fields: { hazard: "합성 위험요인", controlMeasure: measure }, scale: { likelihood: 1, severity: 2, riskLevel: 2 } }];
    return ids(input);
  };
  const OWNER_DUE_RESIDUAL: QualityRuleId[] = ["RQ-R03", "RQ-R04", "RQ-R07"];

  it("허용 행의 「현 수준 유지 (허용 가능)」·「현 상태 유지」는 담당·기한·개선 후 누락(R03·R04·R07)이 아니다", () => {
    for (const measure of ["현 수준 유지 (허용 가능)", "현 상태 유지", "현재 조치 유지"]) {
      const found = withMeasure("acceptable", measure);
      expect(OWNER_DUE_RESIDUAL.filter((r) => found.has(r))).toEqual([]);
    }
  });

  it("허용 불가 행이 「현 수준 유지」라고만 적었으면 그대로 R03·R04·R07", () => {
    const found = withMeasure("unacceptable", "현 수준 유지 (허용 가능)");
    expect(OWNER_DUE_RESIDUAL.filter((r) => found.has(r))).toEqual(["RQ-R03", "RQ-R04", "RQ-R07"]);
  });

  it("「유지」가 든 실제 대책 문장은 조치 없음으로 보지 않는다", () => {
    const found = withMeasure("acceptable", "전용 커터 사용 유지, 커터 날 주 1회 교체");
    expect(found.has("RQ-R03")).toBe(true);
    expect(found.has("RQ-R04")).toBe(true);
  });

  // 검수 261128 2번 — 허용 여부가 미정·조건부인 고위험 행이 「유지」만 적어 확정 문턱을 조용히 넘지 않는다
  const S54 = { id: "s54", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4] }] };
  const highRow = (acceptable: "unknown" | "conditional", measure: string, scale: QualityInput["scales"][number] = S54, l = 5, s = 4) => {
    const input = clean();
    input.actions = [];
    input.scales = [scale];
    input.rows = [{ id: "r1", hazardId: null, anchorRow: 6, scaleId: scale.id, acceptable, fields: { hazard: "합성 위험", controlMeasure: measure }, scale: { likelihood: l, severity: s, riskLevel: l * s } }];
    return evaluateQuality(input).filter((f) => f.target.kind === "row").map((f) => `${f.ruleId}:${f.level}`);
  };

  it("허용 여부 미정·조건부 20점 행: 「현 수준 유지」류만 적어도 담당·기한(필수)·개선 후 누락을 그대로 짚는다", () => {
    expect(highRow("unknown", "현 수준 유지")).toEqual(expect.arrayContaining(["RQ-R09:warning", "RQ-R03:required", "RQ-R04:required", "RQ-R07:warning"]));
    expect(highRow("unknown", "현재 조치 유지하되 방호덮개 추가 설치")).toEqual(expect.arrayContaining(["RQ-R09:warning", "RQ-R03:required", "RQ-R04:required", "RQ-R07:warning"]));
    expect(highRow("conditional", "현재 조치 유지")).toEqual(expect.arrayContaining(["RQ-R03:required", "RQ-R04:required", "RQ-R07:warning"]));
  });

  it("허용 여부 미정이어도 척도 허용 경계 안(낮음 이하)이면 「현 수준 유지」는 조치 없음 결정", () => {
    const KRAS = { id: "k", scaleKey: "kras_5x4", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4] }] };
    const low = highRow("unknown", "현 수준 유지", KRAS, 1, 2);
    expect(low.filter((r) => /RQ-R0[347]/u.test(r))).toEqual([]);
    const high = highRow("unknown", "현 수준 유지", KRAS, 5, 4);
    expect(high).toEqual(expect.arrayContaining(["RQ-R03:required", "RQ-R04:required"]));
  });

  it("조치 없음 낱말은 칸 전체가 그 말일 때만 — 괄호 안은 「허용 가능」류만", () => {
    for (const m of ["현 수준 유지 (허용 가능)", "현 상태 유지", "현재 조치 유지", "추가 조치 없음", "추가조치 없음", "현 수준 유지\n(허용 가능)", "현 수준 유지(허용)"]) expect([m, NO_FURTHER_ACTION.test(m)]).toEqual([m, true]);
    for (const m of [
      "방호장치 설치 전까지 현재 조치 유지",
      "현재 조치 유지하되 방호덮개 추가 설치",
      "국소배기 설치(추가 조치 없음 시 작업중지)",
      "현 상태 유지 (예산 확보 후 방호울 설치 예정)",
      "현 수준 유지 (허용 불가 — 즉시 개선)",
      "현 수준 유지, 주 1회 점검"
    ])
      expect([m, NO_FURTHER_ACTION.test(m)]).toEqual([m, false]);
  });
});

describe("RQ-R13 개선 후 위험성이 여전히 허용 기준 밖(교차시험 261128)", () => {
  type Row = [no: number, l: number, s: number, acceptable: "acceptable" | "unacceptable", rl?: number, rs?: number];
  const build = (scale: QualityInput["scales"][number], list: Row[]): QualityInput => {
    const input = clean();
    input.actions = [];
    input.scales = [scale];
    input.rows = list.map(([no, l, s, acceptable, rl, rs]) => ({
      id: `h${no}`,
      hazardId: null,
      anchorRow: no + 1,
      scaleId: scale.id,
      acceptable,
      fields: { hazard: `합성 위험요인 ${no}`, controlMeasure: acceptable === "acceptable" ? "현 수준 유지 (허용 가능)" : "합성 공학적 대책", owner: "합성 담당", interimMeasure: "출입 통제", due: "2026-12-31" },
      scale: { likelihood: l, severity: s, riskLevel: l * s, ...(rl ? { residualLikelihood: rl, residualSeverity: rs, residualRiskLevel: rl * (rs ?? 0) } : {}) }
    }));
    return input;
  };
  const flagged = (input: QualityInput) => evaluateQuality(input).filter((f) => f.ruleId === "RQ-R13").map((f) => (f.target.kind === "row" ? f.target.anchorRow! - 1 : -1));

  // 하인리히형 서식(5×5, 내장 척도는 허용 경계 없음) — 행 값만 옮겼다. 허용 행 최고 6, 불가 행 최저 10
  const S5 = { id: "s5", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4, 5] }], scaleKey: "safeclaw_5x5" };
  const HEINRICH: Row[] = [
    [1, 3, 5, "unacceptable", 1, 5],
    [3, 1, 5, "acceptable"],
    [6, 1, 4, "acceptable"],
    [7, 3, 5, "unacceptable", 2, 4],
    [9, 2, 3, "acceptable"],
    [11, 2, 5, "unacceptable", 1, 5],
    [12, 3, 2, "acceptable"],
    [13, 4, 5, "unacceptable", 2, 5],
    [16, 4, 5, "unacceptable", 1, 4]
  ];

  it("경계 없는 척도: 서식이 허용으로 표시한 최고 점수(6)를 넘는 개선 후 10·8 행(No 13·7)만 잡고, 5 이하 행은 잡지 않는다", () => {
    expect(flagged(build(S5, HEINRICH)).sort((a, b) => a - b)).toEqual([7, 13]);
  });

  it("경계 없는 척도에서 허용·불가 판단이 점수로 갈리지 않으면(허용 행 점수 ≥ 불가 행 점수) 돌지 않는다", () => {
    expect(flagged(build(S5, [...HEINRICH, [30, 4, 5, "acceptable"]]))).toEqual([]);
    expect(flagged(build(S5, HEINRICH.filter((r) => r[3] === "unacceptable")))).toEqual([]);
  });

  it("척도 허용 경계(등급): KRAS 5×4 — 개선 후 9(약간높음)는 잡고 8(보통, 조건부)·6(낮음)은 잡지 않는다", () => {
    const K = { id: "k", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4] }], scaleKey: "kras_5x4" };
    const input = build(K, [
      [1, 3, 3, "unacceptable", 3, 3],
      [2, 4, 3, "unacceptable", 2, 4],
      [3, 3, 3, "unacceptable", 2, 3],
      [4, 2, 2, "acceptable"]
    ]);
    expect(flagged(input)).toEqual([1]);
    const message = evaluateQuality(input).find((f) => f.ruleId === "RQ-R13")!.message;
    expect(message).toContain("「9」");
    expect(message).not.toMatch(/RQ-|residual|kras/u);
  });

  it("척도 허용 경계(점수): 자체 곱 척도의 허용 점수 상한 4 — 개선 후 6 은 잡고 4 는 잡지 않는다(서식 허용 표시는 보지 않는다)", () => {
    const custom = { id: "c", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3] }, { key: "severity", values: [1, 2, 3] }], scaleKey: "custom_x", spec: { key: "custom_x", name: "합성", method: "합성", formula: "product" as const, axes: [{ key: "likelihood" as const, label: "가능성", values: [1, 2, 3] }, { key: "severity" as const, label: "중대성", values: [1, 2, 3] }], bands: [], matrix: null, gradeLabels: [], acceptableBoundary: { maxAcceptableScore: 4 } } };
    expect(flagged(build(custom, [
      [1, 3, 3, "unacceptable", 2, 3],
      [2, 3, 3, "unacceptable", 2, 2],
      [3, 3, 2, "acceptable"]
    ]))).toEqual([1]);
  });
});

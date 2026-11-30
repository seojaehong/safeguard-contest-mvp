import { describe, expect, it } from "vitest";
import type { RiskAssessmentRow } from "@/lib/risk-assessment-schema";
import { fromGeneratedRow, type RiskV0Row } from "@/lib/risk-v0/row";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

// 합성 행 — 실제 사업장·현장 자료가 아니다.
function syntheticRows(): RiskAssessmentRow[] {
  return [
    {
      controlId: "CTRL-A1",
      location: "합성 작업장 1",
      process: "자재 운반",
      task: "사다리 위 선반 정리",
      equipment: "A형 사다리",
      hazard: "사다리에서 떨어져 골절",
      fourM: "Media",
      accidentType: "fall",
      currentControls: "2인 1조 작업",
      likelihood: 3,
      severity: 4,
      riskLevel: "high",
      additionalControls: "이동식 작업대로 대체",
      owner: "작업반장",
      due: "2026-12-01",
      verification: "작업대 설치 확인",
      verificationStatus: "planned",
      verificationDate: "",
      verificationChecker: "",
      whyLikelihood: "주 2회 작업",
      whySeverity: "높이 2m",
      evidenceRefs: ["합성근거-1"]
    },
    {
      location: "합성 작업장 2",
      process: "세척",
      task: "세제 희석",
      equipment: "세제 용기",
      hazard: "세제가 눈에 튐",
      fourM: "Man",
      accidentType: "chemicalExposure",
      currentControls: "",
      likelihood: 2,
      severity: 2,
      riskLevel: "low",
      additionalControls: "보안경 착용",
      owner: "주방장",
      due: "2026-12-05",
      verification: "",
      verificationStatus: "done",
      verificationDate: "2026-12-06",
      verificationChecker: "안전담당",
      whyLikelihood: "",
      whySeverity: "",
      evidenceRefs: [],
      residualLikelihood: 1,
      residualSeverity: 2,
      residualRiskLevel: "low"
    }
  ];
}

describe("risk-v0 행 모델 — 기존 5×5 생성 행 변환", () => {
  it("필드를 v0 열 묶음으로 옮기고 척도는 safeclaw_5x5, 허용 여부는 unknown", () => {
    const [first] = syntheticRows();
    const row: RiskV0Row = fromGeneratedRow(first, "HZ-001");
    expect(row.hazardId).toBe("HZ-001");
    expect(row.scaleId).toBe("safeclaw_5x5");
    expect(row.acceptable).toBe("unknown");
    expect(row.method).toBe("빈도·강도 5×5");
    expect(row.location).toBe("합성 작업장 1");
    expect(row.process).toBe("자재 운반");
    expect(row.task).toBe("사다리 위 선반 정리");
    expect(row.equipment).toBe("A형 사다리");
    expect(row.hazard).toBe("사다리에서 떨어져 골절");
    expect(row.hazardCategory).toBe("Media");
    expect(row.accidentType).toBe("fall");
    expect(row.currentControls).toBe("2인 1조 작업");
    expect(row.controlMeasure).toBe("이동식 작업대로 대체");
    expect(row.owner).toBe("작업반장");
    expect(row.due).toBe("2026-12-01");
    expect(row.evidenceRefs).toEqual(["합성근거-1"]);
    expect(row.sourceAnchor).toBeUndefined();
    expect(row.residualRaw).toBeUndefined();
  });

  it("raw 에 likelihood·severity·riskLevel 원값을 그대로 둔다", () => {
    const [first, second] = syntheticRows();
    expect(fromGeneratedRow(first, "HZ-001").raw).toEqual({ likelihood: 3, severity: 4, riskLevel: "high" });
    const two = fromGeneratedRow(second, "HZ-002");
    expect(two.raw).toEqual({ likelihood: 2, severity: 2, riskLevel: "low" });
    expect(two.residualRaw).toEqual({ likelihood: 1, severity: 2, riskLevel: "low" });
    expect(two.verificationChecker).toBe("안전담당");
    expect(two.verificationDate).toBe("2026-12-06");
  });

  it("controlId 는 그대로 옮기고 hazardId 와 섞지 않는다", () => {
    const [first, second] = syntheticRows();
    const one = fromGeneratedRow(first, "HZ-001");
    expect(one.controlId).toBe("CTRL-A1");
    expect(one.hazardId).toBe("HZ-001");
    const two = fromGeneratedRow(second, "HZ-002");
    expect(two.controlId).toBeUndefined();
    expect(two.hazardId).toBe("HZ-002");
  });

  it("입력 객체를 바꾸지 않는다(동결 입력에서도 예외 없음, 배열은 복사)", () => {
    const rows = syntheticRows();
    const before = JSON.parse(JSON.stringify(rows));
    deepFreeze(rows);
    const converted = rows.map((row, index) => fromGeneratedRow(row, `HZ-00${index + 1}`));
    expect(rows).toEqual(before);
    expect(converted[0].evidenceRefs).not.toBe(rows[0].evidenceRefs);
  });

  it("acceptable 는 점수로 만들지 않는다(high 행도 unknown)", () => {
    const [first] = syntheticRows();
    expect(fromGeneratedRow(first, "HZ-001").acceptable).toBe("unknown");
  });
});

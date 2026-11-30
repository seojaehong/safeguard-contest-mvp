import { describe, expect, it } from "vitest";
import { compareRevisions } from "@/lib/risk-v0/compare";
import type { RiskV0Row } from "@/lib/risk-v0/row";

// 합성 행 — 실제 사업장 자료가 아니다.
function row(overrides: Partial<RiskV0Row> & Pick<RiskV0Row, "hazardId">): RiskV0Row {
  return {
    location: "합성 작업장",
    process: "합성 공정",
    task: "합성 작업",
    equipment: "",
    hazardCategory: "",
    cause: "",
    accidentType: "",
    hazard: "합성 위험요인",
    identificationMethod: "",
    workerReported: null,
    currentControls: "",
    method: "빈도·강도 3×3",
    scaleId: "kosha_3x3_v1",
    acceptable: "unknown",
    raw: { likelihood: 2, severity: 2 },
    controlMeasure: "",
    controlStage: null,
    legalRequirement: "",
    interimMeasure: "",
    owner: "",
    due: "",
    completedDate: "",
    verificationChecker: "",
    verificationDate: "",
    workerRepConfirmed: null,
    ...overrides
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

describe("compareRevisions", () => {
  it("위험요인 id 없는 행은 앵커가 같아도 짝짓지 않는다 — key = 앵커 키, kind new/removed", () => {
    const anchor = { fileSha256: "a".repeat(64), sheet: "평가표", row: 5 };
    const result = compareRevisions(
      [row({ hazardId: "11111111-1111-4111-8111-111111111111", sourceAnchor: anchor })],
      [row({ sourceAnchor: anchor })]
    );
    expect(result).toEqual([
      { key: "aaaaaaaaaaaa:평가표:5", kind: "new" },
      { key: "11111111-1111-4111-8111-111111111111", hazardId: "11111111-1111-4111-8111-111111111111", kind: "removed" }
    ]);
  });

  it("위험요인 id 도 앵커도 없는 행은 식별 불가로 거부", () => {
    expect(() => compareRevisions([], [row({})])).toThrow(/식별 불가/);
  });

  it("hazardId 로만 짝을 맞춘다 — 순서·문구가 바뀌어도 같은 항목", () => {
    const prev = [row({ hazardId: "H1", hazard: "사다리 추락" }), row({ hazardId: "H2" })];
    const next = [row({ hazardId: "H2" }), row({ hazardId: "H1", hazard: "사다리에서 떨어짐", raw: { likelihood: 1, severity: 2 } })];
    const result = compareRevisions(deepFreeze(prev), deepFreeze(next));
    const h1 = result.filter((item) => item.hazardId === "H1");
    expect(h1).toHaveLength(1);
    expect(h1[0].kind).toBe("changed");
    expect(h1[0].numeric).toEqual([{ field: "likelihood", from: 2, to: 1, delta: -1 }]);
    expect(result.find((item) => item.hazardId === "H2")?.kind).toBe("unchanged");
  });

  it("새로 생긴 항목과 빠진 항목", () => {
    const result = compareRevisions([row({ hazardId: "OLD" })], [row({ hazardId: "NEW" })]);
    expect(result.find((item) => item.hazardId === "NEW")?.kind).toBe("new");
    expect(result.find((item) => item.hazardId === "OLD")?.kind).toBe("removed");
    expect(result).toHaveLength(2);
  });

  it("척도가 다르면 수치 증감 없이 「척도 다름」과 허용 여부 변화만", () => {
    const prev = [row({ hazardId: "H1", acceptable: "unacceptable", raw: { likelihood: 3, severity: 3 } })];
    const next = [
      row({
        hazardId: "H1",
        scaleId: "safeclaw_5x5",
        method: "빈도·강도 5×5",
        acceptable: "acceptable",
        raw: { likelihood: 2, severity: 2, riskLevel: "low" }
      })
    ];
    const [item] = compareRevisions(prev, next);
    expect(item.kind).toBe("changed");
    expect(item.numeric).toBeUndefined();
    expect(item.notCompared).toBe("척도 다름");
    expect(item.acceptableChange).toEqual({ from: "unacceptable", to: "acceptable" });
  });

  it("같은 척도라도 원값이 숫자가 아니면 수치 증감 없음", () => {
    const prev = [row({ hazardId: "H1", raw: { likelihood: "높음 (6)", severity: 2 } })];
    const next = [row({ hazardId: "H1", raw: { likelihood: "보통", severity: "2" } })];
    const [item] = compareRevisions(prev, next);
    expect(item.kind).toBe("changed");
    expect(item.numeric).toBeUndefined();
    expect(item.notCompared).toBeDefined();
  });

  it("문자 척도(체크리스트) 변화는 숫자로 바꾸지 않는다", () => {
    const base = { scaleId: "checklist_v1" as const, method: "체크리스트" };
    const [item] = compareRevisions(
      [row({ hazardId: "C1", ...base, raw: { result: "보완" } })],
      [row({ hazardId: "C1", ...base, raw: { result: "적정" } })]
    );
    expect(item.kind).toBe("changed");
    expect(item.numeric).toBeUndefined();
  });

  it("허용 여부만 바뀌어도 changed 이고 변화가 실린다", () => {
    const [item] = compareRevisions(
      [row({ hazardId: "H1", acceptable: "unknown" })],
      [row({ hazardId: "H1", acceptable: "acceptable" })]
    );
    expect(item.kind).toBe("changed");
    expect(item.acceptableChange).toEqual({ from: "unknown", to: "acceptable" });
    expect(item.numeric).toBeUndefined();
  });
});

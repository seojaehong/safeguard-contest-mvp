import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rowLabel } from "@/lib/risk-v0/row-label";
import { buildResultCards } from "@/lib/risk-v0/result-view";

// 261201 운영 고치기 화면 실측 — 「추가」·「추가행」 라벨, 서식이 없는데 「서식에서 척도를 읽지 못했습니다」,
// 감소대책 칸 없음, 초안인데 비어 있는 「위험요인 ID」 칸, 첫 할 일 안내 없음.
const workspace = readFileSync("components/RiskLedgerWorkspace.tsx", "utf8");
const scaleInputs = readFileSync("components/RiskScaleInputs.tsx", "utf8");
const findingList = readFileSync("components/RiskFindingList.tsx", "utf8");

describe("행 이름 — 내부 말 「추가」를 쓰지 않는다", () => {
  it("서식에서 온 행은 원본 행 번호, 새로 만든 행은 표의 순서", () => {
    expect(rowLabel(12, 3)).toBe("12행");
    expect(rowLabel(null, 3)).toBe("3번");
    expect(rowLabel(undefined, 1)).toBe("1번");
    expect(rowLabel(null, null)).toBe("새 행");
  });

  it("고치기·위험성 입력·결과 목록 어디에도 「추가」 행 이름이 남지 않는다", () => {
    for (const source of [workspace, scaleInputs]) {
      expect(source).not.toMatch(/anchorRow \?\? "추가"/u);
      expect(source).toContain("rowLabel(");
    }
    expect(findingList).not.toContain("추가행");
  });

  it("결과 카드는 행 순서를 받으면 「N번」, 없으면 「새 행」", () => {
    const findings = ["one", "two"].map((assessmentId) => ({
      ruleId: "RQ-X", level: "warning" as const, message: "담당자를 확인해 주세요.", basis: [],
      target: { kind: "row" as const, assessmentId, anchorRow: null, hazardId: null }
    }));
    const order = new Map([["one", 4], ["two", 7]]);
    expect(buildResultCards({ findings, orderOf: (id) => order.get(id) ?? null })[0]).toMatchObject({ editRows: [{ id: "one", label: "4번" }, { id: "two", label: "7번" }] });
    expect(buildResultCards({ findings })[0]).toMatchObject({ editRows: [{ id: "one", label: "새 행" }, { id: "two", label: "새 행" }] });
  });
});

describe("고치기 화면 — 처음 만든 평가표에 맞는 안내", () => {
  it("서식 없이 만든 회차에는 「서식에서 척도를 읽지 못했습니다」 대신 시작 기준을 알려 준다", () => {
    expect(workspace).toMatch(/fromForm \?[\s\S]{0,400}서식에서 척도를 읽지 못했습니다[\s\S]{0,200}: [\s\S]{0,80}FIRST_TIME_SCALE_NOTE/u);
    expect(workspace).toContain("const fromForm = assessments.some((a) => a.anchorRow !== null)");
  });

  it("첫 할 일을 한 줄로 안내한다", () => {
    expect(workspace).toContain('data-testid="fix-guide"');
  });

  it("평가표에 감소대책 칸이 있다", () => {
    expect(workspace).toMatch(/<th>감소대책<\/th>/u);
    expect(workspace).toContain("a.fields.controlMeasure");
  });

  it("위험요인 ID 칸은 확정한 회차에서만 보인다(초안에는 빈 칸만 있어 헷갈린다)", () => {
    expect(workspace).toMatch(/confirmed \? <th>위험요인 ID<\/th> : null/u);
  });
});

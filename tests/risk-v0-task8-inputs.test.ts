import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AcceptanceInput, ControlStageInput, CycleCriteriaInput } from "@/components/RiskScaleInputs";

import { BUILTIN_SPECS, viewOf } from "@/lib/risk-v0/scale-spec";

describe("B2 감소대책 입력", () => {
  it("한 줄에 이은 단계도 각 대책으로 나눈다", () => {
    const html = renderToStaticMarkup(createElement(ControlStageInput, {
      source: "② 합성 덮개 설치 ④ 합성 장갑 착용", value: "", onStage: () => {}, onProposal: () => {}
    }));
    expect(html.match(/제안 선택/g)).toHaveLength(2);
  });

  it("네 단계와 원본 칸에서 나눈 제안을 보이고 확정 전에는 선택하지 않는다", () => {
    const html = renderToStaticMarkup(createElement(ControlStageInput, {
      source: "② 합성 덮개 설치\n④ 합성 장갑 착용", value: "", onStage: () => {}, onProposal: () => {}
    }));
    for (const label of ["제거·대체", "공학적", "관리적", "보호구", "합성 덮개 설치", "합성 장갑 착용"]) expect(html).toContain(label);
    expect(html.match(/제안 선택/g)).toHaveLength(2);
    expect(html).not.toMatch(/value="(?:engineering|ppe)" selected/);
  });
});

describe("B4 저장된 기준과 조건 표시", () => {
  it("등급별 기준과 조건을 확정 회차에서 읽을 수 있다", () => {
    const scale = viewOf({ ...BUILTIN_SPECS.kosha_3x3_v1, acceptableBoundary: {
      conditionalGrades: ["보통"], management: [{ grade: "보통", deadline: "작업 전", work: "점검 후 시작", approver: "설비 담당" }]
    } });
    const criteria = renderToStaticMarkup(createElement(CycleCriteriaInput, { scale, disabled: false, readOnly: true, onSave: () => {} }));
    expect(criteria).toContain("등급별 관리기준");
    for (const text of ["작업 전", "점검 후 시작", "설비 담당"]) expect(criteria).toContain(text);
    expect(criteria).not.toContain("이 척도의 기준 저장");
    const decision = renderToStaticMarkup(createElement(AcceptanceInput, { label: "합성 행", value: "conditional", condition: "작업 전 확인", readOnly: true, disabled: false, onSave: () => {} }));
    expect(decision).toContain("조건부 허용");
    expect(decision).toContain("작업 전 확인");
  });
});

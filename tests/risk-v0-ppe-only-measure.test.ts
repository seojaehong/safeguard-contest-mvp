// US-002 — 허용 불가 위험의 감소대책이 보호구뿐이면 체험 경로(조치 행 없음)에서도 RQ-R06 을 낸다(교차시험 261128 정답지 결함 ③).
// 표본 문장은 교차시험 서식 모양만 본뜬 합성값이다.
import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { evaluateQuality, ppeOnlyMeasure, type QualityInput, type QualityRowInput } from "@/lib/risk-v0/quality";
import { runTrialSheets } from "@/lib/risk-v0/trial-core";

describe("ppeOnlyMeasure — 대책 칸 글자가 보호구 착용뿐인가", () => {
  it("보호구 낱말과 착용·지급·철저 같은 말만 있으면 참", () => {
    for (const text of ["안전모·안전대 착용 철저", "안전대 착용", "보안경, 방진마스크 지급 및 착용", "작업 시 귀마개 착용 의무화", "[보호구] 절연장갑 착용", "④ 안전대 착용"]) {
      expect(ppeOnlyMeasure(text), text).toBe(true);
    }
  });

  it("설비·작업 방법을 바꾸는 말이 하나라도 있으면 거짓", () => {
    for (const text of [
      "점검대에 안전난간 설치, 안전대 착용",
      "안전대 부착설비 설치 후 안전대 착용",
      "보호구 착용 교육 실시",
      "국소배기장치 추가 설치",
      "현 상태 유지",
      "",
      "[공학적] 방호덮개 설치 [보호구] 내절상용 장갑 착용"
    ]) {
      expect(ppeOnlyMeasure(text), text).toBe(false);
    }
  });
});

const SCALE = { id: "s1", formula: "product" as const, axes: [{ key: "likelihood", values: [1, 2, 3, 4, 5] }, { key: "severity", values: [1, 2, 3, 4] }] };

function input(rows: QualityRowInput[]): QualityInput {
  return { cycle: { conductedFrom: null, personInCharge: null }, scales: [SCALE], rows, actions: [], participation: [], sharing: [], today: "2026-11-28" };
}
function row(acceptable: QualityRowInput["acceptable"], controlMeasure: string): QualityRowInput {
  return {
    id: "r1",
    hazardId: null,
    anchorRow: 11,
    scaleId: "s1",
    acceptable,
    fields: { hazard: "높이 2m 설비 상부에 올라가 점검함(난간 없음)", controlMeasure, owner: "합성 반장", due: "2026-12-20" },
    scale: { likelihood: 3, severity: 3, riskLevel: 9, residualLikelihood: 2, residualSeverity: 3, residualRiskLevel: 6 }
  };
}
const r06 = (x: QualityInput) => evaluateQuality(x).filter((f) => f.ruleId === "RQ-R06");

describe("RQ-R06 — 조치 행 없이 대책 칸 글자로", () => {
  it("허용 불가 행의 대책 칸이 보호구 착용뿐이면 warning, 문구는 쉬운 말", () => {
    const found = r06(input([row("unacceptable", "안전모·안전대 착용 철저")]));
    expect(found).toHaveLength(1);
    expect(found[0].level).toBe("warning");
    expect(found[0].message).toMatch(/확인 필요$/u);
    expect(found[0].message).toContain("11행");
    expect(found[0].message).not.toMatch(/RQ-|ppe|engineering/u);
  });

  it("공학적·관리적 대책이 함께 있거나, 허용 불가가 아니면 나오지 않는다", () => {
    expect(r06(input([row("unacceptable", "점검대에 안전난간 설치, 안전대 착용")]))).toHaveLength(0);
    expect(r06(input([row("acceptable", "안전모 착용")]))).toHaveLength(0);
    expect(r06(input([row("unknown", "안전모 착용")]))).toHaveLength(0);
  });

  it("하인리히형 위계 표시 대책(공학적·관리적에 보호구 보조)은 0건", () => {
    const measures = [
      "[공학적] 방호장치 고장 시 운전 신호가 나가지 않도록 인터록 구성 [관리적] 작업 전 점검표에 작동시험 항목 추가",
      "[공학적] 공급 장치와 프레스 연동, 광전자식 감지장치 설치 [관리적] 투입 전 전원 차단 절차 [보호구] 내절상용 장갑을 보조 수단으로 착용",
      "[공학적] 누전차단기 설치 [관리적] 자격자만 제어반 점검 [보호구] 절연장갑과 절연화를 비상구호 장비함에 비치"
    ];
    expect(r06(input(measures.map((m, i) => ({ ...row("unacceptable", m), id: `r${i}`, anchorRow: 2 + i }))))).toHaveLength(0);
  });

  it("조치 행이 있으면 지금처럼 조치 행의 대책 단계로 본다(대책 칸 글자는 보지 않는다)", () => {
    const x = input([row("unacceptable", "안전모·안전대 착용 철저")]);
    x.actions = [{ id: "a1", assessmentId: "r1", measure: "점검대 난간 설치", controlStage: "engineering", owner: "합성 반장", dueOn: "2026-12-20", status: "planned" }];
    expect(r06(x)).toHaveLength(0);
  });
});

/** 1행 머리 + 자료 행 합성 추출(가람정밀 서식 모양만 본뜸) */
function flatExtract(headers: string[], rows: (string | number | null)[][]) {
  const cols = headers.map((_, i) => String.fromCharCode(65 + i));
  const extract: ExtractXlsxRowsResult = {
    ok: true,
    sheet: "합성",
    headers,
    warnings: [],
    rows: rows.map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, { cell: `${cols[j]}${i + 2}`, raw: r[j] }])) }))
  };
  return { info: { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges: [] as string[] }, extract };
}

describe("체험 경로(runTrialSheets)", () => {
  it("가람정밀형 허용 불가 행의 「안전모·안전대 착용 철저」에 RQ-R06 이 나온다", () => {
    const headers = ["유해위험요인", "가능성", "중대성", "위험성", "허용 여부", "위험성 감소대책", "개선 후 가능성", "개선 후 중대성", "개선 후 위험성", "담당", "기한"];
    const { info, extract } = flatExtract(headers, [
      ["금형을 체인블록으로 인양하는 중 금형이 떨어짐", 3, 3, 9, "불가", "금형 인양 전용 지그와 정격하중 표시 인양구 사용", 2, 3, 6, "생산팀장", "2026-12-20"],
      ["높이 2m 프레스 상부에 올라가 윤활유를 보충함(점검대에 난간 없음)", 3, 3, 9, "불가", "안전모·안전대 착용 철저", 2, 3, 6, "보전반장", "2026-12-20"],
      ["밴딩 끈을 자를 때 끈이 튕겨 손에 맞음", 2, 2, 4, "허용", "전용 밴딩 커터 사용 유지", 2, 2, 4, "물류팀장", "2026-12-31"]
    ]);
    const trial = runTrialSheets([{ info, extract }], "2026-11-28");
    const found = trial.adopted!.result.findings.filter((f) => f.ruleId === "RQ-R06");
    expect(found.map((f) => (f.target.kind === "row" ? f.target.anchorRow : null))).toEqual([3]);
  });
});

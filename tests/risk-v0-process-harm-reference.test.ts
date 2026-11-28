// US-005 — 라이브러리 참고 데이터가 없는 체험 경로에서 공정별 흔한 위험이 그 공정 행에 없으면 RQ-Q09 추가 후보(교차시험 261128 정답지 결함 ④-a·④-b).
// 표본 문장은 교차시험 서식 모양만 본뜬 합성값이다.
import { describe, expect, it } from "vitest";
import type { QualityRowInput, QualityScaleInput } from "@/lib/risk-v0/quality";
import { evaluateContentQuality, type ContentReference } from "@/lib/risk-v0/quality-content";
import { PROCESS_HARM_REFERENCE } from "@/lib/risk-v0/process-harm-reference";
import { BUILTIN_SPECS } from "@/lib/risk-v0/scale-spec";
import type { ExtractXlsxRowsResult, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";
import { runTrialSheets } from "@/lib/risk-v0/trial-core";
import { sheetInfo } from "./helpers/risk-ledger-fakes";

const KRAS: QualityScaleInput = { id: "s", formula: BUILTIN_SPECS.kras_5x4.formula, axes: BUILTIN_SPECS.kras_5x4.axes, scaleKey: "kras_5x4" };

function row(anchorRow: number, process: string, hazard: string, accidentType: string): QualityRowInput {
  return { id: `r${anchorRow}`, hazardId: null, anchorRow, scaleId: "s", acceptable: "unknown", fields: { process, hazard, accidentType, controlMeasure: `합성 대책 ${anchorRow}` }, scale: { likelihood: 2, severity: 2, riskLevel: 4 } };
}

// 가람정밀형 — 절단·프레스·용접·지게차·출하
const GARAM = () => [
  row(7, "절단", "회전 톱날에 손이 닿음", "절단·베임"),
  row(10, "프레스", "금형 인양 중 금형이 떨어짐", "맞음(낙하)"),
  row(11, "프레스", "높이 2m 프레스 상부 점검", "떨어짐(추락)"),
  row(12, "프레스", "타발 스크랩이 튐", "맞음(비래)"),
  row(13, "용접", "용접 불티가 포장재에 떨어짐", "화재·화상"),
  row(16, "지게차 운반", "보행 통로와 지게차 통로 미구분", "부딪힘(충돌)"),
  row(17, "지게차 운반", "후진 중 뒤쪽 작업자", "부딪힘(충돌)"),
  row(18, "지게차 운반", "적재물로 전방 시야 가림", "부딪힘(충돌)"),
  row(19, "출하", "랙 상단 적재", "떨어짐(추락)")
];
const q09 = (rows: QualityRowInput[], reference: ContentReference | null = null, processReference = PROCESS_HARM_REFERENCE) =>
  evaluateContentQuality(rows, [KRAS], { reference, processReference }).filter((f) => f.ruleId === "RQ-Q09");

describe("공정별 흔한 위험 표(PROCESS_HARM_REFERENCE)", () => {
  it("10개 이내이고 content-reference 모양(재해형태 이름·prevalence 1)이다", () => {
    expect(PROCESS_HARM_REFERENCE.length).toBeGreaterThan(0);
    expect(PROCESS_HARM_REFERENCE.length).toBeLessThanOrEqual(10);
    for (const e of PROCESS_HARM_REFERENCE) {
      expect(e.reference.harms.length).toBeGreaterThan(0);
      for (const h of e.reference.harms) {
        expect(h.label.trim()).not.toBe("");
        expect(h.prevalence).toBe(1);
      }
    }
  });
});

describe("RQ-Q09 공정별 흔한 위험 누락 후보(오프라인)", () => {
  it("가람정밀형: 프레스 공정에 끼임, 지게차 공정에 깔림·넘어짐 후보가 공정마다 1건씩 나온다", () => {
    const found = q09(GARAM());
    expect(found).toHaveLength(2);
    expect(found.every((f) => f.target.kind === "cycle" && f.level === "warning" && f.basis.length === 0)).toBe(true);
    expect(found[0].message).toMatch(/프레스 공정\(10·11·12행\).*「끼임」.*추가할까요\?.*확인 필요$/u);
    expect(found[1].message).toMatch(/지게차 공정\(16·17·18행\).*「깔림·넘어짐」.*추가할까요\?.*확인 필요$/u);
  });

  it("그 공정 행에 끼임(협착)이 있으면 안 나고, 다른 공정에만 있으면 그대로 난다", () => {
    const withCaught = GARAM().map((r) => (r.anchorRow === 12 ? { ...r, fields: { ...r.fields, hazard: "슬라이드 하강 중 금형 사이 손 협착" } } : r));
    expect(q09(withCaught).some((f) => f.message.includes("프레스"))).toBe(false);
    const elsewhere = GARAM().map((r) => (r.anchorRow === 7 ? { ...r, fields: { ...r.fields, accidentType: "끼임" } } : r));
    expect(q09(elsewhere).some((f) => f.message.includes("프레스"))).toBe(true);
  });

  it("지게차 넘어짐·전도는 사전과 따로 「있음」으로 본다", () => {
    const tipped = GARAM().map((r) => (r.anchorRow === 18 ? { ...r, fields: { ...r.fields, hazard: "과적으로 지게차가 넘어짐" } } : r));
    expect(q09(tipped).some((f) => f.message.includes("지게차"))).toBe(false);
    const overturn = GARAM().map((r) => (r.anchorRow === 17 ? { ...r, fields: { ...r.fields, accidentType: "전도" } } : r));
    expect(q09(overturn).some((f) => f.message.includes("지게차"))).toBe(false);
  });

  it("공정 낱말은 공정 칸에만 맞춘다(위험요인 문장의 「지게차」는 묶지 않는다)", () => {
    const rows = [row(8, "작업 구역 점검", "지게차 통행 구간에서 지게차 후미에 부딪힘", "부딪힘")];
    expect(q09(rows)).toEqual([]);
  });

  it("체험 경로(runTrialSheets)가 표를 넘겨 contentFindings 에 나온다", () => {
    const headers = ["No", "공정", "유해·위험요인", "재해형태", "감소대책", "가능성", "중대성", "위험성"];
    const values: XlsxRaw[][] = GARAM().map((r, i) => [i + 1, r.fields.process!, r.fields.hazard!, r.fields.accidentType!, `합성 대책 ${i}`, 2, 2, 4]);
    const extract: ExtractXlsxRowsResult = {
      ok: true,
      sheet: "평가표",
      headers,
      warnings: [],
      rows: values.map((vs, r) => ({ rowNumber: r + 2, cells: Object.fromEntries(vs.map((raw, i) => [headers[i], { cell: `${numberToCol(i + 1)}${r + 2}`, raw }])) }))
    };
    const result = runTrialSheets([{ info: sheetInfo("평가표", `A1:H${values.length + 1}`), extract }], "2026-11-28").adopted!.result;
    const found = result.contentFindings.filter((f) => f.ruleId === "RQ-Q09");
    expect(found.map((f) => f.message.split(" 공정")[0])).toEqual(["프레스", "지게차"]);
    expect(result.findings.some((f) => f.ruleId === "RQ-Q09")).toBe(false);
  });

  it("서버 참고 데이터가 있으면(원장 경로) 표를 쓰지 않는다 · 표를 안 주면 돌지 않는다", () => {
    const reference: ContentReference = { basis: "library", harms: [] };
    expect(q09(GARAM(), reference)).toEqual([]);
    expect(evaluateContentQuality(GARAM(), [KRAS], {}).filter((f) => f.ruleId === "RQ-Q09")).toEqual([]);
  });
});

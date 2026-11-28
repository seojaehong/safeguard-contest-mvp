// 결함 ⑩(근로자 참여·결과 공유 기록 없음)을 파일 내용으로 가린다 — 체험 경로는 회차 기록을 비워 점검하므로
// 참여(RQ-P01)·공유(RQ-S02)가 파일과 무관하게 늘 났다. 파일 어디에도 흔적이 없을 때만 「파일에서 확인한 것」으로 내고,
// 흔적이 있으면 「기록 위치 확인」 참고로 낮춘다. 나머지 회차 결과(실시 시기·담당자 등)는 원장에 남겨야 아는 묶음으로 둔다.
// 표본 양쪽을 다 넣는다 — 흔적 있음(표 열·머리 정보란·별도 시트)과 흔적 없음(결재란 서명, 본문 속 교육·게시·서명, 긴 사례 문장).
// 값은 전부 합성이다(실명·주민번호·연락처 없음).
import { describe, expect, it } from "vitest";

import type { ExtractXlsxRowsResult, ExtractedXlsxCell, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { runSampleCheck, SAMPLE_SHEET, sampleExtract } from "@/lib/risk-v0/sample-trial";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";
import { runTrialSheets, type TrialSheet } from "@/lib/risk-v0/trial-core";
import { findRecordTraces } from "@/lib/risk-v0/trial-records";
import { sheetInfo } from "./helpers/risk-ledger-fakes";

const TODAY = "2026-11-28";

/** 행 번호를 정해 칸을 싣는다(빈 값은 싣지 않음 — 엔진과 같게). headers = 1행 */
function extractAt(sheet: string, headers: readonly string[], rows: readonly { row: number; values: readonly XlsxRaw[] }[]): ExtractXlsxRowsResult {
  return {
    ok: true,
    sheet,
    headers: [...headers],
    warnings: [],
    rows: rows.map(({ row, values }) => {
      const cells: Record<string, ExtractedXlsxCell> = {};
      values.forEach((raw, i) => {
        if (raw !== null && raw !== "") cells[headers[i] || `열${i + 1}`] = { cell: `${numberToCol(i + 1)}${row}`, raw };
      });
      return { rowNumber: row, cells };
    })
  };
}

const SAMPLE: TrialSheet = { info: sheetInfo(SAMPLE_SHEET.name, SAMPLE_SHEET.dims), extract: sampleExtract() };

// 결재란 — 작성·검토·승인·서명·확인자. 근로자 참여가 아니다
const APPROVAL: TrialSheet = {
  info: sheetInfo("결재", "A1:D3"),
  extract: extractAt("결재", ["결재", "", "", ""], [
    { row: 2, values: ["작성", "검토", "승인", "확인자"] },
    { row: 3, values: ["(서명)", "서명", "서명", ""] }
  ])
};

// 별첨 재해 사례 — 대책 문장 속 「교육 실시」(긴 문장)는 공유 기록이 아니다
const CASES: TrialSheet = {
  info: sheetInfo("별첨 1. 재해 사례", "A1:C2"),
  extract: extractAt("별첨 1. 재해 사례", ["NO", "재해개요", "위험성 감소대책"], [
    { row: 2, values: [1, "합성 사례 — 금형 교체 중 부품이 떨어져 다침", "▸ 작업시작 전 금형 설치 상태 안전점검 실시\n▸ 금형 교체 후 운전 시 발생 가능한 위험 교육 실시"] }
  ])
};

function sampleWith(...more: TrialSheet[]) {
  return runTrialSheets([SAMPLE, ...more], TODAY).adopted!.result;
}

describe("findRecordTraces — 참여·공유 흔적", () => {
  it("평가 행 본문(대책의 「게시·교육」, 현재 조치의 「점검표 서명」)은 흔적이 아니다 — 견본은 흔적 0", () => {
    const traces = findRecordTraces([{ name: SAMPLE_SHEET.name, extract: sampleExtract(), adoptedRows: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }]);
    expect(traces).toEqual([]);
  });

  it("결재란(작성·검토·승인·서명·확인자)과 긴 사례 문장 속 「교육 실시」는 흔적이 아니다", () => {
    const traces = findRecordTraces([
      { name: APPROVAL.info.name, extract: APPROVAL.extract },
      { name: CASES.info.name, extract: CASES.extract }
    ]);
    expect(traces).toEqual([]);
  });

  it("머리 정보란·표 머리글·별도 시트 이름의 참여·공유 이름표는 흔적이다(칸 주소와 함께)", () => {
    const headers = ["No", "유해·위험요인", "감소대책", "참여 근로자(서명)"];
    const extract = extractAt("평가표", ["위험성평가표", "", "", ""], [
      { row: 2, values: ["근로자 의견 청취", "2026-11-20", "결과 게시일", "2026-11-27"] },
      { row: 4, values: headers },
      { row: 5, values: [1, "합성 위험요인", "합성 대책 — 작업자 교육·게시", "합성 서명"] }
    ]);
    const traces = findRecordTraces([
      { name: "평가표", extract, adoptedRows: [5] },
      { name: "TBM 참석자 명단", extract: extractAt("TBM 참석자 명단", ["일자", "성명"], []) }
    ]);
    expect(traces).toEqual([
      { kind: "participation", sheet: "평가표", cell: "A2", text: "근로자 의견 청취" },
      { kind: "sharing", sheet: "평가표", cell: "C2", text: "결과 게시일" },
      { kind: "participation", sheet: "평가표", cell: "D4", text: "참여 근로자(서명)" },
      { kind: "participation", sheet: "TBM 참석자 명단", cell: null, text: "TBM 참석자 명단" },
      { kind: "sharing", sheet: "TBM 참석자 명단", cell: null, text: "TBM 참석자 명단" }
    ]);
  });

  it("병합으로 복제된 칸(mergedFrom)은 한 번만 센다", () => {
    const extract: ExtractXlsxRowsResult = {
      ok: true,
      sheet: "평가표",
      headers: ["", "", ""],
      warnings: [],
      rows: [{ rowNumber: 2, cells: { A: { cell: "A2", raw: "결과 공유" }, B: { cell: "B2", raw: "결과 공유", mergedFrom: "A2" }, C: { cell: "C2", raw: "결과 공유", mergedFrom: "A2" } } }]
    };
    expect(findRecordTraces([{ name: "평가표", extract }])).toEqual([{ kind: "sharing", sheet: "평가표", cell: "A2", text: "결과 공유" }]);
  });
});

describe("체험 경로 — 참여(RQ-P01)·공유(RQ-S02)를 파일로 판정", () => {
  it("흔적이 없으면 둘 다 「파일에서 확인한 것」(evidence: file)으로 내고, 나머지 회차 결과는 원장 묶음으로 둔다", () => {
    const result = sampleWith(APPROVAL, CASES);
    expect(result.fileCycleFindings.map((f) => f.ruleId)).toEqual(["RQ-P01", "RQ-S02"]);
    expect(result.fileCycleFindings.every((f) => f.evidence === "file" && f.target.kind === "cycle")).toBe(true);
    expect(result.fileCycleFindings.map((f) => f.level)).toEqual(["required", "warning"]);
    for (const f of result.fileCycleFindings) {
      expect(f.message).toMatch(/이 파일에서 .+찾지 못했습니다\. 확인 필요$/u);
      expect(f.basis.length).toBeGreaterThan(0);
    }
    expect(result.ledgerFindings.map((f) => f.ruleId)).toEqual(["RQ-C01", "RQ-C02", "RQ-S01", "RQ-S03"]);
    expect(result.recordNotes).toEqual([]);
  });

  it("참여 흔적이 있으면 RQ-P01 은 내지 않고 「기록 위치 확인」 참고로 낮춘다 — 공유는 따로 판정", () => {
    const record: TrialSheet = { info: sheetInfo("근로자 의견 청취", "A1:B1"), extract: extractAt("근로자 의견 청취", ["일자", "의견"], []) };
    const result = sampleWith(record);
    expect(result.fileCycleFindings.map((f) => f.ruleId)).toEqual(["RQ-S02"]);
    expect(result.recordNotes).toEqual([{ ruleId: "RQ-P01", kind: "participation", trace: { kind: "participation", sheet: "근로자 의견 청취", cell: null, text: "근로자 의견 청취" } }]);
    expect(result.ledgerFindings.map((f) => f.ruleId)).toEqual(["RQ-C01", "RQ-C02", "RQ-S01", "RQ-S03"]);
  });

  it("공유 흔적(채택 시트 머리 정보란)이 있으면 RQ-S02 만 참고로 낮춘다", () => {
    const extract = sampleExtract();
    // 견본 표 아래(15행) 「결과 게시일」 이름표 — 자료 끝 밖이라 평가 행이 아니다
    const withFooter: ExtractXlsxRowsResult = { ...extract, rows: [...extract.rows, { rowNumber: 15, cells: { No: { cell: "A15", raw: "결과 게시일" }, 작업: { cell: "B15", raw: "2026-11-27" } } }] };
    const result = runTrialSheets([{ info: sheetInfo(SAMPLE_SHEET.name, "A1:L15"), extract: withFooter }], TODAY).adopted!.result;
    expect(result.rowCount).toBe(12);
    expect(result.fileCycleFindings.map((f) => f.ruleId)).toEqual(["RQ-P01"]);
    expect(result.recordNotes.map((n) => [n.ruleId, n.trace.cell, n.trace.text])).toEqual([["RQ-S02", "A15", "결과 게시일"]]);
  });

  it("회차 결과는 파일 판정·참고·원장 묶음 세 곳 중 정확히 한 곳에 간다(빠지거나 겹치지 않음)", () => {
    for (const result of [sampleWith(), sampleWith(APPROVAL)]) {
      const placed = [...result.fileCycleFindings.map((f) => f.ruleId), ...result.recordNotes.map((n) => n.ruleId), ...result.ledgerFindings.map((f) => f.ruleId)];
      expect([...placed].sort()).toEqual(result.cycleFindings.map((f) => f.ruleId).sort());
    }
  });

  it("척도 미등록(RQ-C03)은 파일에서 읽은 결과다 — 원장 묶음이 아니라 파일 판정으로 간다", () => {
    // 가능성·중대성을 낱말로 적은 서식 — 숫자가 없어 내장 척도를 고르지 못한다(trial-core 시험과 같은 모양)
    const headers = ["No", "작업", "유해·위험요인", "가능성", "중대성", "감소대책", "담당·기한"];
    const extract = extractAt("평가", headers, [
      { row: 2, values: [1, "합성 작업 가", "합성 위험요인 가", "높음", "보통", "합성 대책 가", "작업반장\n2026. 12. 15."] },
      { row: 3, values: [2, "합성 작업 나", "합성 위험요인 나", "낮음", "높음", "합성 대책 나", "관리감독자\n2026. 12. 31."] }
    ]);
    const result = runTrialSheets([{ info: sheetInfo("평가", "A1:G3"), extract }], TODAY).adopted!.result;
    expect(result.scaleId).toBeNull();
    expect(result.cycleFindings.some((f) => f.ruleId === "RQ-C03")).toBe(true);
    expect(result.fileCycleFindings.map((f) => f.ruleId)).toContain("RQ-C03");
    expect(result.ledgerFindings.map((f) => f.ruleId)).not.toContain("RQ-C03");
  });

  it("findings·missing·basisCount 는 그대로(견본 스냅숏·내려받기 표·익명 측정 불변)", () => {
    const sample = runSampleCheck(TODAY);
    const result = sampleWith();
    expect(result.findings).toEqual(sample.findings);
    expect(result.missing).toBe(result.rowFindings.length);
    expect(sample.missing).toBe(sample.findings.length);
    // 견본 결과에도 화면이 쓸 묶음이 실린다
    expect(sample.fileCycleFindings.map((f) => f.ruleId)).toEqual(["RQ-P01", "RQ-S02"]);
    expect(sample.ledgerFindings.map((f) => f.ruleId)).toEqual(["RQ-C01", "RQ-C02", "RQ-S01", "RQ-S03"]);
    expect(sample.contentFindings).toEqual([]);
  });
});

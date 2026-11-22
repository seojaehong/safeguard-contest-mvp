import { describe, expect, it } from "vitest";
import { mapExtractedRows, type RiskV0Binding } from "@/lib/risk-v0/binding";
import type { ExtractXlsxRowsResult, ExtractedXlsxCell } from "@/lib/risk-v0/office-contract";

// 합성 추출 결과 — 실제 사업장·현장 자료가 아니다.
const COLS: Record<string, string> = {
  번호: "A",
  공정: "B",
  "유해위험요인": "C",
  가능성: "D",
  중대성: "E",
  위험성: "F",
  감소대책: "G",
  "작성자 서명": "H",
  비고: "I"
};

function cell(header: string, row: number, raw: ExtractedXlsxCell["raw"]): ExtractedXlsxCell {
  return { cell: `${COLS[header]}${row}`, raw };
}

function syntheticRow(rowNumber: number, values: Partial<Record<string, ExtractedXlsxCell["raw"]>>) {
  const cells: Record<string, ExtractedXlsxCell> = {};
  for (const header of Object.keys(COLS)) cells[header] = cell(header, rowNumber, values[header] ?? null);
  return { rowNumber, cells };
}

function syntheticExtract(): ExtractXlsxRowsResult {
  return {
    ok: true,
    sheet: "평가표",
    headers: Object.keys(COLS),
    rows: [
      syntheticRow(5, {
        번호: 1,
        공정: "합성 공정 가",
        유해위험요인: "지게차 후진 중 보행자 충돌",
        가능성: "상",
        중대성: "A",
        위험성: "높음 (6)",
        감소대책: "후방 감지기 설치",
        "작성자 서명": "SIGN-SECRET-1"
      }),
      syntheticRow(6, { 번호: 2, 공정: "합성 공정 나", 유해위험요인: "  ", 가능성: 2, 중대성: 3, "작성자 서명": "SIGN-SECRET-2" }),
      syntheticRow(7, { "작성자 서명": "SIGN-SECRET-3" }),
      syntheticRow(8, {}),
      syntheticRow(9, { 번호: 3, 공정: "합성 공정 다", 유해위험요인: "절단기 날 접촉", 가능성: 2, 중대성: 3, 위험성: 6 })
    ],
    warnings: []
  };
}

const BINDING: RiskV0Binding = {
  scaleId: "kosha_3x3_v1",
  method: "빈도·강도 3×3",
  columns: {
    공정: "process",
    유해위험요인: "hazard",
    가능성: "raw:likelihood",
    중대성: "raw:severity",
    위험성: "raw:grade",
    감소대책: "controlMeasure",
    "작성자 서명": "clear"
  }
};

const META = { fileSha12: "abcdef012345", sheet: "평가표" };

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

describe("mapExtractedRows", () => {
  it("입력 행 수 = adopted + excluded + unresolved", () => {
    const extract = syntheticExtract();
    const result = mapExtractedRows(extract, BINDING, META);
    expect(result.adopted.length + result.excluded.length + result.unresolved.length).toBe(extract.rows.length);
    expect(result.adopted.map((r) => r.sourceAnchor?.cell)).toEqual(["C5", "C9"]);
  });

  it("빈 행은 excluded('빈 행'), 서명만 있는 행도 빈 행", () => {
    const result = mapExtractedRows(syntheticExtract(), BINDING, META);
    expect(result.excluded).toEqual([
      { rowNumber: 7, reason: "빈 행" },
      { rowNumber: 8, reason: "빈 행" }
    ]);
  });

  it("위험요인 문장이 비면 unresolved", () => {
    const result = mapExtractedRows(syntheticExtract(), BINDING, META);
    expect(result.unresolved.map((u) => u.rowNumber)).toEqual([6]);
    expect(result.unresolved[0].reason).toMatch(/위험요인/);
  });

  it("위험요인 열이 바인딩에 없으면 빈 행 외에는 전부 unresolved", () => {
    const { 유해위험요인: _dropped, ...columns } = BINDING.columns;
    const result = mapExtractedRows(syntheticExtract(), { ...BINDING, columns }, META);
    expect(result.adopted).toEqual([]);
    expect(result.unresolved.map((u) => u.rowNumber)).toEqual([5, 6, 9]);
  });

  it("원값을 글자 그대로 raw 에 둔다(「높음 (6)」·「A」·「상」)", () => {
    const [first, second] = mapExtractedRows(syntheticExtract(), BINDING, META).adopted;
    expect(first.raw).toEqual({ likelihood: "상", severity: "A", grade: "높음 (6)" });
    expect(second.raw).toEqual({ likelihood: 2, severity: 3, grade: 6 });
  });

  it("공통 칸: scaleId·method·acceptable unknown·필드 대응", () => {
    const [first] = mapExtractedRows(syntheticExtract(), BINDING, META).adopted;
    expect(first.scaleId).toBe("kosha_3x3_v1");
    expect(first.method).toBe("빈도·강도 3×3");
    expect(first.acceptable).toBe("unknown");
    expect(first.process).toBe("합성 공정 가");
    expect(first.hazard).toBe("지게차 후진 중 보행자 충돌");
    expect(first.controlMeasure).toBe("후방 감지기 설치");
    expect(first.location).toBe("");
    expect(first.controlStage).toBeNull();
    expect(first.controlId).toBeUndefined();
  });

  it("sourceAnchor = {fileSha12, sheet, cell} — cell 은 엔진이 준 주소 그대로", () => {
    const extract = syntheticExtract();
    extract.rows[0].cells["유해위험요인"].cell = "$C$5";
    const [first] = mapExtractedRows(extract, BINDING, META).adopted;
    expect(first.sourceAnchor).toEqual({ fileSha12: "abcdef012345", sheet: "평가표", cell: "$C$5" });
  });

  it("hazardId 는 행마다 다르고 같은 입력이면 같다", () => {
    const a = mapExtractedRows(syntheticExtract(), BINDING, META).adopted.map((r) => r.hazardId);
    const b = mapExtractedRows(syntheticExtract(), BINDING, META).adopted.map((r) => r.hazardId);
    expect(new Set(a).size).toBe(2);
    expect(a).toEqual(b);
  });

  it("'clear' 열(서명) 값은 어떤 결과에도 나타나지 않는다", () => {
    const result = mapExtractedRows(syntheticExtract(), BINDING, META);
    expect(JSON.stringify(result)).not.toContain("SIGN-SECRET");
  });

  it("입력 객체를 바꾸지 않는다(동결 입력에서도 예외 없음)", () => {
    const extract = deepFreeze(syntheticExtract());
    const binding = deepFreeze({ ...BINDING, columns: { ...BINDING.columns } });
    const before = JSON.stringify(extract);
    expect(() => mapExtractedRows(extract, binding, META)).not.toThrow();
    expect(JSON.stringify(extract)).toBe(before);
  });
});

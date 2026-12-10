import { describe, expect, it } from "vitest";
import type { XlsxSpecSheet } from "@/lib/risk-v0/office-contract";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { getScale, SCALE_IDS } from "@/lib/risk-v0/scale-registry";
import { buildV0WorkbookSpec, type V0WorkbookMeta } from "@/lib/risk-v0/workbook-spec";

const meta: V0WorkbookMeta = {
  siteName: "합성 사업장", cycle: "합성 정기 회차", basisAt: "2026-12-11", status: { label: "초안" },
};
const rawSamples: Readonly<Record<string, string | number>> = {
  result: "A", level: "상", likelihood: 2, severity: 3, riskLevel: "높음 (6)",
};

const marker = (index: number) => `〈합성 항목 ${index + 1}〉`;
const rows: RiskV0Row[] = SCALE_IDS.map((scaleId, index) => {
  const scale = getScale(scaleId);
  if (!scale) throw new Error(`미등록 척도: ${scaleId}`);
  const raw = Object.fromEntries(scale.rawKeys.map(key => {
    if (!(key in rawSamples)) throw new Error(`합성 원값이 필요합니다: ${scaleId}.${key}`);
    return [key, rawSamples[key]];
  }));
  const tag = marker(index);
  return {
    hazardId: index === 0 ? "추가-3b4280bf" : `H-${String(index).padStart(3, "0")}`,
    location: `${tag} 작업장`, process: `${tag} 공정`, task: `${tag} 작업`, equipment: `${tag} 설비`,
    hazardCategory: "기계적", cause: `${tag} 원인`, accidentType: "끼임", hazard: `${tag} 위험`,
    identificationMethod: "순회점검", workerReported: null, currentControls: `${tag} 현재 조치`,
    method: scale.method, scaleId, acceptable: "unacceptable", raw,
    controlMeasure: `${tag} 대책`, controlStage: index % 2 ? "engineering" : "elimination",
    legalRequirement: "", interimMeasure: "", owner: `${tag} 담당`, due: "", completedDate: "",
    verificationChecker: "", verificationDate: "", workerRepConfirmed: null,
  };
});

function sheet(sheets: readonly XlsxSpecSheet[], name: string) {
  const found = sheets.find(s => s.name === name);
  if (!found) throw new Error(`시트 없음: ${name}`);
  return found;
}

function firstDataRow(s: XlsxSpecSheet) {
  return (s.title ? 1 : 0) + (s.headerRows?.length ?? 0) + 2;
}

function columnLetter(index: number) {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
  }
  return letters;
}

function* visibleText(s: XlsxSpecSheet) {
  if (s.title) yield { at: "제목", value: s.title, header: false };
  for (const [i, cells] of (s.headerRows ?? []).entries()) {
    for (const [j, value] of cells.entries()) {
      if (value !== null) yield { at: `추가 머리 ${i + 1}행 ${j + 1}열`, value, header: true };
    }
  }
  for (const col of s.columns) yield { at: "열 머리", value: col.header, header: true };
  for (const [i, row] of (s.rows ?? []).entries()) {
    for (const col of s.columns) {
      const value = row[col.key];
      if (value != null) yield { at: `데이터 ${i + 1}행 ${col.header}`, value: String(value), header: false };
    }
  }
  for (const validation of s.validations ?? []) {
    for (const value of validation.list) yield { at: `목록 ${validation.range}`, value, header: false };
  }
}

describe("기본 서식 엑셀", () => {
  it("B1 어느 시트에도 척도 ID 열이 없고 판단기준의 첫 열은 방법이다", () => {
    const { sheets } = buildV0WorkbookSpec(meta, rows);
    for (const s of sheets) expect(s.columns.map(c => c.header), s.name).not.toContain("척도 ID");
    expect(sheet(sheets, "1 판단기준·허용수준").columns[0].header).toBe("방법");
  });

  it("B2 사전조사·평가표·감소대책에서 같은 위험에 입력 순서의 정수 번호를 붙인다", () => {
    const { sheets } = buildV0WorkbookSpec(meta, rows);
    for (const name of ["2 사전조사", "3 위험성평가표", "4 감소대책 실행"]) {
      const s = sheet(sheets, name);
      const first = s.columns[0];
      expect(first.header, name).toBe("번호");
      expect(s.rows?.map(r => r[first.key]), name).toEqual(rows.map((_, i) => i + 1));
      for (const [i, row] of (s.rows ?? []).entries()) {
        const values = s.columns.map(c => String(row[c.key] ?? ""));
        expect(values.some(v => v.includes(marker(i))), `${name} ${i + 1}번: ${values.join(" | ")}`).toBe(true);
      }
    }
  });

  it("B3 회의·결정은 관련 위험을 관련 번호로 표시한다", () => {
    const headers = sheet(buildV0WorkbookSpec(meta, rows).sheets, "7 회의·결정").columns.map(c => c.header);
    expect(headers).toContain("관련 번호");
    expect(headers).not.toContain("관련 위험요인 ID");
  });

  it("B4 어느 시트에도 위험요인 ID 머리가 없다", () => {
    for (const s of buildV0WorkbookSpec(meta, rows).sheets) {
      const headers = [...visibleText(s)].filter(cell => cell.header).map(cell => cell.value);
      expect(headers, s.name).not.toContain("위험요인 ID");
    }
  });

  it("B5 모든 척도의 보이는 글에 내부 코드가 없고 머리에 영문 원값 키가 없다", () => {
    const codes = [/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/, /_v\d+\b/, /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/, /추가-[0-9a-f]{6,}/];
    const rawHeader = /\b(?:likelihood|severity|riskLevel|level|result)\b/;
    const hits: string[] = [];
    for (const s of buildV0WorkbookSpec(meta, rows).sheets) {
      for (const { at, value, header } of visibleText(s)) {
        if (codes.some(re => re.test(value)) || (header && rawHeader.test(value))) {
          hits.push(`${s.name} / ${at}: ${value}`);
        }
      }
    }
    expect(hits, hits.join("\n")).toEqual([]);
  });

  it("B6 평가표에서 번호 열과 머리까지 고정한다", () => {
    const main = sheet(buildV0WorkbookSpec(meta, rows).sheets, "3 위험성평가표");
    expect(main.freeze).toBe(`B${firstDataRow(main)}`);
  });

  it("B7 허용 여부·방법·대책 단계 목록이 이동한 열의 데이터 행에 적용된다", () => {
    const main = sheet(buildV0WorkbookSpec(meta, rows).sheets, "3 위험성평가표");
    function listFor(key: string) {
      const index = main.columns.findIndex(c => c.key === key);
      expect(index, key).toBeGreaterThanOrEqual(0);
      const column = columnLetter(index);
      const first = firstDataRow(main);
      const rule = main.validations?.find(({ range }) => {
        const match = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(range);
        return match && match[1] === column && match[3] === column
          && Number(match[2]) === first && Number(match[4]) >= first + rows.length - 1;
      });
      if (!rule) throw new Error(`${key}: ${column}${first}부터 데이터 행을 덮는 목록 없음`);
      return rule.list;
    }
    expect(listFor("acceptable")).toEqual(["허용 가능", "허용 불가", "조건부 허용", "미정"]);
    expect(listFor("method")).toEqual(expect.arrayContaining(["체크리스트", "3단계 판단", "빈도·강도 3×3"]));
    const stages = listFor("controlStage");
    expect(stages).toHaveLength(4);
    expect(new Set(stages).size).toBe(4);
    for (const r of main.rows ?? []) expect(stages).toContain(r.controlStage);
  });
});

import { describe, expect, it } from "vitest";
import { ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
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

  it("B8 원장 행의 등록 척도는 기준표·평가표·방법 목록에서 같은 이름이고 미등록 척도는 행의 방법을 쓴다", () => {
    const cases = [
      { scaleKey: "three_level_v1", method: "3단계 판단법" },
      { scaleKey: "kosha_3x3_v1", method: "빈도·강도법" },
      { scaleKey: "fixture_custom", method: "합성 현장 판단법" },
    ];
    const input = cases.map(({ scaleKey, method }, i) => {
      const hazard = `합성 원장 위험 ${i + 1}`;
      return ledgerRowToV0Row({
        id: `0000000${i + 1}-0000-4000-8000-000000000001`,
        organization_id: "00000000-0000-4000-8000-000000000010",
        site_id: "00000000-0000-4000-8000-000000000020",
        cycle_id: "00000000-0000-4000-8000-000000000030",
        scale_id: `00000000-0000-4000-8000-00000000004${i}`,
        hazard_id: null, source_file_id: null, anchor_sha256: null, anchor_sheet: null,
        anchor_row: null, anchor_cell: null, display_order: i + 1,
        location: "", process: "", task: "", equipment: "", hazard_category: "", cause: "",
        accident_type: "", hazard_text: hazard, current_controls: "", method, acceptable: "unknown",
        raw_values: { scale: { likelihood: 2, severity: 3, riskLevel: "상" } }, residual_raw: null,
      }, { hazard }, scaleKey);
    });
    const { sheets } = buildV0WorkbookSpec(meta, input);
    const criteria = sheet(sheets, "1 판단기준·허용수준");
    const criteriaMethods = criteria.rows?.map(row => row[criteria.columns[0].key]);
    const main = sheet(sheets, "3 위험성평가표");
    const methodIndex = main.columns.findIndex(col => col.key === "method");
    expect(methodIndex).toBeGreaterThanOrEqual(0);
    const letter = columnLetter(methodIndex);

    for (const [i, { scaleKey, method }] of cases.entries()) {
      const cell = main.rows?.[i]?.[main.columns[methodIndex].key];
      const registered = getScale(scaleKey);
      if (scaleKey === "fixture_custom") {
        expect(cell).toBe(method);
        continue;
      }
      if (!registered) throw new Error(`등록 척도가 필요합니다: ${scaleKey}`);
      expect(cell).toBe(registered.method);
      expect(criteriaMethods).toContain(cell);
      const rowNumber = firstDataRow(main) + i;
      const rule = main.validations?.find(({ range }) => {
        const m = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(range);
        return m && m[1] === letter && m[3] === letter
          && Number(m[2]) <= rowNumber && Number(m[4]) >= rowNumber;
      });
      expect(rule?.list, `${letter}${rowNumber} 방법 목록`).toContain(cell);
    }
  });

  it("B9 개선 전후 원값의 키 순서와 행이 달라도 같은 추가 항목 번호를 쓰고 1부터 빈틈없이 붙인다", () => {
    const { sheets } = buildV0WorkbookSpec(meta, [
      {
        ...rows[0],
        raw: { result: "A", fixtureTin: "전 가", fixtureOak: "전 나", fixtureAsh: "전 다" },
        residualRaw: { fixtureOak: "후 나", result: "B", fixtureTin: "후 가", fixtureElm: "후 라" },
      },
      {
        ...rows[1],
        raw: { level: "중", fixtureElm: "전 라", fixtureBeech: "개선 전 전용" },
        residualRaw: { level: "하", fixtureAsh: "후 다", fixturePine: "개선 후 전용" },
      },
    ]);
    const before = sheet(sheets, "3 위험성평가표");
    const after = sheet(sheets, "4 감소대책 실행");
    // 셀 값으로 원래 키를 추적해 열 순서와 내부 열 key 에 의존하지 않는다.
    function headerFor(s: XlsxSpecSheet, value: string) {
      const cols = s.columns.filter(col => s.rows?.some(row => row[col.key] === value));
      expect(cols, `${s.name} / ${value}`).toHaveLength(1);
      return cols[0].header;
    }
    function numberFor(s: XlsxSpecSheet, value: string) {
      const header = headerFor(s, value);
      const pattern = s === after ? /^개선 후 추가 항목 ([1-9]\d*)$/ : /^추가 항목 ([1-9]\d*)$/;
      const match = pattern.exec(header);
      if (!match) throw new Error(`${s.name} / ${value}의 추가 항목 머리: ${header}`);
      return Number(match[1]);
    }
    const numbers = ["가", "나", "다", "라"].map(tag => {
      const n = numberFor(before, `전 ${tag}`);
      expect(numberFor(after, `후 ${tag}`)).toBe(n);
      return n;
    });
    numbers.push(numberFor(before, "개선 전 전용"), numberFor(after, "개선 후 전용"));
    expect(numbers.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

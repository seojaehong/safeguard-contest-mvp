import { describe, expect, it } from "vitest";
import { buildV0WorkbookSpec, V0_SHEET_NAMES, type V0WorkbookMeta } from "@/lib/risk-v0/workbook-spec";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import type { XlsxSpecSheet } from "@/lib/risk-v0/office-contract";

// 합성 행 — 실제 사업장 자료가 아니다.
function row(overrides: Partial<RiskV0Row> & Pick<RiskV0Row, "hazardId">): RiskV0Row {
  return {
    location: "합성 작업장",
    process: "합성 공정",
    task: "합성 작업",
    equipment: "",
    hazardCategory: "기계적",
    cause: "",
    accidentType: "끼임",
    hazard: "합성 위험요인",
    identificationMethod: "순회점검",
    workerReported: null,
    currentControls: "",
    method: "빈도·강도 3×3",
    scaleId: "kosha_3x3_v1",
    acceptable: "unknown",
    raw: { likelihood: 2, severity: 3 },
    controlMeasure: "방호덮개 설치",
    controlStage: "engineering",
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

const draftMeta: V0WorkbookMeta = {
  siteName: "합성 사업장",
  cycle: "2026 정기",
  basisAt: "2026-11-01",
  status: { label: "초안" }
};

const rows: RiskV0Row[] = [
  row({ hazardId: "H-001", acceptable: "acceptable" }),
  row({
    hazardId: "H-002",
    method: "3단계 판단",
    scaleId: "three_level_v1",
    raw: { level: "상", note: "높음 (6)" },
    acceptable: "unacceptable",
    controlStage: "elimination"
  }),
  row({ hazardId: "H-003", method: "체크리스트", scaleId: "checklist_v1", raw: { result: "A" }, controlStage: null })
];

function sheet(name: string, spec = buildV0WorkbookSpec(draftMeta, rows)): XlsxSpecSheet {
  const found = spec.sheets.find((s) => s.name === name);
  if (!found) throw new Error(`시트 없음: ${name}`);
  return found;
}

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

describe("buildV0WorkbookSpec", () => {
  it("시트 8개 이름·순서가 고정이다", () => {
    const spec = buildV0WorkbookSpec(draftMeta, rows);
    expect(spec.sheets.map((s) => s.name)).toEqual([
      "0 표지·결재",
      "1 판단기준·허용수준",
      "2 사전조사",
      "3 위험성평가표",
      "4 감소대책 실행",
      "5 참여 기록",
      "6 공유 기록",
      "7 회의·결정"
    ]);
    expect([...V0_SHEET_NAMES]).toEqual(spec.sheets.map((s) => s.name));
  });

  it("본표는 번호로 시작하고 척도 ID 없이 방법·허용 여부와 원값을 보인다", () => {
    const main = sheet("3 위험성평가표");
    const keys = main.columns.map((c) => c.key);
    expect(main.columns[0].header).toBe("번호"); // PR B(261211): 척도 ID 제거·번호 열
    expect(main.columns.map((c) => c.header)).not.toContain("척도 ID");
    for (const k of ["method", "acceptable"]) expect(keys).toContain(k);
    expect(main.rows?.map((r) => r[keys[0]])).toEqual([1, 2, 3]);
    const h2 = main.rows?.[1];
    expect(h2).toBeDefined();
    const values = Object.values(h2 ?? {});
    expect(values).toContain("상");
    expect(values).toContain("높음 (6)");
    const h3 = main.rows?.[2];
    expect(Object.values(h3 ?? {})).toContain("A");
    expect(h2?.acceptable).toBe("허용 불가");
    expect(h3?.acceptable).toBe("미정");
  });

  it("유효성 목록 — 허용 여부·방법·대책 단계 4단이 본표 해당 열에 걸린다", () => {
    const main = sheet("3 위험성평가표");
    const letterOf = (key: string) => columnLetter(main.columns.findIndex((c) => c.key === key));
    const byCol = (key: string) => main.validations?.find((v) => v.range.startsWith(letterOf(key)));
    expect(byCol("acceptable")?.list).toEqual(["허용 가능", "허용 불가", "조건부 허용", "미정"]);
    expect(byCol("method")?.list).toEqual(expect.arrayContaining(["체크리스트", "3단계 판단", "빈도·강도 3×3"]));
    expect(byCol("controlStage")?.list).toHaveLength(4);
    for (const v of main.validations ?? []) {
      expect(v.list.join(",").length).toBeLessThanOrEqual(255);
      expect(v.list.some((x) => /[,"]/.test(x))).toBe(false);
    }
  });

  it("모든 시트 인쇄 = landscape·A4·fitToWidth 1·printTitlesRows 지정", () => {
    for (const s of buildV0WorkbookSpec(draftMeta, rows).sheets) {
      expect(s.print?.orientation).toBe("landscape");
      expect(s.print?.paper).toBe("A4");
      expect(s.print?.fitToWidth).toBe(1);
      expect(s.print?.printTitlesRows).toMatch(/^[1-9]\d*:[1-9]\d*$/);
    }
  });

  it("결재 4칸에 근로자대표가 있고 서명 칸은 값이 없다", () => {
    const cover = sheet("0 표지·결재");
    expect(cover.columns.map((c) => c.header)).toEqual(["작성 담당자", "검토자", "근로자대표", "승인자"]);
    expect(cover.rows?.length ?? 0).toBeGreaterThan(0);
    for (const r of cover.rows ?? []) {
      for (const v of Object.values(r)) expect(v === null || v === undefined || v === "").toBe(true);
    }
  });

  it("엔진 zod 상한 안 — 시트당 열 ≤200·유효성 ≤200·머리행 ≤20·시트 ≤50·목록 ≤100", () => {
    const spec = buildV0WorkbookSpec(draftMeta, rows);
    expect(spec.sheets.length).toBeLessThanOrEqual(50);
    for (const s of spec.sheets) {
      expect(s.columns.length).toBeGreaterThan(0);
      expect(s.columns.length).toBeLessThanOrEqual(200);
      expect(s.validations?.length ?? 0).toBeLessThanOrEqual(200);
      expect(s.headerRows?.length ?? 0).toBeLessThanOrEqual(20);
      for (const hr of s.headerRows ?? []) expect(hr.length).toBeLessThanOrEqual(200);
      for (const v of s.validations ?? []) expect(v.list.length).toBeLessThanOrEqual(100);
      expect(s.name.length).toBeLessThanOrEqual(31);
      expect(/[\\/?*[\]:]/.test(s.name)).toBe(false);
      const keys = new Set(s.columns.map((c) => c.key));
      expect(keys.size).toBe(s.columns.length);
      for (const r of s.rows ?? []) for (const k of Object.keys(r)) expect(keys.has(k)).toBe(true);
    }
  });

  it("법령 문구 = 고시 제2026-73호·시행규칙 원문(참여 4단계·공유 7종·기록 항목·보존 3년 기산)", () => {
    const participation = sheet("5 참여 기록");
    expect(participation.title).toContain("고시 제6조①");
    expect(participation.rows?.map((r) => r.step)).toEqual([
      "유해ㆍ위험 요인 파악",
      "위험성 결정",
      "개선대책 수립",
      "개선대책 이행 후 위험성이 허용 가능한 수준이 되었는지 확인"
    ]);
    expect(participation.validations?.[0].list).toEqual(["사업장 순회 점검", "설문조사", "면담", "그 밖에 의견 수렴 방법"]);

    const sharing = sheet("6 공유 기록");
    expect(sharing.title).toContain("고시 제17조");
    expect(JSON.stringify(sharing)).not.toContain("제13조");
    expect(sharing.rows?.map((r) => r.item)).toEqual([
      "위험성평가 실시 전: 위험성평가 실시 일정",
      "위험성평가 실시 후: 파악한 유해ㆍ위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용 및 이행 결과"
    ]);
    expect(sharing.validations?.[0].list).toEqual([
      "법 제29조에 따른 안전보건교육",
      "설명회 개최",
      "사업장 게시",
      "문서 전달",
      "작업 전 안전점검회의 등 정기적인 회의",
      "전자적인 방법을 통한 전달",
      "그 밖에 입증 가능한 명시적인 방법"
    ]);

    const cover = JSON.stringify(sheet("0 표지·결재"));
    expect(cover).toContain("시행규칙 제37조의4① 1. 위험성평가 실시 시기 및 담당자 2. 위험성평가에 참여한 근로자 및 근로자대표 3. 제37조의3제2호에 따른 사항");
    expect(cover).toContain("3년간 보존");
    expect(cover).toContain("개선대책 수립을 완료한 다음 날부터 기산");
  });

  it("유효성 목록은 엔진 규칙 안 — 항목에 쉼표·따옴표 없음, 합친 길이 ≤255, 범위가 열 머리행 다음부터", () => {
    for (const s of buildV0WorkbookSpec(draftMeta, rows).sheets) {
      const head = Number(s.print?.printTitlesRows?.split(":")[0]);
      for (const v of s.validations ?? []) {
        for (const item of v.list) expect(/[,"]/.test(item)).toBe(false);
        expect(v.list.join(",").length).toBeLessThanOrEqual(255);
        expect(Number(/\d+/.exec(v.range)?.[0])).toBe(head + 1);
      }
    }
  });

  it("표지 상태 — 초안이면 「초안」, 확정이면 「확정 v{n}」", () => {
    const draftCover = sheet("0 표지·결재");
    expect(JSON.stringify(draftCover)).toContain("초안");
    const confirmed = buildV0WorkbookSpec({ ...draftMeta, status: { label: "확정", version: 3 } }, rows);
    const cover = confirmed.sheets[0];
    expect(JSON.stringify(cover)).toContain("확정 v3");
    expect(JSON.stringify(cover)).not.toContain("초안");
  });

  it("입력 행을 바꾸지 않는다(동결 입력)", () => {
    const frozen = rows.map((r) => Object.freeze({ ...r, raw: Object.freeze({ ...r.raw }) }));
    expect(() => buildV0WorkbookSpec(Object.freeze({ ...draftMeta }), Object.freeze(frozen) as RiskV0Row[])).not.toThrow();
  });
});

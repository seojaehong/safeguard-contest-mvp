import { describe, expect, it } from "vitest";
import { buildV0WorkbookSpec, V0_SHEET_NAMES, type V0WorkbookMeta } from "@/lib/risk-v0/workbook-spec";
import { suggestTarget } from "@/lib/risk-v0/sheet-binding";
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
  const simple = (level: string) => row({
    hazardId: "f518b64d-c0b3-43d5-b399-a8b6dd6b4429",
    method: "three_level_v1", scaleId: "three_level_v1", raw: { level },
    controlStage: null, location: "", process: "전처리", task: "채소 썰기"
  });

  it("표지와 기록 없는 서식에 안내를 넣고 등급이 없는 줄까지 센다", () => {
    const spec = buildV0WorkbookSpec({ ...draftMeta, period: "11월", personInCharge: "김가상" },
      [simple("상"), simple("중"), simple("하"), simple(""), simple("상")]);
    const [cover] = spec.sheets;
    expect(cover.title).toBe("위험성평가표");
    expect(cover.info).toEqual([
      { label: "사업장", value: draftMeta.siteName },
      { label: "평가 이름", value: draftMeta.cycle },
      { label: "실시 기간", value: "11월" },
      { label: "평가 담당자", value: "김가상" },
      { label: "평가 종류", value: "" },
      { label: "작성 기준일", value: draftMeta.basisAt },
      { label: "상태", value: "초안 — 확정 전" },
      { label: "위험 수", value: "전체 5건 · 상 2 · 중 1 · 하 1 · 미정 1" }
    ]);
    expect(cover.notes?.[0]).toContain("시행규칙 제37조의4①");
    expect(cover.notes?.[1]).toContain("3년간 보존");
    expect(cover.rowHeight).toBe(60);
    expect(cover.print?.printTitlesRows).toBe("10:10");
    for (const s of spec.sheets.slice(5)) expect(s.notes).toContain("기록이 없으면 손으로 적어 보관하세요.");
    expect(JSON.stringify(spec)).not.toMatch(/three_level_v1|f518b64d|RQ-/);
  });

  it.each(["three_level_v1", "kosha_3x3_v1", "safeclaw_5x5"] as const)("S3 %s 공정과 작업을 분리하고 폭을 지킨다", scaleId => {
    const raw = scaleId === "three_level_v1" ? { level: "상" } : { likelihood: 2, severity: 3, riskLevel: 6 };
    const input = { ...simple("상"), scaleId, raw };
    const [process, task] = ["입".repeat(16500), "하".repeat(16500)];
    const main = buildV0WorkbookSpec(draftMeta, [{ ...input, process, task }, { ...input, process: "튀김", task: "" }]).sheets[3];
    expect(main.columns.slice(1, 3).map(c => [c.header, c.group])).toEqual([["공정", "작업"], ["작업", "작업"]]);
    expect(main.rows?.[0]).toMatchObject({ process, task });
    expect(main.rows?.[1]).toMatchObject({ process: "튀김", task: "" });
    expect(main.columns.reduce((sum, c) => sum + (c.width ?? 0), 0)).toBeLessThanOrEqual(170);
    const noProcess = buildV0WorkbookSpec(draftMeta, [{ ...input, process: "" }]).sheets[3];
    expect(noProcess.columns.map(c => c.key)).not.toContain("process");
    expect(noProcess.rows?.[0].task).toBe(input.task);
  });

  it("S7 모든 위험 문장이 비어도 다시 올릴 초안의 위험 열을 남긴다", () => {
    const blank = { ...simple(""), hazard: "" };
    const main = buildV0WorkbookSpec(draftMeta, [blank, blank]).sheets[3];
    expect(main.columns.find(c => c.key === "hazard")?.header).toBe("위험한 상황과 결과");
    expect(main.rows?.map(r => r.hazard)).toEqual(["", ""]);
  });

  it("위험성을 아무 줄도 정하지 않았어도 적을 칸을 남기고 다시 올리면 위험성으로 읽는다", () => {
    const main = buildV0WorkbookSpec(draftMeta, [row({ hazardId: "H-1", scaleId: "three_level_v1", raw: {} })]).sheets[3];
    const column = main.columns.find(c => c.key === "grade");
    expect(column).toMatchObject({ header: "위험성", group: "현재 위험성" });
    expect(suggestTarget("현재 위험성 / 위험성")).toEqual(suggestTarget("위험성"));
    expect(suggestTarget("위험성")).toBe("scale:riskLevel");
  });

  it("S6 사람이 쓴 품번과 외부 식별자는 같은 모양의 내부 코드까지 그대로 둔다", () => {
    const uuid = "cda3e6d6-6df0-41a0-b048-01ff23e1def7";
    const text = `RQ-42 · 부품 RQ-AB12 교환, 설비 RQ-2026-01, RQ-R13, three_level_v1, ${uuid}`;
    const [cover, , survey, main, action, participation, sharing, meetings] = buildV0WorkbookSpec({
      ...draftMeta, siteName: text, participation: [{ note: text }], sharing: [{ note: text }],
      meetings: [{ note: "RQ-42 · 품번 확인", decision: text }, { note: "부품 RQ-R13 · 교체", decision: uuid }]
    }, [{ ...simple("중"), task: text, hazard: "RQ-R13 · 통로 점검", controlMeasure: text, raw: { level: "중", extra: uuid } }]).sheets;
    expect.soft(cover.info?.[0].value).toBe(text);
    for (const sheet of [survey, main]) expect.soft(sheet.rows?.[0]).toMatchObject({ task: text, hazard: "RQ-R13 · 통로 점검" });
    expect.soft(main.rows?.[0]?.["raw:extra"]).toBe(uuid);
    expect.soft(action.rows?.[0]?.controlMeasure).toBe(text);
    for (const sheet of [participation, sharing]) expect.soft(sheet.rows?.[0]?.note).toBe(text);
    expect.soft(meetings.rows).toEqual([{ note: "RQ-42 · 품번 확인", decision: text }, { note: "부품 RQ-R13 · 교체", decision: uuid }]);
  });

  it("S5 숫자 문자열도 내장 척도로 계산하고 칸에는 숫자로 넣는다", () => {
    const raw = { likelihood: "2", severity: "3" };
    const [cover, , , main] = buildV0WorkbookSpec(draftMeta, [{ ...rows[0], raw }]).sheets;
    expect(main.rows?.[0]).toMatchObject({ "raw:likelihood": 2, "raw:severity": 3, grade: "높음" });
    expect(cover.info?.at(-1)?.value).toContain("높음 1");
  });

  it("S4 상·중·하와 다른 단계와 체크 결과도 계산 등급 대신 원값 열로 읽는다", () => {
    for (const [input, value] of [[simple("고"), "고"], [rows[2], "A"]] as const) {
      const main = buildV0WorkbookSpec(draftMeta, [input]).sheets[3];
      const original = main.columns.filter(c =>
        suggestTarget([c.group, c.header].filter(Boolean).join(" / ")) === "scale:riskLevel");
      expect.soft(original.map(c => main.rows?.[0][c.key])).toEqual([value]);
    }
    expect(suggestTarget("결과")).toBe("unbound");
  });

  it("S4 원문 위치와 계산 등급은 장소·원래 위험성에 연결하지 않는다", () => {
    const sourceAnchor = { fileSha256: "a".repeat(64), sheet: "원본", row: 8, cell: "C8" };
    const main = buildV0WorkbookSpec(draftMeta, [{ ...rows[0], location: "", sourceAnchor }]).sheets[3];
    expect(main.rows?.[0]).toMatchObject({ grade: "높음", sourceAnchor: "aaaaaaaaaaaa:원본!C8" });
    const bindings = main.columns.map(c => suggestTarget([c.group, c.header].filter(Boolean).join(" / ")));
    expect.soft(main.columns.find(c => c.key === "grade")?.header).toContain("(참고)");
    expect.soft(bindings).not.toContain("scale:riskLevel");
    expect.soft(bindings).not.toContain("field:location");
    expect(suggestTarget("위치")).toBe("field:location");
    expect(suggestTarget("등급")).toBe("scale:riskLevel");
    expect(suggestTarget("현재 위험성 / 위험성")).toBe("scale:riskLevel");
  });

  it("기본 평가표는 같은 단계와 등급만 합치고 공정·작업 및 빈 입력칸을 남긴다", () => {
    const main = buildV0WorkbookSpec(draftMeta, [simple("중"), simple(""), simple("하")]).sheets[3];
    expect(main.columns.map(c => c.header)).toEqual([
      "번호", "공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성", "허용 가능 여부", "개선대책", "담당", "예정일", "완료일", "개선 후 위험성"
    ]);
    expect(main.columns.reduce((sum, c) => sum + (c.width ?? 0), 0)).toBeLessThanOrEqual(170);
    expect(main.columns.slice(5, 7).map(c => c.group)).toEqual(["현재 위험성", "현재 위험성"]);
    expect(main.columns.slice(8).every(c => c.group === "개선 계획")).toBe(true);
    expect(main.columns[5].tones).toMatchObject({ 상: "red", 중: "amber", 하: "green" });
    expect(main.columns[6].tones).toBeUndefined();
    expect(main.rows?.map(r => r[main.columns[5].key])).toEqual(["중", null, "하"]);
    expect(main.rows?.[0]).toMatchObject({ process: "전처리", task: "채소 썰기" });
    expect(main.info).toEqual([{ label: "위험 수", value: expect.any(String) }, { label: "방법", value: "3단계 판단" }]);
    expect(main.freeze).toBe("B6");
    expect(main.print?.printTitlesRows).toBe("4:5");
    expect(main.validations?.map(v => v.range)).toEqual(["G6:G205"]);
  });

  it("평가표는 개선 후 위험성을 아직 안 적었어도 완료일 옆에 적을 칸을 두고, 적은 값은 그대로 보인다", () => {
    const three = (raw: Record<string, unknown>, residualRaw?: Record<string, unknown>) =>
      row({ hazardId: "H-R", method: "3단계 판단", scaleId: "three_level_v1", raw, ...(residualRaw ? { residualRaw } : {}) });
    const empty = sheet("3 위험성평가표", buildV0WorkbookSpec(draftMeta, [three({ riskLevel: "상" })]));
    const headers = empty.columns.map(c => c.header);
    expect(headers[headers.indexOf("완료일") + 1]).toBe("개선 후 위험성");
    const column = empty.columns.find(c => c.header === "개선 후 위험성")!;
    expect(empty.rows?.[0][column.key] ?? null).toBeNull();
    expect(suggestTarget(`${column.group} / ${column.header}`)).toBe("scale:residualRiskLevel");

    const written = sheet("3 위험성평가표", buildV0WorkbookSpec(draftMeta, [three({ riskLevel: "상" }, { riskLevel: "하" }), three({ riskLevel: "중" })]));
    expect(written.rows?.map(r => r[column.key] ?? null)).toEqual(["하", null]);

    // 안내서의 체크리스트·핵심요인 기술법 서식에는 이 칸이 없다. 원장은 체크 결과를 riskLevel 로 저장하고, 아직 비어 있을 수도 있다
    for (const [scaleId, raw] of [
      ["checklist_v1", { result: "적정" }], ["checklist_v1", { riskLevel: "부적합" }], ["checklist_v1", {}], ["direct_v1", {}]
    ] as const) {
      const main = sheet("3 위험성평가표", buildV0WorkbookSpec(draftMeta, [row({ hazardId: "H-C", method: "", scaleId, raw })]));
      expect(main.columns.map(c => c.header), `${scaleId} ${JSON.stringify(raw)}`).not.toContain("개선 후 위험성");
    }
  });

  it("다른 원값, 뒷줄에만 있는 값, 0과 false도 실제 출력 열에 보존한다", () => {
    const [, , survey, main, action] = buildV0WorkbookSpec(draftMeta, [simple("중"), {
      ...simple("고"), raw: { level: "고", extra: 0, empty: "" }, residualRaw: { extra: false, empty: null },
      equipment: "절단기", workerReported: false, owner: "김가상", due: "12월", completedDate: "12월 3일",
      location: "주방", interimMeasure: "=임시", legalRequirement: "점검 사항", verificationChecker: "이가상"
    }]).sheets;
    for (const s of [survey, main, action]) {
      for (const r of s.rows ?? []) expect(Object.keys(r).sort()).toEqual(s.columns.map(c => c.key).sort());
      expect(s.columns.map(c => c.key)).not.toContain("cause");
    }
    expect(survey.rows?.[1]).toMatchObject({ equipment: "절단기", workerReported: "아니오" });
    expect(main.rows?.[1]).toMatchObject({ "raw:level": "고", grade: "상", "raw:extra": 0,
      location: "주방", interimMeasure: "=임시", legalRequirement: "점검 사항" });
    expect(main.columns.map(c => c.key)).not.toContain("raw:empty");
    expect(action.columns.map(c => c.key)).not.toContain("residual:empty");
    expect(action.rows?.[1]).toMatchObject({ "residual:extra": false, verificationChecker: "이가상" });
    for (const s of [main, action]) expect(s.rows?.[1]).toMatchObject({ owner: "김가상", due: "12월", completedDate: "12월 3일" });
  });

  it("시트 8개 이름·순서가 고정이다", () => {
    const spec = buildV0WorkbookSpec(draftMeta, rows);
    expect(spec.sheets.map((s) => s.name)).toEqual([
      "0 표지·결재",
      "1 판단기준·허용수준",
      "2 사전조사",
      "3 위험성평가표",
      "4 개선대책 실행",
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
      expect(s.style).toBe("report");
      expect(s.print?.footer).toBe("page");
      expect(s.print?.printTitlesRows).toMatch(/^[1-9]\d*:[1-9]\d*$/);
    }
  });

  it("결재 4칸에 근로자대표가 있고 서명 칸은 비고 아래에 날짜 줄이 있다", () => {
    const cover = sheet("0 표지·결재");
    expect(cover.columns.map((c) => c.header)).toEqual(["작성 담당자", "검토자", "근로자대표", "승인자"]);
    expect(cover.rows?.length ?? 0).toBeGreaterThan(0);
    for (const r of cover.rows ?? []) {
      for (const v of Object.values(r)) expect(["", "날짜:"]).toContain(String(v ?? "").trim());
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
      const head = Number(s.print?.printTitlesRows?.split(":")[1]);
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

  it("원장 형식의 빈 축은 빼고 위험성 한 칸과 출처, 등급 없는 원값을 구분한다", () => {
    const sourceAnchor = { fileSha256: "a".repeat(64), sheet: "입고", row: 9, cell: "D9" };
    const source = row({ hazardId: "RQ-R13", scaleId: "three_level_v1", raw: { likelihood: undefined, severity: undefined, riskLevel: "하" },
      controlStage: null, location: "", sourceAnchor });
    const main = buildV0WorkbookSpec(draftMeta, [source]).sheets[3];
    expect(main.columns.map(c => c.header)).toEqual(["번호", "공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성", "허용 가능 여부", "개선대책", "담당", "예정일", "완료일", "개선 후 위험성", "원문 위치"]);
    expect(main.rows?.[0].sourceAnchor).toBe("aaaaaaaaaaaa:입고!D9");
    expect(JSON.stringify(main)).not.toContain("RQ-R13");
    const records = buildV0WorkbookSpec({
      ...draftMeta, meetings: [{ note: "RQ-R13 · 통로 점검", decision: "three_level_v1 적용", relatedNumbers: 1 }]
    }, [source]).sheets[7];
    expect(records.rows?.[0]).toEqual({ note: "점검 항목 · 통로 점검", decision: "3단계 판단 적용", relatedNumbers: 1 });
    const mixed = buildV0WorkbookSpec(draftMeta, [source, rows[0], rows[2]]);
    expect(mixed.sheets[3].rows?.[1]).toMatchObject({ "raw:likelihood": 2, "raw:severity": 3, grade: "높음" });
    expect(mixed.sheets[3].rows?.[2]).toMatchObject({ "raw:result": "A", grade: null });
    expect(mixed.sheets[0].info?.at(-1)?.value).toContain("높음 1");
    expect(mixed.sheets[0].info?.at(-1)?.value).toContain("미정 1");
  });
});

import { readStandardCover } from "@/lib/risk-v0/proposal";
it("D11-14 retains the empty measure header", () => {
  const spec = buildV0WorkbookSpec(draftMeta, [row({ hazardId: "H-004", controlMeasure: "" })]);
  expect(spec.sheets[3].columns.map(c => c.header)).toContain("개선대책");
});
it.each(["T00:00:00.000Z", "T09:30:45.123Z", " 09:00:00"])("D12-11 reads both endpoints from a date with %s", time => {
  const labels = ["사업장", "평가 이름", "실시 기간", "평가 담당자", "작성 기준일", "상태", "위험 수"];
  const data = { ok: true, headers: [], warnings: [], sheet: V0_SHEET_NAMES[0], rows: labels.map((raw, i) => ({ rowNumber: i+1, cells: {
    A: { cell: "A"+(i+1), raw }, B: { cell: "B"+(i+1), raw: "2026-12-24" + time }
  } })) };
  expect(readStandardCover(data)).toMatchObject({ from: "2026-12-24", to: "2026-12-24" });
});

it("우리 서식의 이름은 법령 용어 한 벌이고, 이름마다 읽는 쪽에서 알아본다", () => {
  const spec = buildV0WorkbookSpec(draftMeta, rows);
  const headers = spec.sheets.flatMap(s => s.columns.map(c => c.header));
  for (const old of ["감소대책", "허용 여부", "사고유형", "재해유형"]) expect(headers).not.toContain(old);
  expect(headers).toContain("재해형태");
  const action = spec.sheets[4].columns.map(c => c.header);
  for (const name of ["개선대책", "개선 예정일", "개선 완료일"]) expect(action).toContain(name);
  for (const [name, target] of [["재해형태", "field:accidentType"], ["개선대책", "field:controlMeasure"], ["허용 가능 여부", "acceptable"], ["개선 예정일", "field:due"], ["개선 완료일", "field:completedDate"]] as const) {
    expect(suggestTarget(name)).toBe(target);
  }
  expect(spec.sheets.every(s => s.theme === "water")).toBe(true);
});

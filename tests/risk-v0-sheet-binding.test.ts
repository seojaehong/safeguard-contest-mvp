import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import {
  HAZARD_ID_MARKER,
  buildRowDrafts,
  classifyRows,
  columnHeaders,
  parseAcceptable,
  proposeSheetBinding,
  suggestTarget,
  validateSheetBinding,
  type SheetBinding
} from "@/lib/risk-v0/sheet-binding";
import { shiftedTableRow } from "@/lib/risk-v0/sheet-binding";
import { runTrialSheets } from "@/lib/risk-v0/trial-core";
import { FILE_SHA, SCALE_SHEET, TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

describe("머리글 사전 — 결정적 후보(사람이 확정)", () => {
  it("마지막 머리 칸을 먼저 본다", () => {
    expect(suggestTarget("유해위험요인 파악 / 분류")).toBe("field:hazardCategory");
    expect(suggestTarget("유해위험요인 파악 / 유해위험요인")).toBe("field:hazard");
    expect(suggestTarget("현재 위험성 / 가능성\n(빈도)")).toBe("scale:likelihood");
    expect(suggestTarget("현재 위험성 / 위험성")).toBe("scale:riskLevel");
    expect(suggestTarget("개선 후\n위험성\n(등급)")).toBe("scale:residualRiskLevel");
    expect(suggestTarget("위험성 감소대책")).toBe("field:controlMeasure");
    expect(suggestTarget("현재안전보건조치")).toBe("field:currentControls");
    expect(suggestTarget("담당자 서명")).toBe("clear");
    expect(suggestTarget(HAZARD_ID_MARKER)).toBe("hazard_id");
    expect(suggestTarget("")).toBe("unbound");
    expect(suggestTarget("비고")).toBe("unbound");
  });
});

/** 1행 머리 + 자료 행 합성 추출(열 A부터) — 교차시험 261128 서식 모양만 본뜬 합성값 */
function flatExtract(headers: string[], rows: (string | number | null)[][]): { info: { name: string; dims: string; merges: string[] }; extract: ExtractXlsxRowsResult } {
  const cols = headers.map((_, i) => String.fromCharCode(65 + i));
  return {
    info: { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges: [] },
    extract: {
      ok: true,
      sheet: "합성",
      headers,
      warnings: [],
      rows: rows.map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, { cell: `${cols[j]}${i + 2}`, raw: r[j] }])) }))
    }
  };
}

describe("머리글 사전 — 교차시험 261128 서식(예상위험·법적 근거·담당(역할))", () => {
  it("「예상위험」은 위험요인, 「관련 법적 근거」는 관련 법령, 「담당 (역할)」은 담당", () => {
    expect(suggestTarget("잠재위험 / 예상위험")).toBe("field:hazard");
    expect(suggestTarget("관련 법적 근거")).toBe("field:legalRequirement");
    expect(suggestTarget("담당\n(역할)")).toBe("field:owner");
    expect(suggestTarget("담당 (역할)")).toBe("field:owner");
  });

  const SENTENCE = ["프레스 금형 교체 중 슬라이드가 내려와 손이 끼일 위험", "소재 투입 중 손이 금형 사이에 들어갈 위험"];
  const CATEGORY = ["기계적 요인", "기계적 요인"];

  it("위험요인 후보가 두 열이면 문장 열을 위험요인으로 묶는다(분류어 열이 왼쪽이어도)", () => {
    const right = flatExtract(["예상위험", "위험요인", "빈도"], SENTENCE.map((s, i) => [s, CATEGORY[i], 3]));
    const left = flatExtract(["위험요인", "예상위험", "빈도"], SENTENCE.map((s, i) => [CATEGORY[i], s, 3]));
    const target = (x: ReturnType<typeof flatExtract>) => Object.fromEntries(proposeSheetBinding(x.info, x.extract).columns.map((c) => [c.header, c.target]));
    expect(target(right)).toMatchObject({ 예상위험: "field:hazard", 위험요인: "unbound" });
    expect(target(left)).toMatchObject({ 예상위험: "field:hazard", 위험요인: "unbound" });
  });

  it("몇 행에만 긴 글이 있는 보조 열보다 빠짐없이 채운 열을 위험요인으로 묶는다(채움 먼저, 비슷할 때만 길이)", () => {
    const sparse = flatExtract(
      ["유해위험요인", "위험상황", "위험성"],
      [
        ["회전체 끼임", null, 9],
        ["고소 추락", null, 12],
        ["지게차 부딪힘", "합성 지게차가 후진하다 보행자와 부딪히는 상황을 길게 적은 설명 문장", 8],
        ["감전", null, 6],
        ["화재", null, 4]
      ]
    );
    const proposal = proposeSheetBinding(sparse.info, sparse.extract);
    const targets = Object.fromEntries(proposal.columns.map((c) => [c.header, c.target]));
    expect(targets).toMatchObject({ 유해위험요인: "field:hazard", 위험상황: "unbound" });
    expect(classifyRows(sparse.extract, proposal, 6).adopted).toEqual([2, 3, 4, 5, 6]);
  });
});

describe("2단 머리 제안", () => {
  it("S1 외부 서식의 세로 병합된 자료 셀을 묶음 머리로 세지 않는다", () => {
    const { info, extract } = flatExtract(["공정", "위험요인", "위험성", "비고1", "비고2", "비고3"], [
      ["포장", "설비 끼임", "중", "기존 대책", "", ""],
      ["포장", "충돌", "상", "", "담당자", "재가동 예정일"],
      ["운반", "전도", "하", "", "", ""]
    ]);
    info.merges.push("A2:A3");
    extract.rows[1].cells["공정"].mergedFrom = "A2";
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([1]);
    expect(classifyRows(extract, binding, 4, info.merges).adopted).toEqual([2, 3, 4]);
  });

  it.each([0, 1])("S1 묶음 머리 아래 열 이름을 닮은 자료행도 모두 읽는다 (위치 %i)", (offset) => {
    const data = [1, 2, 3].map(n => [n, "청소", "끼임", "정지", "중", "허용 불가", "방호문", "갑", "내일", null]);
    data[offset] = [offset + 1, "설비 청소", "방호문이 열려 위험한 상황 발생", "기존 대책 유지",
      "상", "허용 불가", "안전대책 보강", "담당자", "설비 재가동 전", "완료일 확인"];
    const { info, extract } = flatExtract("ABCDEFGHIJ".split(""), [
      ["번호", "작업", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", "현재 위험성", "감소대책", "개선 계획", "개선 계획", "개선 계획"],
      [null, null, null, null, "위험성", "허용 여부", null, "담당", "예정일", "완료일"],
      ...data
    ]);
    for (const col of "ABCDG") extract.rows[1].cells[col].mergedFrom = col + "2";
    if (offset === 0) {
      for (const col of "FIJ") extract.rows[0].cells[col].mergedFrom = col === "F" ? "E2" : "H2";
    }
    // 이 보호는 우리 시트 이름일 때만 쓴다. 바깥 엑셀은 운영과 같은 방법으로 고른다
    info.name = "3 위험성평가표";
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([2, 3]);
    expect(classifyRows(extract, binding, 6, info.merges).adopted).toEqual([4, 5, 6]);
    expect(binding.columns.slice(4, 6).map(c => c.target)).toEqual(["scale:riskLevel", "acceptable"]);
  });

  it("위쪽 참고표보다 허용 조건 열이 있는 본표를 고른다(15차 검수)", () => {
    const { info, extract } = flatExtract(["위험요인", "공정", "감소대책", "빈칸1", "빈칸2"], [
      ["참고용 위험", "운반", "참고용 대책", null, null],
      [null, null, null, null, null],
      ["작업 정보", "작업 정보", "대책 및 확인 사항", "대책 및 확인 사항", "사내 메모"],
      ["공정", "위험요인", "감소대책", "개선 후 허용 조건", "사내 메모"],
      ["배선", "실제 감전 위험", "차단기 점검", "분기마다 점검", "메모"]
    ]);
    const [top, bottom] = [4, 5].map(n => Object.values(extract.rows.find(r => r.rowNumber === n)!.cells));
    top[1].mergedFrom = "A4";
    top[3].mergedFrom = "C4";
    bottom[4].mergedFrom = "E4";
    info.merges.push("A4:B4", "C4:D4", "E4:E5");
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([4, 5]);
    expect(binding.columns.slice(0, 4).map(c => c.target)).toEqual(["field:process", "field:hazard", "field:controlMeasure", "unbound"]);
    expect(classifyRows(extract, binding, 6, info.merges).adopted).toEqual([6]);
  });

  it("병합된 두 줄 참고표가 위에 있어도 아래 본표를 고른다(16차 검수)", () => {
    const top = flatExtract(["예시1", "예시2", "예시3", "예시4"], [
      ["위험요인", "공정", "개선 후", "개선 후"],
      ["위험요인", "공정", "위험성", "허용 조건"],
      ["참고용 위험", "운반", "하", "분기마다 점검"],
      [null, null, null, null],
      ["공정", "위험요인", "감소대책", "담당자"],
      ["배선", "실제 감전 위험", "차단기 점검", "김반장"]
    ]);
    const at = (row: number) => Object.values(top.extract.rows.find(r => r.rowNumber === row)!.cells);
    at(2)[3].mergedFrom = "C2";
    at(3)[0].mergedFrom = "A2";
    at(3)[1].mergedFrom = "B2";
    top.info.merges.push("A2:A3", "B2:B3", "C2:D2");
    const first = proposeSheetBinding(top.info, top.extract);
    expect(first.headerRows).toEqual([6]);
    expect(classifyRows(top.extract, first, 7, top.info.merges).adopted).toEqual([7]);

    const under = flatExtract(["빈칸1", "빈칸2", "개선 후", "메모"], [
      ["위험요인", "공정", "허용 조건", "메모"],
      ["참고용 위험", "운반", "분기마다 점검", null],
      [null, null, null, null],
      ["공정", "위험요인", "감소대책", null],
      ["배선", "실제 감전 위험", "차단기 점검", null]
    ]);
    Object.values(under.extract.rows.find(r => r.rowNumber === 2)!.cells)[3].mergedFrom = "D1";
    under.info.merges.push("D1:D2");
    const second = proposeSheetBinding(under.info, under.extract);
    expect(second.headerRows).toEqual([5]);
    expect(classifyRows(under.extract, second, 6, under.info.merges).adopted).toEqual([6]);
  });

  it("바깥 엑셀의 세 줄 머리글을 두 줄로 자르지 않는다(17차 검수)", () => {
    const { info, extract } = flatExtract("ABCDEFGHIJ".split(""), [
      ["번호", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", "현재 위험성", "현재 위험성", "감소대책", "개선 계획", "개선 계획", "개선 계획"],
      ["번호", "위험한 상황과 결과", "현재 안전조치", "산정", "산정", "허용 여부", "감소대책", "담당", "예정일", "완료일"],
      ["번호", "위험한 상황과 결과", "현재 안전조치", "가능성", "중대성", "허용 여부", "감소대책", "담당", "예정일", "완료일"],
      [1, "손 끼임", "덮개", 3, 4, "허용 불가", "비상정지", "김반장", "2027-01-10", null]
    ]);
    const mark = (row: number, col: string, from: string) => { extract.rows.find(r => r.rowNumber === row)!.cells[col].mergedFrom = from; };
    for (const col of "ABCG") { mark(3, col, col + "2"); mark(4, col, col + "2"); }
    for (const col of "EF") mark(2, col, "D2");
    for (const col of "IJ") mark(2, col, "H2");
    mark(3, "E", "D3");
    for (const col of "FHIJ") mark(4, col, col + "3");
    const binding = proposeSheetBinding(info, extract);
    expect(binding.headerRows).toEqual([2, 3, 4]);
    expect(classifyRows(extract, binding, 5, info.merges).adopted).toEqual([5]);
    expect(binding.columns.slice(3, 5).map(c => c.target)).toEqual(["scale:likelihood", "scale:severity"]);
  });

  describe("우리 시트에 참고표를 끼운 경우(18차 검수)", () => {
    const GUIDE = [["작성 예", "위험한 상황과 결과", "감소대책", "담당", null, null, null, null], ["작성 예", "위험한 상황과 결과", "감소대책", "담당", null, null, null, null], ["예시", "예시 위험", "예시 대책", "예시", null, null, null, null]];
    const HEAD = [["공정", "작업", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", "현재 위험성", "감소대책", "개선 계획"], ["공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성", "허용 여부", "감소대책", "담당"]];
    const DATA = [["용접", "배관 연결", "화상", "보호구", "상", "허용 불가", "가림막", "홍반장"],
      ["제품 포장 공정", "포장 설비 작업", "위험한 상황: 끼임", "현재 조치로 정지", "상", "허용 불가", "안전대책 보강", "담당자"]];
    const blank = Array(8).fill(null);
    const build = (parts: (string | null)[][][]) => {
      const rows = parts.flat();
      const { info, extract } = flatExtract("ABCDEFGH".split("").map(col => "빈칸" + col), rows);
      info.name = "3 위험성평가표";
      extract.rows.forEach((row, i) => Object.values(row.cells).forEach((cell, j) => {
        const above = rows[i - 1]?.[j];
        if (above && above === rows[i][j] && (HEAD.includes(rows[i] as string[]) || GUIDE.includes(rows[i]))) cell.mergedFrom = "ABCDEFGH"[j] + (i + 1);
      }));
      const binding = proposeSheetBinding(info, extract);
      return [binding.headerRows, classifyRows(extract, binding, rows.length + 1, info.merges).adopted];
    };
    it("위에 있으면 아래 본표를 고른다", () => expect(build([GUIDE, [blank], HEAD, DATA])).toEqual([[6, 7], [8, 9]]));
    it("아래에 있으면 위 본표를 고른다", () => expect(build([HEAD, DATA, [blank], GUIDE])[0]).toEqual([2, 3]));
    it("본표의 위험 열 이름이 달라도 아래 본표를 고른다(19차 검수)", () => {
      const renamed = HEAD.map(row => row.map(text => text === "위험한 상황과 결과" ? "위험요인" : text));
      HEAD.push(...renamed);
      try { expect(build([GUIDE, [blank], renamed, DATA])).toEqual([[6, 7], [8, 9]]); }
      finally { HEAD.length = 2; }
    });
    it("이름이 많은 한 줄 표를 위나 아래에 붙여도 본표를 고른다(20차 검수)", () => {
      const single = [["작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일", null], ["예시", "예시 위험", "예시 조치", "상", "예시 대책", "예시", "2026-01-01", null]];
      const full = [["공정", "작업", "위험한 상황과 결과", "현재 안전조치", "현재 위험성", "감소대책", "개선 계획", "개선 계획"], ["공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성", "감소대책", "담당", "예정일"]];
      HEAD.push(...full);
      try {
        expect(build([full, DATA, [blank], single])[0]).toEqual([2, 3]);
        expect(build([single, [blank], full, DATA])[0]).toEqual([5, 6]);
        const same = [["공정", ...single[0].slice(0, 7)], ["예시", ...single[1].slice(0, 7)]];
        expect(build([same, [blank], full, DATA])[0]).toEqual([5, 6]);
        // 우리 표보다 연결되는 칸이 많은 회사 표(21차 검수)
        const small = full.map(row => row.map((text, i) => i < 2 ? null : text));
        HEAD.push(...small as string[][]);
        expect(build([small, DATA, [blank], same])[0]).toEqual([2, 3]);
        expect(build([same, [blank], small, DATA])[0]).toEqual([5, 6]);
      } finally { HEAD.length = 2; }
    });
    it("옛 한 줄 본표 아래에 있으면 본표를 고른다", () => expect(build([[HEAD[1]], DATA, [blank], GUIDE])[0]).toEqual([2]));
  });

  it("바깥 서식의 「발생 가능성 / 등급(참고)」은 운영처럼 가능성으로 읽는다(18차 검수)", () => {
    expect(suggestTarget("발생 가능성 / 등급(참고)")).toBe("scale:likelihood");
    expect(suggestTarget("현재 위험성 / 등급(참고)")).toBe("unbound");
    expect(suggestTarget("등급(참고)")).toBe("unbound");
  });

  const extract = twoTierExtract();

  it("머리행 4~5, 자료 6~12(시트 끝), 열 A~P 전부를 제안한다", () => {
    const proposal = proposeSheetBinding(TWO_TIER_SHEET, extract);
    expect(proposal.headerRows).toEqual([4, 5]);
    expect(proposal.dataStartRow).toBe(6);
    expect(proposal.dataEndRow).toBe(12);
    expect(proposal.columns.map((c) => c.col)).toEqual("ABCDEFGHIJKLMNOP".split(""));
    expect(proposal.idColumn).toBeNull();
  });

  it("세로·가로 병합 머리를 합쳐 경로로 만든다", () => {
    const headers = columnHeaders(extract, [4, 5], "P");
    expect(headers.A).toBe("세부 작업명");
    expect(headers.C).toBe("유해위험요인 파악 / 원인");
    expect(headers.I).toBe("현재 위험성 / 위험성");
    expect(headers.O).toBe("");
  });

  it("같은 평가표 칸 후보가 겹치면 뒤 열은 미바인딩으로 둔다", () => {
    const proposal = proposeSheetBinding(TWO_TIER_SHEET, extract);
    const targets = Object.fromEntries(proposal.columns.map((c) => [c.col, c.target]));
    expect(targets).toMatchObject({
      A: "field:task",
      B: "field:hazardCategory",
      C: "field:cause",
      D: "field:hazard",
      E: "field:legalRequirement",
      F: "field:currentControls",
      G: "scale:likelihood",
      H: "scale:severity",
      I: "scale:riskLevel",
      J: "field:controlMeasure",
      K: "scale:residualRiskLevel",
      L: "field:due",
      M: "field:completedDate",
      N: "field:owner",
      O: "unbound",
      P: "unbound"
    });
  });
});

function binding(): SheetBinding {
  return proposeSheetBinding(TWO_TIER_SHEET, twoTierExtract());
}

describe("자료 끝 — 끝의 바닥글(표 폭 절반 이상 가로 병합 행)은 자료가 아니다", () => {
  // 새 행은 자료 끝 + 1 에 넣는다. 바닥글을 자료로 세면 새 행이 바닥글 아래로 붙는다(설계 §2-5b)
  // 합성 표: 열 A~P(16열, 절반 8열), 내용 있는 마지막 행 11, 12행은 빈 행
  const extract = twoTierExtract();
  const sheetWith = (lastRow: number, extra: string[]) => ({ ...TWO_TIER_SHEET, dims: `A1:P${lastRow}`, merges: [...TWO_TIER_SHEET.merges, ...extra] });

  it("끝 행이 넓은 가로 병합(B13:L13)이면 바닥글로 빼고, 사이 빈 행도 새 행 자리로 둔다", () => {
    expect(proposeSheetBinding(sheetWith(13, ["B13:L13"]), extract).dataEndRow).toBe(11);
  });

  it("바닥글이 두 줄이면 둘 다 뺀다", () => {
    expect(proposeSheetBinding(sheetWith(14, ["B13:L13", "A14:J14"]), extract).dataEndRow).toBe(11);
  });

  it("여러 행을 덮는 바닥글 병합(B13:L14)도 뺀다", () => {
    expect(proposeSheetBinding(sheetWith(14, ["B13:L14"]), extract).dataEndRow).toBe(11);
  });

  it("바닥글 아래 빈 서식 행이 있어도 바닥글을 뺀다", () => {
    expect(proposeSheetBinding(sheetWith(15, ["B13:L13"]), extract).dataEndRow).toBe(11);
  });

  it("시트 접두·$ 가 붙은 병합 주소도 읽는다", () => {
    expect(proposeSheetBinding(sheetWith(13, ["'합성 작업'!$B$13:$L$13"]), extract).dataEndRow).toBe(11);
  });

  it("마지막 자료 행에만 있는 좁은 가로 병합(C11:D11)은 자료다 — 바닥글은 그 아래만", () => {
    expect(proposeSheetBinding(sheetWith(13, ["C11:D11", "B13:L13"]), extract).dataEndRow).toBe(11);
    expect(proposeSheetBinding(sheetWith(12, ["C11:D11"]), extract).dataEndRow).toBe(12);
  });

  it("끝쪽 자료 행을 묶은 좁은 병합(C9:D11)은 바닥글이 아니다", () => {
    expect(proposeSheetBinding(sheetWith(12, ["C9:D11"]), extract).dataEndRow).toBe(12);
  });

  it("자료 행마다 같은 넓은 병합(D:L)이 있는 표는 그 병합을 바닥글로 보지 않는다", () => {
    const rows = ["D6:L6", "D7:L7", "D9:L9", "D11:L11"];
    expect(proposeSheetBinding(sheetWith(12, rows), extract).dataEndRow).toBe(12);
    expect(proposeSheetBinding(sheetWith(13, [...rows, "B13:N13"]), extract).dataEndRow).toBe(11);
  });

  it("넓은 병합 행이 끝에 다섯 행 이상이면 바닥글로 보지 않는다(넓게 병합된 자료·안내문)", () => {
    expect(proposeSheetBinding(sheetWith(12, ["C7:N7", "C9:N9", "C10:N10", "C11:N11", "C12:N12"]), extract).dataEndRow).toBe(12);
    expect(proposeSheetBinding(sheetWith(14, ["B11:N14"]), extract).dataEndRow).toBe(10);
  });

  // 가람정밀(교차시험 261128) 모양 — 평가 행 아래 빈 행, 표 전폭 제목 「■ 판정 기준」, 기준표·행렬, 끝에 전폭 주석
  it("빈 행 뒤 표 전폭 병합 제목 아래 기준표는 자료가 아니다(자료 끝 = 빈 행 위)", () => {
    const blank = [null, null, null, null];
    const { info, extract: flat } = flatExtract(
      ["유해위험요인", "위험성", "허용 여부", "기한"],
      [
        ["합성 위험 문장 일", 9, "불가", "2026-12-31"],
        ["합성 위험 문장 이", 4, "허용", "2026-12-31"],
        ["합성 위험 문장 삼", 6, "허용", "2026-12-31"],
        blank,
        ["■ 판정 기준", null, null, null],
        ["위험성 점수", "등급", "허용 여부", "조치 기준"],
        ["1~3", "낮음", "허용", "현재 조치 유지"],
        [null, null, 5, 10],
        ["가능성: 1 거의 없음", null, null, null]
      ]
    );
    const extract = { ...flat, rows: flat.rows.filter((r) => r.rowNumber !== 5) };
    const sheet = { ...info, merges: ["A6:D6", "A10:D10"] };
    const proposal = proposeSheetBinding(sheet, extract);
    expect(proposal.dataEndRow).toBe(4);
    const rows = classifyRows(extract, proposal, 10);
    expect(rows.adopted).toEqual([2, 3, 4]);
    expect(rows.outside.map((o) => o.row)).toEqual([6, 7, 8, 9, 10]);
  });

  // 검수 회귀(fable 1·6번) — 빈 행 + 표 전폭 병합 「■ 2공정 용접」 같은 공정 구획 제목 아래에 평가 행이 이어지는 서식
  const SECTIONED: (string | number | null)[][] = [
    ["합성 1공정 위험 일", 9, "합성 대책", "2026-12-31"],
    ["합성 1공정 위험 이", 4, "합성 대책", "2026-12-31"],
    [null, null, null, null],
    ["■ 2공정 용접", null, null, null],
    ["합성 2공정 위험 일", 12, "합성 대책", "2026-12-31"],
    ["합성 2공정 위험 이", 16, "합성 대책", "2026-12-31"],
    [null, null, null, null],
    ["■ 3공정 도장", null, null, null],
    ["합성 3공정 위험 일", 20, "합성 대책", "2026-12-31"]
  ];
  const SECTION_HEADERS = ["유해위험요인", "위험성", "감소대책", "기한"];
  /** 빈 행은 추출에서 빼고(엔진과 같게), mergedFrom=true 면 병합 칸에 엔진처럼 같은 글자를 mergedFrom 으로 복제한다 */
  function sectionedSheet(rows: (string | number | null)[][], merges: string[], mergedFrom: boolean, startCol = 1) {
    const headers = [...Array.from({ length: startCol - 1 }, (_, i) => String.fromCharCode(65 + i)), ...SECTION_HEADERS];
    const cols = headers.map((_, i) => String.fromCharCode(65 + i));
    const titleRows = new Map(merges.map((m) => [Number(m.match(/\d+/u)?.[0]), m]));
    const extract: ExtractXlsxRowsResult = {
      ok: true,
      sheet: "합성",
      headers,
      warnings: [],
      rows: rows
        .map((r, i) => {
          const rowNumber = i + 2;
          const values = [...Array.from({ length: startCol - 1 }, () => null), ...r];
          const title = mergedFrom && titleRows.has(rowNumber) ? values[startCol - 1] : null;
          return {
            rowNumber,
            cells: Object.fromEntries(
              cols.map((c, j) => {
                const merged = title !== null && j > startCol - 1;
                return [headers[j], merged ? { cell: `${c}${rowNumber}`, raw: title, mergedFrom: `${cols[startCol - 1]}${rowNumber}` } : { cell: `${c}${rowNumber}`, raw: values[j] }];
              })
            )
          };
        })
        .filter((r) => Object.values(r.cells).some((c) => c.raw !== null))
    };
    const info = { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges };
    return { info, extract };
  }

  it("공정 구획 제목 아래가 평가 행이면 끊지 않고, 구획 제목 행은 평가 행으로 채택하지 않는다", () => {
    for (const mergedFrom of [false, true]) {
      const { info, extract } = sectionedSheet(SECTIONED, ["A5:D5", "A9:D9"], mergedFrom);
      const proposal = proposeSheetBinding(info, extract);
      expect(proposal.dataEndRow).toBe(10);
      const rows = classifyRows(extract, proposal, 10, info.merges);
      expect(rows.adopted).toEqual([2, 3, 6, 7, 10]);
      expect(rows.excluded.map((e) => e.row)).toEqual([4, 5, 8, 9]);
      const trial = runTrialSheets([{ info, extract }], "2026-11-28");
      expect(trial.adopted?.result.rowCount).toBe(5);
    }
  });

  it("구획 제목은 지나가고 끝에 붙은 판정 기준표에서만 끊는다", () => {
    const rows = [...SECTIONED, [null, null, null, null], ["■ 판정 기준", null, null, null], ["위험성 점수", "등급", "허용 여부", "조치 기준"], ["1~3", "낮음", "허용", "현재 조치 유지"]];
    const { info, extract } = sectionedSheet(rows, ["A5:D5", "A9:D9", "A12:D12"], true);
    const proposal = proposeSheetBinding(info, extract);
    expect(proposal.dataEndRow).toBe(10);
    const classified = classifyRows(extract, proposal, 14, info.merges);
    expect(classified.adopted).toEqual([2, 3, 6, 7, 10]);
    expect(classified.outside.map((o) => o.row)).toEqual([12, 13, 14]);
  });

  it("표가 B열에서 시작해도 머리글 폭 전체를 덮는 제목 아래 기준표는 자료가 아니다", () => {
    const rows = [
      ["합성 위험 문장 일", 9, "합성 대책", "2026-12-31"],
      ["합성 위험 문장 이", 4, "합성 대책", "2026-12-31"],
      [null, null, null, null],
      ["■ 판정 기준", null, null, null],
      ["위험성 점수", "등급", "허용 여부", "조치 기준"],
      ["1~3", "낮음", "허용", "현재 조치 유지"]
    ];
    const { info, extract } = sectionedSheet(rows, ["B5:E5"], true, 2);
    const proposal = proposeSheetBinding(info, extract);
    expect(proposal.dataEndRow).toBe(3);
    const classified = classifyRows(extract, proposal, 7, info.merges);
    expect(classified.adopted).toEqual([2, 3]);
    expect(classified.outside.map((o) => o.row)).toEqual([5, 6, 7]);
  });

  // 검수(opus 4번·astra 3번) — 내려받은 파일을 다시 올리면 오른쪽에 되쓰기 ID 열이 붙는다. 표 폭은 ID 열을 빼고 잰다
  it("되쓰기 ID 열이 붙은 재업로드에서도 판정 기준표는 자료가 아니다(채택 행이 처음 올린 파일과 같다)", () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const rows: (string | number | null)[][] = [
      ["합성 위험 문장 일", 9, "불가", "2026-12-31", id(1)],
      ["합성 위험 문장 이", 4, "허용", "2026-12-31", id(2)],
      ["합성 위험 문장 삼", 6, "허용", "2026-12-31", id(3)],
      [null, null, null, null, null],
      ["■ 판정 기준", null, null, null, null],
      ["위험성 점수", "등급", "허용 여부", "조치 기준", null],
      ["1~3", "낮음", "허용", "현재 조치 유지", null],
      [null, null, 5, 10, null],
      ["가능성: 1 거의 없음", null, null, null, null]
    ];
    const { info, extract: flat } = flatExtract(["유해위험요인", "위험성", "허용 여부", "기한", HAZARD_ID_MARKER], rows);
    const extract = { ...flat, rows: flat.rows.filter((r) => r.rowNumber !== 5) };
    const sheet = { ...info, merges: ["A6:D6", "A10:D10"] };
    const proposal = proposeSheetBinding(sheet, extract);
    expect(proposal.idColumn).toBe("E");
    expect(proposal.dataEndRow).toBe(4);
    const classified = classifyRows(extract, proposal, 10, sheet.merges);
    expect(classified.adopted).toEqual([2, 3, 4]);
    expect(classified.outside.map((o) => o.row)).toEqual([6, 7, 8, 9, 10]);
  });

  it("넓은 병합이 없으면 지금처럼 시트 끝을 자료 끝으로 둔다", () => {
    expect(proposeSheetBinding(sheetWith(13, []), extract).dataEndRow).toBe(13);
    expect(proposeSheetBinding(sheetWith(14, ["P13:P14"]), extract).dataEndRow).toBe(14);
  });
});

// 검수(astra 2번·opus 11번) — 시트 위쪽 판정 기준표 머리와 본 표 머리가 머리글 점수로 동점일 때
describe("머리행 고르기 — 위쪽 판정 기준표 머리와 동점이면 본 표 머리", () => {
  /** 1행 = 추출 머리(headers), rows = 2행부터 시트 행(null 행은 엔진처럼 뺀다) */
  function sheetFrom(row1: string[], rows: (string | number | null)[][]) {
    const cols = row1.map((_, i) => String.fromCharCode(65 + i));
    const extract: ExtractXlsxRowsResult = {
      ok: true,
      sheet: "합성",
      headers: row1,
      warnings: [],
      rows: rows
        .map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(cols.map((c, j) => [`${c}열`, { cell: `${c}${i + 2}`, raw: r[j] ?? null }])) }))
        .filter((r) => Object.values(r.cells).some((c) => c.raw !== null))
    };
    return { info: { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges: [] as string[] }, extract };
  }

  it("1행 「위험도 | 허용 여부」·4행 「위험요인 | 기한」이면 4행을 머리로 골라 5행을 채택한다", () => {
    const { info, extract } = sheetFrom(["위험도", "허용 여부"], [["낮음", "허용"], [null, null], ["위험요인", "기한"], ["지게차 충돌", "2026-12-31"]]);
    const proposal = proposeSheetBinding(info, extract);
    expect(proposal.headerRows).toEqual([4]);
    expect(classifyRows(extract, proposal, 5).adopted).toEqual([5]);
  });

  it("1행 기준표 머리(가능성·중대성·위험성·허용 여부)와 5행 본 표 머리가 동점이면 5행", () => {
    const { info, extract } = sheetFrom(
      ["가능성", "중대성", "위험성", "허용 여부"],
      [[1, 1, 1, "허용"], [null, null, null, null], [null, null, null, null], ["유해위험요인", "위험성", "감소대책", "담당자"], ["합성 위험 문장", 6, "합성 대책", "합성 담당"]]
    );
    const proposal = proposeSheetBinding(info, extract);
    expect(proposal.headerRows).toEqual([5]);
    expect(classifyRows(extract, proposal, 6).adopted).toEqual([6]);
  });
});

describe("검증", () => {
  it("위험요인 열이 없거나 같은 칸이 두 번이면 거부", () => {
    const b = binding();
    expect(validateSheetBinding(b)).toEqual([]);
    const noHazard = { ...b, columns: b.columns.map((c) => (c.target === "field:hazard" ? { ...c, target: "unbound" as const } : c)) };
    expect(validateSheetBinding(noHazard).join()).toMatch(/위험요인/);
    const dup = { ...b, columns: b.columns.map((c) => (c.col === "O" ? { ...c, target: "field:owner" as const } : c)) };
    expect(validateSheetBinding(dup).join()).toMatch(/owner/);
    expect(validateSheetBinding({ ...b, headerRows: [4, 6] }).join()).toMatch(/이어진/);
    expect(validateSheetBinding({ ...b, dataStartRow: 5 }).join()).toMatch(/자료 시작/);
  });
});

describe("행 분류 — 조용한 누락 0", () => {
  it("시트 1~12행이 전부 한 분류에 들어간다", () => {
    const rows = classifyRows(twoTierExtract(), binding(), 12);
    expect(rows.aboveHeader).toEqual([1, 2, 3]);
    expect(rows.header).toEqual([4, 5]);
    expect(rows.adopted).toEqual([6, 7, 9, 11]);
    expect(rows.excluded).toEqual([
      { row: 8, reason: "빈 행" },
      { row: 12, reason: "빈 행" }
    ]);
    expect(rows.unresolved).toEqual([{ row: 10, reason: "위험요인 문장 없음" }]);
    expect(rows.outside).toEqual([]);
    const all = [
      ...rows.aboveHeader,
      ...rows.header,
      ...rows.adopted,
      ...rows.excluded.map((r) => r.row),
      ...rows.unresolved.map((r) => r.row),
      ...rows.outside.map((r) => r.row)
    ].sort((a, b) => a - b);
    expect(all).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("자료 끝을 줄이면 그 아래 내용 있는 행은 「영역 밖」으로 남는다", () => {
    const rows = classifyRows(twoTierExtract(), { ...binding(), dataEndRow: 9 }, 12);
    expect(rows.outside).toEqual([
      { row: 10, reason: "자료 영역 밖" },
      { row: 11, reason: "자료 영역 밖" }
    ]);
    expect(rows.excluded.map((r) => r.row)).toEqual([8, 12]);
  });
});

describe("행 초안 — 바인딩 칸 + 미바인딩 열 원값 전부 보존", () => {
  it("앵커·칸·척도 원값·모든 열 원값을 남긴다", () => {
    const drafts = buildRowDrafts(twoTierExtract(), binding(), { fileSha256: FILE_SHA, adoptedRows: [6, 7, 9, 11] });
    expect(drafts).toHaveLength(4);
    const first = drafts[0];
    expect(first.anchor).toEqual({ fileSha256: FILE_SHA, sheet: "합성 작업", row: 6, cell: "D6" });
    expect(first.fields).toMatchObject({ task: "합성작업", hazardCategory: "기계적 요인", cause: "끼임", hazard: "합성 위험요인 일", controlMeasure: "합성 대책 일" });
    expect(first.scale).toEqual({ likelihood: 3, severity: null, riskLevel: null, residualLikelihood: null, residualSeverity: null, residualRiskLevel: null });
    expect(Object.keys(first.cells)).toEqual("ABCDEFGHIJKLMNOP".split(""));
    expect(first.cells.O).toEqual({ raw: null });
    const second = drafts[1];
    expect(second.cells.A).toEqual({ raw: "합성작업", mergedFrom: "A6" });
    expect(second.cells.I).toEqual({ raw: 6, formula: "G7*H7" });
    expect(drafts.map((d) => d.hazardIdInFile)).toEqual([null, null, null, null]);
  });

  it("'clear' 열의 값은 어디에도 옮기지 않는다", () => {
    const b = binding();
    const cleared = { ...b, columns: b.columns.map((c) => (c.col === "N" ? { ...c, target: "clear" as const } : c)) };
    const drafts = buildRowDrafts(twoTierExtract(), cleared, { fileSha256: FILE_SHA, adoptedRows: [9] });
    expect(drafts[0].cells.N).toBeUndefined();
    expect(drafts[0].fields.owner ?? "").toBe("");
    expect(JSON.stringify(drafts)).not.toContain("합성 담당");
  });

  it("ID 열이 있으면 행마다 읽는다(uuid 가 아니면 null)", () => {
    const extract = twoTierExtract();
    for (const row of extract.rows) {
      const value = row.rowNumber === 5 ? HAZARD_ID_MARKER : row.rowNumber === 6 ? "11111111-2222-4333-8444-555555555555" : row.rowNumber === 7 ? "아무 글자" : null;
      row.cells.Q = { cell: `Q${row.rowNumber}`, raw: value };
    }
    extract.headers.push("Q");
    const proposal = proposeSheetBinding({ ...TWO_TIER_SHEET, dims: "A1:Q12" }, extract);
    expect(proposal.idColumn).toBe("Q");
    expect(proposal.columns.find((c) => c.col === "Q")?.target).toBe("hazard_id");
    const drafts = buildRowDrafts(extract, proposal, { fileSha256: FILE_SHA, adoptedRows: [6, 7] });
    expect(drafts.map((d) => d.hazardIdInFile)).toEqual(["11111111-2222-4333-8444-555555555555", null]);
    expect(drafts[0].cells.Q).toBeUndefined(); // ID 열은 원값으로 다시 싣지 않는다
  });
});

describe("시트 분류 기본값", () => {
  it("머리글이 맞는 시트만 채택 후보, 나머지는 미확인", () => {
    const proposal = proposeSheetBinding(TWO_TIER_SHEET, twoTierExtract());
    expect(proposal.score).toBeGreaterThan(8);
    expect(SCALE_SHEET.name).toBe("Sheet1");
  });
});

describe("허용 여부 열(교차시험 261128 C3)", () => {
  it("「허용 여부」·「허용 가능 여부」 머리를 허용 여부 칸으로 묶는다", () => {
    expect(suggestTarget("허용 여부")).toBe("acceptable");
    expect(suggestTarget("허용\n여부")).toBe("acceptable");
    expect(suggestTarget("허용 가능 여부")).toBe("acceptable");
  });

  it("값을 읽는다 — 부정 먼저(「허용 불가」·「불가능」), 빈 칸·모르는 낱말은 unknown", () => {
    expect(["허용", "허용 가능", "가능", "O", "○"].map(parseAcceptable)).toEqual(Array(5).fill("acceptable"));
    expect(["불가", "허용 불가", "허용불가", "불가능", "X", "×"].map(parseAcceptable)).toEqual(Array(6).fill("unacceptable"));
    expect(parseAcceptable("조건부 허용")).toBe("conditional");
    expect([null, "", "검토 중", 3].map(parseAcceptable)).toEqual(Array(4).fill("unknown"));
  });

  it("행 초안에 묶인 열 값이 실리고, 묶인 열이 없으면 unknown", () => {
    const { info, extract } = flatExtract(["유해위험요인", "허용 여부"], [["합성 위험 문장 일", "불가"], ["합성 위험 문장 이", "허용"], ["합성 위험 문장 삼", null]]);
    const bound = proposeSheetBinding(info, extract);
    expect(buildRowDrafts(extract, bound, { fileSha256: FILE_SHA, adoptedRows: [2, 3, 4] }).map((d) => d.acceptable)).toEqual(["unacceptable", "acceptable", "unknown"]);
    const unbound = { ...bound, columns: bound.columns.map((c) => (c.target === "acceptable" ? { ...c, target: "unbound" as const } : c)) };
    expect(buildRowDrafts(extract, unbound, { fileSha256: FILE_SHA, adoptedRows: [2, 3] }).map((d) => d.acceptable)).toEqual(["unknown", "unknown"]);
  });

  it("불가 판정을 조건부보다 먼저 본다 — 조건부는 칸 전체가 조건부(허용)(가능)일 때만(검수 fable 8)", () => {
    expect(parseAcceptable("허용 불가(조건부 작업중지)")).toBe("unacceptable");
    expect(parseAcceptable("조건부 허용 불가")).toBe("unacceptable");
    expect(parseAcceptable("조건부")).toBe("conditional");
    expect(parseAcceptable("조건부 허용")).toBe("conditional");
    expect(parseAcceptable("조건부 허용 가능")).toBe("conditional");
    expect(parseAcceptable("조건부 검토 중")).toBe("unknown");
  });

  it("체크 칸 표기(☐허용 ☑불가)는 체크된 낱말로 읽는다 — 아무것도·둘 다 체크면 unknown(검수 astra 7)", () => {
    expect(parseAcceptable("☐허용 ☑불가")).toBe("unacceptable");
    expect(parseAcceptable("☑허용 ☐불가")).toBe("acceptable");
    expect(parseAcceptable("☑ 허용  □ 불가")).toBe("acceptable");
    expect(parseAcceptable("☐허용 ☐불가")).toBe("unknown");
    expect(parseAcceptable("☑허용 ☑불가")).toBe("unknown");
    // 칸 수와 낱말 수가 안 맞아 가르지 못한 표기·한 칸뿐인 표기는 글자 속 「불가」로 짐작하지 않는다
    expect(parseAcceptable("☑허용 가능 ☐허용 불가")).toBe("unknown");
    expect(parseAcceptable("☐허용 ☑조건부 허용 ☐불가")).toBe("unknown");
    expect(parseAcceptable("☐불가")).toBe("unknown");
  });

  it("「불가」가 든 판정 글자는 불가, 판정이 아닌 「판단 불가」·「불가피」·「불가 아님」은 unknown", () => {
    expect(["불가(Ⅳ)", "X (불가)", "허용 불가 (즉시 개선)"].map(parseAcceptable)).toEqual(Array(3).fill("unacceptable"));
    expect(["판단 불가", "불가피한 작업", "불가 아님"].map(parseAcceptable)).toEqual(Array(3).fill("unknown"));
  });

  it("위 칸이 개선 후·잔여 문맥이면 허용 여부 열을 현재 허용 여부로 묶지 않는다(검수 fable 9)", () => {
    expect(suggestTarget("개선 후 / 허용 여부")).toBe("unbound");
    expect(suggestTarget("개선 후 위험성 / 허용 여부")).toBe("unbound");
    expect(suggestTarget("잔여 위험 / 허용 여부")).toBe("unbound");
    expect(suggestTarget("현재 위험성 / 허용 여부")).toBe("acceptable");
  });

  it("옆에 빈 열로 떨어진 판정 기준표의 「허용 여부」 열은 묶지 않는다 — 본 표 연속 열만(검수 opus 3)", () => {
    const side = flatExtract(
      ["유해위험요인", "위험도", "감소대책", "", "점수", "등급", "허용 여부"],
      [
        ["합성 위험 문장 일", 12, "현 상태 유지", null, "1~3", "낮음", "허용"],
        ["합성 위험 문장 이", 4, "합성 대책", null, "4~6", "보통", "불가"]
      ]
    );
    const binding = proposeSheetBinding(side.info, side.extract);
    expect(binding.columns.find((c) => c.col === "G")?.target).toBe("unbound");
    expect(binding.columns.some((c) => c.target === "acceptable")).toBe(false);
    expect(buildRowDrafts(side.extract, binding, { fileSha256: FILE_SHA, adoptedRows: [2, 3] }).map((d) => d.acceptable)).toEqual(["unknown", "unknown"]);
    // 본 표 안에 붙은 허용 여부 열은 그대로 묶는다
    const inside = flatExtract(["유해위험요인", "위험도", "허용 여부"], [["합성 위험 문장 일", 12, "불가"]]);
    expect(proposeSheetBinding(inside.info, inside.extract).columns.find((c) => c.col === "C")?.target).toBe("acceptable");
  });

  it("허용 여부 열은 하나만 — 두 번이면 검증이 거부한다", () => {
    const { info, extract } = flatExtract(["유해위험요인", "허용 여부"], [["합성 위험 문장 일", "불가"]]);
    const b = proposeSheetBinding(info, extract);
    const twice = { ...b, columns: [...b.columns, { col: "C", header: "허용", target: "acceptable" as const }] };
    expect(validateSheetBinding(b)).toEqual([]);
    expect(validateSheetBinding(twice)).toContain("같은 평가표 칸(acceptable)이 두 열(B·C)에 있다");
  });
});

describe("허용 조건 열(14차 검수)", () => {
  it.each(["허용 조건", "조건부 허용 조건", "개선 후 / 허용 조건", "개선 후 조건부 허용 조건", "판정 기준 / 허용 조건"])("「%s」은 저절로 묶지 않는다", header => {
    expect(suggestTarget(header)).toBe("unbound");
  });
});

describe("열 구성이 다른 우리 표를 이어 붙인 엑셀", () => {
  const top = ["번호", "작업", null, "위험한 상황과 결과", "현재 위험성", null, "감소대책", "개선 계획", null, null, null];
  const leaf = [null, "공정", "작업", null, "위험성", "허용 여부", null, "담당", "예정일", "완료일", "개선 후 위험성"];
  const row = [1, "포장", "운반", "발을 다친다", "중", "허용 불가", "손잡이", "김반장", "1월", null, null];
  const check = (rows: (string | number | null)[][]) => {
    const { extract } = flatExtract([..."ABCDEFGHIJK"].map(c => "칸" + c), [top, leaf, ...rows].map(r => Array.from({ length: 11 }, (_, i) => r[i] ?? null)));
    return shiftedTableRow(extract);
  };
  it("작업 열이 없는 표가 머리글째 이어지면 그 줄을 알린다", () => {
    expect(check([row, ["번호", "공정", "위험한 상황과 결과", "현재 위험성", null, "감소대책", "개선 계획"], [null, null, null, "위험성", "허용 여부", null, "담당", "예정일", "완료일", "개선 후 위험성"],
      [1, "포장", "넘어진다", "중", "허용 불가", "정리", "김반장"]])).toBe(5);
  });
  it("아랫줄 머리글만 다르거나, 배포 전 한 줄 머리글 표가 섞여도 알린다", () => {
    expect(check([row, top, [null, "공정", "작업", null, "위험성", "허용 여부", null, "담당", "예정일", "완료일"], row])).toBe(5);
    const old = ["번호", "장소", "공정", "작업", "위험한 상황과 결과", "현재 안전조치", "위험성", "척도 등급(참고)", "허용 여부", "감소대책"];
    expect(check([row, old, [1, "창고", "포장"]])).toBe(5);
  });
  it("3×3 표 하나의 머리글 두 줄을 표 두 개로 세지 않는다", () => {
    const grid = ["번호", "작업", null, "위험한 상황과 결과", "현재 위험성", null, null, null, "감소대책", "개선 계획", null];
    const under = ["번호", "공정", "작업", "위험한 상황과 결과", "가능성", "중대성", "위험성", "등급(참고)", "감소대책", "담당", "예정일"];
    const { extract } = flatExtract([..."ABCDEFGHIJK"].map(c => "칸" + c), [grid, under, [1, "포장", "운반", "발을 다친다", 2, 3, 6, "높음", "손잡이", "김반장", null]]);
    expect(shiftedTableRow(extract)).toBeNull();
  });
  it("바깥 서식의 한 줄 머리글 되풀이와, 옆에 붙은 결재란과, 열 이름을 그대로 적은 자료는 막지 않는다", () => {
    const outside = (rows: (string | number | null)[][]) => shiftedTableRow(flatExtract([..."ABCDEFGHIJKLM"].map(c => "칸" + c), rows.map(r => Array.from({ length: 13 }, (_, i) => r[i] ?? null))).extract);
    const one = ["공정", "위험한 상황과 결과", "현재 위험성", "개선 계획", "담당"];
    expect(outside([one, ["포장", "끼임", "중", "덮개", "김반장"], one, ["운반", "넘어짐", "하", "정리", "이반장"]])).toBeNull();
    expect(outside([["작성 예", "위험한 상황과 결과", "등급(참고)", "감소대책"], ["예시", "끼임", "중", "덮개"], top, leaf, row])).toBeNull();
    expect(outside([top, leaf, row, [...top, null, "결재"], leaf, row])).toBeNull();
    expect(outside([top, leaf, row, [2, "현재 위험성", "개선 계획", "넘어진다", "중"], row])).toBeNull();
  });
  it("결재란에 담당이 있어도 막지 않고, 번호 열을 지운 다른 표는 막는다", () => {
    const wide = (rows: (string | number | null)[][]) => shiftedTableRow(flatExtract([..."ABCDEFGHIJKLMNOP"].map(c => "칸" + c), rows.map(r => Array.from({ length: 16 }, (_, i) => r[i] ?? null))).extract);
    const boxed = [...top, "결재", "담당", "검토", "승인"], old = ["번호", "공정", "작업", "위험한 상황과 결과", "위험성", "척도 등급(참고)", "허용 여부", "감소대책", "법령 사항"];
    expect(wide([boxed, leaf, row, top, leaf, row])).toBeNull();
    expect(wide([top, leaf, row, boxed, leaf, row])).toBeNull();
    expect(wide([old, row, [...old, "결재", "담당", "검토"], row])).toBeNull();
    expect(wide([top, leaf, row, top.slice(1), leaf.slice(1), row.slice(1)])).toBe(5);
    expect(wide([old, row, old.slice(1), row.slice(1)])).toBe(4);
    expect(wide([[...top, null, "점수", "등급", "허용 여부"], leaf, row, top, leaf, row])).toBeNull();
    expect(wide([["작성 예", "위험한 상황과 결과", "등급(참고)", "허용 여부", "감소대책"], ["예시", "끼임", "중"], top, leaf, row])).toBeNull();
    // 같은 표 둘 가운데 아래 표를 본표로 고르면 위 표가 빠진다
    const twice = flatExtract([..."ABCDEFGHIJK"].map(c => "칸" + c), [top, leaf, row, top, leaf, row].map(r => Array.from({ length: 11 }, (_, i) => r[i] ?? null))).extract;
    expect(shiftedTableRow(twice, [2, 3])).toBeNull();
    expect(shiftedTableRow(twice, [5, 6])).toBe(5);
  });
  it("병합을 풀고 값만 붙인 같은 표는 막지 않는다", () => {
    const merged = ["번호", "공정", "작업", "위험한 상황과 결과", "위험성", "허용 여부", "감소대책", "담당", "예정일", "완료일", "개선 후 위험성"];
    expect(check([row, top, merged, row])).toBeNull();
  });
  it("같은 구성의 머리글, 참고표, 열 이름을 닮은 자료는 막지 않는다", () => {
    expect(check([row, ["작성 예", "위험한 상황과 결과", "감소대책", "담당", "예정일", "완료일"], ["예시", "끼임", "덮개", "김반장"]])).toBeNull();
    expect(check([row, top, leaf, row])).toBeNull();
    expect(check([row, [2, "공정", "작업", "위험요인", "중", "허용 불가", "감소대책", "담당", null, null, null]])).toBeNull();
    expect(check([row, [2, "작업", "공정", "담당", "중", "허용 불가", "손잡이"]])).toBeNull();
  });
});

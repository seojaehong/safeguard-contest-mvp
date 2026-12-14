import { mergeCheckColumns } from "@/lib/risk-v0/multi-value";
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

it.each([
  ["확인 일정","unbound"], ["현장 확인일","unbound"], ["점검 확인일자","unbound"], ["사전조사 확인일","unbound"],
  ["사전조사 / 확인일","unbound"], ["이행 확인 / 확인 일자","field:verificationDate"],
  ["잠정조치 완료일","unbound"], ["잠정조치 담당자","unbound"], ["임시조치 기한","unbound"],
  ["위험성 수준\n(상,중,하)","scale:riskLevel"], ["위험성 수준(미정)","unbound"],
  ["개선 예정일","field:due"], ["개선 완료일","field:completedDate"],
  ["개선완료 후 위험성 수준","scale:residualRiskLevel"], ["개선완료 후 / 위험성 수준","scale:residualRiskLevel"],
  ["유해·위험 요인 파악 (체크리스트 항목)","field:hazard"], ["유해·위험 요인별 이행해야 할 조치","field:hazard"],
  ["조치 여부 / ○","check"], ["조치 여부 / ×","check"], ["조치 여부 / x","check"], ["조치 여부 / o","check"]
])("안내서 36·37·55쪽 %s 열의 문맥", (header, target) => expect(suggestTarget(header)).toBe(target));

it("안내서 37쪽 실제 위험성 열을 우선하고 X 표시를 읽는다", () => {
  const x = flatExtract(["위험요인", "조치 여부", "위험성"], [["추락","미조치","상"]]);
  expect(proposeSheetBinding(x.info, x.extract).columns.map(c => c.target)).toEqual(["field:hazard","unbound","scale:riskLevel"]);
  expect(mergeCheckColumns([{ label: "O", raw: "" }, { label: "X", raw: "X" }])).toBe("X");
});

// 사용성 TOP5(docs/risk-v0/UX설계명세_사용성정확성_261125.md 8절 1~5번) — 화면이 쓰는 순수 함수.
import { describe, expect, it } from "vitest";

import { evaluateQuality, type QualityFinding } from "@/lib/risk-v0/quality";
import {
  defaultCycleLabel,
  NO_ROWS_REASON,
  placeOf,
  proposeSheetDecisions,
  readingChecks,
  resultHeadline,
  TARGET_LABEL
} from "@/lib/risk-v0/result-view";
import { runSampleCheck, SAMPLE_HEADERS, SAMPLE_SHEET } from "@/lib/risk-v0/sample-trial";
import { V0_SHEET_NAMES } from "@/lib/risk-v0/workbook-spec";
import { columnReading } from "@/lib/risk-v0/sheet-binding";

const TODAY = "2026-11-25";

describe("TOP5-1 업로드하면 회차가 기본 이름으로 생긴다", () => {
  it("「YYYY 정기」(KST 연도), 이미 있으면 뒤에 번호", () => {
    expect(defaultCycleLabel("2026-11-25", [])).toBe("2026 정기");
    expect(defaultCycleLabel("2026-11-25", ["2026 정기"])).toBe("2026 정기 (2)");
    expect(defaultCycleLabel("2027-01-02", ["2026 정기", "2027 정기", "2027 정기 (2)"])).toBe("2027 정기 (3)");
  });
});

describe("TOP5-2 결과 머리 줄", () => {
  it("첫 점검이면 「빠진 곳 N · 근거 조문 N」", () => {
    expect(resultHeadline({ missing: 30, basisCount: 5, baseline: null })).toBe("빠진 곳 30 · 근거 조문 5");
  });
  it("재점검이면 첫 점검 수에서 「빠진 곳 N → M」", () => {
    expect(resultHeadline({ missing: 12, basisCount: 4, baseline: 30 })).toBe("빠진 곳 30 → 12 · 근거 조문 4");
  });
  it("내부 코드·「AI」 주어 없음", () => {
    expect(resultHeadline({ missing: 1, basisCount: 1, baseline: 2 })).not.toMatch(/AI|RQ-|적법/u);
  });
});

describe("TOP5-3 평가 행이 없는 시트는 자동 「제외」 제안", () => {
  it("S2 표준 8장에만 감소대책이 빈 평가표를 사전조사보다 먼저 고른다", () => {
    const proposals = [
      { sheet: V0_SHEET_NAMES[2], score: 8, adopted: 1 },
      { sheet: V0_SHEET_NAMES[3], score: 7, adopted: 1 }
    ];
    const chosen = (names: readonly string[]) => proposeSheetDecisions(names, proposals)
      .filter(d => d.status === "adopted").map(d => d.name);
    expect(chosen(V0_SHEET_NAMES)).toEqual(["3 위험성평가표"]);
    expect(chosen(V0_SHEET_NAMES.slice(2, 4))).toEqual(["2 사전조사"]);
    expect(chosen(["다른 표지", ...V0_SHEET_NAMES.slice(1)])).toEqual(["2 사전조사"]);
  });

  it("가장 맞는 시트는 채택, 평가 행 0인 시트는 사유와 함께 제외, 행이 있는 다른 시트만 미확인", () => {
    const decisions = proposeSheetDecisions(["평가표", "척도표", "결재", "다른 공정", "13번째"], [
      { sheet: "평가표", score: 9, adopted: 12 },
      { sheet: "척도표", score: 2, adopted: 0 },
      { sheet: "결재", score: 0, adopted: 0 },
      { sheet: "다른 공정", score: 6, adopted: 4 }
    ]);
    expect(decisions).toEqual([
      { name: "평가표", status: "adopted" },
      { name: "척도표", status: "excluded", reason: NO_ROWS_REASON },
      { name: "결재", status: "excluded", reason: NO_ROWS_REASON },
      { name: "다른 공정", status: "unknown" },
      // 읽지 않은 시트(최대 시트 수 밖)는 모른다 — 미확인으로 둔다
      { name: "13번째", status: "unknown" }
    ]);
    // 저장할 때 제외 사유가 비면 서버가 거부한다 — 자동 제외에는 사유가 있다
    expect(decisions.filter((d) => d.status === "excluded").every((d) => String(d.reason ?? "").trim().length > 0)).toBe(true);
  });
  it("점수가 낮아 채택하지 못한 시트도 평가 행이 있으면 미확인(사람이 고른다)", () => {
    expect(proposeSheetDecisions(["A"], [{ sheet: "A", score: 2, adopted: 3 }])).toEqual([{ name: "A", status: "unknown" }]);
  });
});

describe("TOP5-4 점검 항목마다 시트·칸 위치", () => {
  const sample = runSampleCheck(TODAY);
  const bindings = [{ sheet: SAMPLE_SHEET.name, columns: sample.binding.columns }];
  const place = (f: QualityFinding) => placeOf(f, bindings, SAMPLE_SHEET.name);

  it("연도 없는 기한(RQ-R10)은 「담당·기한」 한 칸(L열)으로 간다", () => {
    const r10 = sample.findings.find((f) => f.ruleId === "RQ-R10" && f.target.kind === "row" && f.target.anchorRow === 2);
    expect(r10).toBeDefined();
    expect(r10!.field).toBe("due");
    expect(place(r10!)).toEqual({ sheet: "위험성평가표", row: 2, col: "L", label: "위험성평가표!L2" });
  });

  it("행에 걸린 점검 항목은 모두 위치가 있다(칸을 못 찾으면 행까지만)", () => {
    for (const f of sample.findings.filter((x) => x.target.kind === "row")) {
      const p = place(f);
      expect(p, f.ruleId).not.toBeNull();
      expect(p!.label).toMatch(/^위험성평가표!([A-Z]+\d+|\d+행)$/u);
    }
  });

  it("묶인 열이 없는 칸은 지어내지 않는다 — 행만", () => {
    const findings = evaluateQuality({
      cycle: { conductedFrom: "2026-11-01", personInCharge: "안전관리자" },
      scales: [],
      rows: [{ id: "r1", hazardId: null, anchorRow: 7, scaleId: null, acceptable: "unknown", fields: { hazard: "끼임", controlMeasure: "덮개" }, scale: {} }],
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    const r03 = findings.find((f) => f.ruleId === "RQ-R03")!;
    expect(r03.field).toBe("owner");
    expect(placeOf(r03, [{ sheet: "평가표", columns: [{ col: "C", target: "field:hazard" }] }], "평가표")).toEqual({ sheet: "평가표", row: 7, col: null, label: "평가표!7행" });
    // 사람이 더한 행(원본 행 없음)·회차 전체 항목은 위치 없음
    const added = { ...r03, target: { kind: "row" as const, assessmentId: "r2", anchorRow: null, hazardId: null } };
    expect(placeOf(added, [], "평가표")).toBeNull();
    expect(placeOf(findings.find((f) => f.target.kind === "cycle")!, [], "평가표")).toBeNull();
  });

  it("척도 범위 밖(RQ-R05) 문구는 영문 축 이름 대신 쉬운 이름", () => {
    const findings = evaluateQuality({
      cycle: { conductedFrom: "2026-11-01", personInCharge: "안전관리자" },
      scales: [{ id: "s", formula: "product", axes: [{ key: "likelihood", values: [1, 2, 3] }, { key: "severity", values: [1, 2, 3] }] }],
      rows: [{ id: "r1", hazardId: null, anchorRow: 3, scaleId: "s", acceptable: "acceptable", fields: { hazard: "끼임" }, scale: { likelihood: 9, severity: 1, riskLevel: 9 } }],
      actions: [],
      participation: [],
      sharing: [],
      today: TODAY
    });
    const r05 = findings.find((f) => f.ruleId === "RQ-R05")!;
    expect(r05.message).toContain("가능성");
    expect(r05.message).not.toMatch(/likelihood|severity|riskLevel/u);
    expect(r05.field).toBe("likelihood");
  });
});

describe("TOP5-5 판독 확인 한 목록", () => {
  it("열마다 판독 근거 — 머리글 일치 / 이전 회차 / 추정 / 못 읽음", () => {
    expect(columnReading({ header: "유해·위험요인", target: "field:hazard" })).toBe("header");
    // 위 칸 문맥으로 개선 후 축으로 옮긴 것은 추정
    expect(columnReading({ header: "재평가 / 가능성", target: "scale:residualLikelihood" })).toBe("guess");
    expect(columnReading({ header: "비고", target: "unbound" })).toBe("unread");
    // 사전 후보와 다른데 이전 회차에서 같은 열을 그렇게 확정했으면 이전 회차
    expect(columnReading({ col: "F", header: "비고", target: "field:cause" }, new Map([["F", "field:cause"]]))).toBe("previous");
    // 같은 원장 칸 후보가 앞 열에 있어 묶지 않은 열
    expect(columnReading({ header: "위험요인", target: "unbound" })).toBe("duplicate");
  });

  it("확신이 낮은 열과 판단 보류 행을 한 목록으로, 위치를 붙여서", () => {
    const items = readingChecks({
      sheet: "평가표",
      columns: [
        { col: "A", header: "No", target: "unbound" },
        { col: "B", header: "유해·위험요인", target: "field:hazard" },
        { col: "F", header: "재평가 / 가능성", target: "scale:residualLikelihood" },
        { col: "G", header: "비고", target: "unbound" }
      ],
      unresolved: [{ row: 10, reason: "위험요인 문장 없음" }]
    });
    expect(items.map((i) => i.label)).toEqual(["평가표!F열", "평가표!G열", "평가표!10행"]);
    expect(items[0].message).toContain(TARGET_LABEL["scale:residualLikelihood"]);
    expect(items[0]).toMatchObject({ kind: "column", col: "F", row: null });
    expect(items[2]).toMatchObject({ kind: "row", col: null, row: 10 });
    expect(JSON.stringify(items)).not.toMatch(/unbound|scale:|field:|AI/u);
  });

  it("견본 서식은 열 판독이 모두 머리글 일치라 판독 확인이 번호 열을 빼면 비어 있다", () => {
    const sample = runSampleCheck(TODAY);
    expect(sample.binding.columns.map((c) => c.header)).toEqual([...SAMPLE_HEADERS]);
    const items = readingChecks({ sheet: SAMPLE_SHEET.name, columns: sample.binding.columns, unresolved: [] });
    expect(items.filter((i) => i.kind === "column").map((i) => i.col)).not.toContain("A");
  });
});

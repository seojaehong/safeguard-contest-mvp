// US-003 — 서로 다른 위험요인 여러 행에 감소대책이 같은 문장이면 RQ-Q04 를 행마다 낸다(교차시험 261128 정답지 결함 ⑨).
// 회차 대책의 80% 이상이 같을 때(기존 갈래)만 뜨던 것을 일부 행 반복까지 넓혔다. 표본 문장은 교차시험 서식 모양만 본뜬 합성값이다.
import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import type { QualityFinding, QualityRowInput } from "@/lib/risk-v0/quality";
import { evaluateContentQuality } from "@/lib/risk-v0/quality-content";
import { runTrialSheets } from "@/lib/risk-v0/trial-core";

const REPEAT = "작업 시작 전 설비를 점검하고, 관리감독자가 작업 중 순회 점검한다";
const DISTINCT: [string, string][] = [
  ["회전 톱날에 손이 닿음", "톱날 노출부 가동식 덮개 설치"],
  ["절단 칩이 작업자 쪽으로 튐", "칩 비산 가림막 설치"],
  ["금형 인양 중 금형이 떨어짐", "금형 인양 전용 지그 사용"],
  ["타발 중 스크랩이 튐", "스크랩 비산 방지 커버 설치"],
  ["보행 통로와 지게차 통로가 섞임", "보행 통로 구획선·안전펜스 설치"],
  ["후진 중 뒤쪽 작업자를 못 봄", "후방 카메라 설치"]
];
const REPEATED_HAZARDS = ["용접 흄이 호흡 위치에 머묾", "용접기 케이블 충전부 노출", "용접 불티가 포장재에 떨어짐"];

function row(anchorRow: number, hazard: string, controlMeasure: string): QualityRowInput {
  return { id: `r${anchorRow}`, hazardId: null, anchorRow, scaleId: null, acceptable: "unknown", fields: { hazard, controlMeasure }, scale: {} };
}
/** 다른 대책 6행 + 같은 대책 3행(13·14·15행) */
function mixed(): QualityRowInput[] {
  return [...DISTINCT.map(([h, m], i) => row(7 + i, h, m)), ...REPEATED_HAZARDS.map((h, i) => row(13 + i, h, REPEAT))];
}
const q04 = (rows: QualityRowInput[]) => evaluateContentQuality(rows, [], {}).filter((f) => f.ruleId === "RQ-Q04");
const anchors = (fs: QualityFinding[]) => fs.map((f) => (f.target.kind === "row" ? f.target.anchorRow : null));

describe("RQ-Q04 일부 행에 같은 대책 반복", () => {
  it("서로 다른 위험 3행이 같은 대책이면 그 3행에 하나씩, 문구는 쉬운 말", () => {
    const found = q04(mixed());
    expect(anchors(found)).toEqual([13, 14, 15]);
    for (const f of found) {
      expect(f.level).toBe("warning");
      expect(f.basis).toEqual([]);
      expect(f.field).toBe("controlMeasure");
      expect(f.message).toMatch(/확인 필요$/u);
      expect(f.message).not.toMatch(/RQ-|controlMeasure/u);
    }
    expect(found[0].message).toContain("13행");
    expect(found[0].message).toContain("14·15행");
  });

  it("같은 위험요인이 겹친 행(중복 행)끼리 같은 대책이면 안 뜬다", () => {
    const rows = [...DISTINCT.map(([h, m], i) => row(7 + i, h, m)), row(13, "용접 흄이 호흡 위치에 머묾", REPEAT), row(14, "용접 흄이 호흡 위치에  머묾.", REPEAT)];
    expect(q04(rows)).toHaveLength(0);
  });

  it("대책이 적힌 행이 5행 미만이면 안 뜬다", () => {
    expect(q04(mixed().slice(4))).toHaveLength(3);
    expect(q04(mixed().slice(5))).toHaveLength(0);
  });

  it("행마다 대책 문장이 조금씩 다르면 안 뜬다", () => {
    const rows = mixed().map((r, i) => (r.fields.controlMeasure === REPEAT ? { ...r, fields: { ...r.fields, controlMeasure: `${REPEAT} (${i}호기)` } } : r));
    expect(q04(rows)).toHaveLength(0);
  });

  it("「현 수준 유지 (허용 가능)」 반복은 조치 없음이라 안 뜨고, 뒤에 대책이 붙으면 대책으로 본다", () => {
    const keep = (m: string) => [...DISTINCT.map(([h, mm], i) => row(7 + i, h, mm)), ...REPEATED_HAZARDS.map((h, i) => row(13 + i, h, m))];
    for (const m of ["현 수준 유지 (허용 가능)", "현 수준 유지", "현수준 유지(허용가능)."]) expect(q04(keep(m)), m).toHaveLength(0);
    expect(q04(keep("현 수준 유지 및 방호덮개 추가"))).toHaveLength(3);
  });

  it("회차 대책 대부분이 같으면 지금처럼 회차 1건만 낸다(행마다 겹쳐 내지 않는다)", () => {
    const rows = REPEATED_HAZARDS.concat(["회전 톱날에 손이 닿음", "타발 중 스크랩이 튐"]).map((h, i) => row(7 + i, h, REPEAT));
    const found = q04(rows);
    expect(found).toHaveLength(1);
    expect(found[0].target.kind).toBe("cycle");
  });
});

/** 1행 머리 + 자료 행 합성 추출(가람정밀 서식 모양만 본뜸) */
function flatExtract(headers: string[], rows: (string | number | null)[][]) {
  const cols = headers.map((_, i) => String.fromCharCode(65 + i));
  const extract: ExtractXlsxRowsResult = {
    ok: true,
    sheet: "합성",
    headers,
    warnings: [],
    rows: rows.map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(headers.map((h, j) => [h, { cell: `${cols[j]}${i + 2}`, raw: r[j] }])) }))
  };
  return { info: { name: "합성", dims: `A1:${cols[cols.length - 1]}${rows.length + 1}`, merges: [] as string[] }, extract };
}

describe("체험 경로(runTrialSheets)", () => {
  it("가람정밀형 서식의 같은 대책 3행에 contentFindings RQ-Q04 가 나온다", () => {
    const headers = ["유해위험요인", "가능성", "중대성", "위험성", "허용 여부", "위험성 감소대책", "담당", "기한"];
    const body = [...DISTINCT, ...REPEATED_HAZARDS.map((h) => [h, REPEAT] as [string, string])].map(([h, m]) => [h, 3, 3, 9, "불가", m, "합성 반장", "2026-12-20"]);
    const { info, extract } = flatExtract(headers, body);
    const result = runTrialSheets([{ info, extract }], "2026-11-28").adopted!.result;
    expect(anchors(result.contentFindings.filter((f) => f.ruleId === "RQ-Q04"))).toEqual([8, 9, 10]);
    expect(result.findings.some((f) => f.ruleId === "RQ-Q04")).toBe(false);
  });
});

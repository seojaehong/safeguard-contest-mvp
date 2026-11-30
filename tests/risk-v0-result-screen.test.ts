// 결과 화면 개편(261128 시안 B 바탕 + A 한 장씩 + D 0곳) — 화면이 쓰는 순수 함수.
// 단계는 셋(꼭 고칠 것·확인해 볼 것·참고), 같은 규칙·같은 문장이 여러 행에 나면 카드 하나로 묶고,
// 맨 위 숫자 「남은 확인 N곳」·단계별 수·「n / N」·「처음 N곳 → 지금 M곳」이 전부 같은 카드 목록에서 나온다(N = 꼭 고칠 것 + 확인해 볼 것 카드 수).
import { describe, expect, it } from "vitest";

import { placeOf, buildResultCards, findingText, gridMarks, remainingOf, resultSummary, resultTier, TIER_LABEL, trialResultView, type CardFinding } from "@/lib/risk-v0/result-view";
import { runSampleCheck, SAMPLE_SHEET } from "@/lib/risk-v0/sample-trial";

const TODAY = "2026-11-28";

const row = (ruleId: string, level: "required" | "warning", anchorRow: number, message: string, field?: string): CardFinding => ({
  ruleId,
  level,
  target: { kind: "row", anchorRow },
  message: `${anchorRow}행: ${message}`,
  basis: [],
  ...(field ? { field } : {})
});
const cycle = (ruleId: string, level: "required" | "warning", message: string): CardFinding => ({ ruleId, level, target: { kind: "cycle" }, message, basis: [{ ref: "고시 제37조" }] });
const placeAt = (f: CardFinding) => (f.target.kind === "row" && f.target.anchorRow ? { sheet: "평가서", row: f.target.anchorRow, col: "K", label: `평가서!K${f.target.anchorRow}` } : null);

describe("단계 매핑 — 하나의 함수", () => {
  it("필수 = 꼭 고칠 것, 경고·내용 점검 후보 = 확인해 볼 것, 참고 표시 = 참고", () => {
    expect(resultTier({ level: "required" })).toBe("fix");
    expect(resultTier({ level: "warning" })).toBe("check");
    expect(resultTier({ level: "warning", ruleId: "RQ-Q04" })).toBe("check");
    expect(resultTier({ level: "required", reference: true })).toBe("note");
    expect(TIER_LABEL).toEqual({ fix: "꼭 고칠 것", check: "확인해 볼 것", note: "참고" });
  });
});

describe("화면 문장", () => {
  it("행 머리말(「3행: 」·「추가한 행: 」)과 끝의 「확인 필요」를 뺀다 — 위치는 따로 보인다", () => {
    expect(findingText("3행: 허용 가능 여부가 정해지지 않았습니다. 확인 필요")).toBe("허용 가능 여부가 정해지지 않았습니다.");
    expect(findingText("추가한 행: 감소대책 담당이 비어 있습니다. 확인 필요")).toBe("감소대책 담당이 비어 있습니다.");
    // 문장 안 「… 확인 필요」는 손대지 않는다
    expect(findingText("2행: 감소대책 기한 「12. 15.」을(를) 날짜(연·월·일)로 읽을 수 없어 기한 경과를 점검하지 못했습니다. 기한 형식 확인 필요")).toBe(
      "감소대책 기한 「12. 15.」을(를) 날짜(연·월·일)로 읽을 수 없어 기한 경과를 점검하지 못했습니다. 기한 형식 확인 필요"
    );
  });
});

describe("반복 묶기", () => {
  // AIR 서식 모양 — 허용 여부 열이 없어 R09·R02 가 행마다 14건씩
  const air: CardFinding[] = [];
  for (let r = 8; r <= 21; r++) {
    air.push(row("RQ-R09", "warning", r, "허용 가능 여부가 정해지지 않았습니다. 확인 필요"));
    air.push(row("RQ-R02", "required", r, "허용 가능으로 표시되지 않았는데 감소대책이 없습니다. 확인 필요", "controlMeasure"));
  }

  it("같은 규칙·같은 문장 28건 → 카드 2장(행 14개씩), 위치는 행 순서대로 다 남는다", () => {
    const cards = buildResultCards({ findings: air, placeFor: placeAt });
    expect(air).toHaveLength(28);
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => [c.tier, c.rows])).toEqual([["fix", 14], ["check", 14]]);
    expect(cards[0].places.map((p) => p.row)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(resultSummary(cards).remaining).toBe(2);
  });

  it("문장이 다르면 묶지 않는다(같은 규칙이라도) · 같은 문장이 한 행뿐이면 묶음이 아니다", () => {
    const findings = [
      row("RQ-R10", "warning", 2, "감소대책 기한 「12. 15.」을(를) 날짜로 읽을 수 없습니다. 기한 형식 확인 필요", "due"),
      row("RQ-R10", "warning", 4, "감소대책 기한 「12. 15.」을(를) 날짜로 읽을 수 없습니다. 기한 형식 확인 필요", "due"),
      row("RQ-R10", "warning", 3, "감소대책 기한 「11. 30.」을(를) 날짜로 읽을 수 없습니다. 기한 형식 확인 필요", "due")
    ];
    const cards = buildResultCards({ findings, placeFor: placeAt });
    expect(cards.map((c) => [c.rows, c.places.map((p) => p.row)])).toEqual([[2, [2, 4]], [1, [3]]]);
  });

  it("단계 순서(꼭 고칠 것 → 확인해 볼 것 → 참고), 같은 단계 안은 들어온 순서", () => {
    const cards = buildResultCards({
      findings: [row("RQ-R09", "warning", 2, "가. 확인 필요"), cycle("RQ-P01", "required", "참여. 확인 필요"), row("RQ-Q06", "warning", 3, "일반어. 확인 필요")],
      notes: [{ key: "n1", text: "참고 문장", place: null }],
      placeFor: placeAt
    });
    expect(cards.map((c) => [c.tier, c.text, c.scope])).toEqual([
      ["fix", "참여.", "cycle"],
      ["check", "가.", "row"],
      ["check", "일반어.", "row"],
      ["note", "참고 문장", "cycle"]
    ]);
    expect(cards[2].content).toBe(true);
    expect(cards[1].content).toBe(false);
  });
});

describe("격자 표시", () => {
  it("짚은 칸마다 단계, 한 칸에 여럿이면 더 급한 단계 · 칸을 모르면 행 번호 칸", () => {
    const at = (row: number, col: string | null) => ({ sheet: "평가서", row, col, label: "" });
    expect(
      gridMarks([
        { tier: "check", places: [at(3, "K"), at(4, "K")] },
        { tier: "fix", places: [at(3, "K")] },
        { tier: "note", places: [at(5, null)] }
      ])
    ).toEqual({ K3: "fix", K4: "check", "row:5": "note" });
  });
});

describe("남은 확인·전후 요약(D)", () => {
  const cards = buildResultCards({ findings: [row("RQ-R02", "required", 2, "가. 확인 필요"), row("RQ-R09", "warning", 3, "나. 확인 필요")], notes: [{ key: "n", text: "참고", place: null }] });

  it("남은 확인 = 꼭 고칠 것 + 확인해 볼 것 카드 수(참고는 세지 않는다)", () => {
    expect(resultSummary(cards)).toEqual({ remaining: 2, byTier: { fix: 1, check: 1, note: 1 }, zero: false, change: null });
    expect(remainingOf([row("RQ-R02", "required", 2, "가. 확인 필요"), row("RQ-R02", "required", 3, "가. 확인 필요")])).toBe(1);
  });

  it("재점검이면 「처음 N곳 → 지금 M곳」, 0곳이면 zero", () => {
    expect(resultSummary(cards, 5).change).toBe("처음 5곳 → 지금 2곳");
    const zero = resultSummary([{ tier: "note" }], 12);
    expect(zero).toEqual({ remaining: 0, byTier: { fix: 0, check: 0, note: 1 }, zero: true, change: "처음 12곳 → 지금 0곳" });
    expect(resultSummary([], null)).toEqual({ remaining: 0, byTier: { fix: 0, check: 0, note: 0 }, zero: true, change: null });
    // 숫자가 그대로면 전후 줄을 내지 않는다
    expect(resultSummary(cards, 2).change).toBeNull();
  });
});

describe("견본 체험 결과 → 화면 카드", () => {
  const sample = runSampleCheck(TODAY);
  const bindings = [{ sheet: SAMPLE_SHEET.name, columns: sample.binding.columns }];
  const view = trialResultView(sample, (f) => placeOf(f as Parameters<typeof placeOf>[0], bindings, SAMPLE_SHEET.name));

  it("행 결과는 빠짐없이 카드에 실리고(묶음 행 수 합 = 행 결과 수), 파일 판정 참여·공유 2장이 더해진다", () => {
    const rowFindings = sample.findings.filter((f) => f.target.kind === "row");
    const rowCards = view.cards.filter((c) => c.scope === "row");
    expect(rowCards.reduce((n, c) => n + c.rows, 0)).toBe(rowFindings.length);
    // 견본은 허용 여부 열이 없어 R09 가 12행 전부 — 카드 하나
    expect(rowCards.some((c) => c.rows === 12)).toBe(true);
    expect(view.cards.filter((c) => c.fromFile).map((c) => c.tier)).toEqual(["fix", "check"]);
    expect(view.summary.remaining).toBe(rowCards.length + 2);
    expect(view.summary.remaining).toBeLessThan(sample.missing);
  });

  it("파일로 알 수 없는 회차 결과는 「로그인해 평가표에 남기면 확인」 한 줄로만(세지 않는다)", () => {
    expect(view.ledgerLine).toBe("실시 시기 · 평가 담당자 · 실시 전 공유 · 신규·작업 변경 근로자 공유는 파일만으로 알 수 없어 세지 않았습니다. 로그인해 평가표에 남기면 함께 점검합니다.");
  });

  it("참여·공유 흔적이 있으면 참고 카드(기록 위치 확인)로 — 남은 확인에 넣지 않는다", () => {
    const withNote = trialResultView(
      { ...sample, fileCycleFindings: sample.fileCycleFindings.filter((f) => f.ruleId !== "RQ-S02"), recordNotes: [{ ruleId: "RQ-S02", kind: "sharing", trace: { sheet: SAMPLE_SHEET.name, cell: "A15", text: "결과 게시일" } }] },
      () => null
    );
    const note = withNote.cards.find((c) => c.tier === "note")!;
    expect(note.text).toBe("결과 공유 기록으로 보이는 이름표가 있습니다(「결과 게시일」). 내용이 채워졌는지 확인해 보십시오.");
    expect(note.places).toEqual([{ sheet: SAMPLE_SHEET.name, row: 15, col: "A", label: `${SAMPLE_SHEET.name}!A15` }]);
    expect(withNote.summary.remaining).toBe(view.summary.remaining - 1);
  });

  it("화면 글에 내부 코드·영문 값·「빠진 칸」·「고쳐 쓰기」가 없다", () => {
    const text = JSON.stringify([view.cards.map((c) => [c.text, c.places.map((p) => p.label)]), view.ledgerLine, Object.values(TIER_LABEL)]);
    expect(text).not.toMatch(/RQ-|required|warning|conditional|unknown|빠진 칸|고쳐 쓰기/u);
  });
});

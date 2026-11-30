// 결과 화면(공용 RiskResultBoard) 상태 시험 — 견본 체험과 원장 화면이 같이 쓴다.
// 클릭 뒤 상태(D 0곳·한 장씩)를 정적 렌더(react-dom/server)로 고정한다. 보이는 글만 검사한다(속성 값 제외).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RiskResultBoard } from "@/components/RiskFindingList";
import { DOWNLOAD_NOTE, placeOf, trialResultView, type ResultCard } from "@/lib/risk-v0/result-view";
import { runSampleCheck, SAMPLE_HEADERS, SAMPLE_ROWS, SAMPLE_SHEET } from "@/lib/risk-v0/sample-trial";
import { numberToCol } from "@/lib/risk-v0/sheet-binding";

const TODAY = "2026-11-28";
const sample = runSampleCheck(TODAY);
const view = trialResultView(sample, (f) => placeOf(f as Parameters<typeof placeOf>[0], [{ sheet: SAMPLE_SHEET.name, columns: sample.binding.columns }], SAMPLE_SHEET.name));
const preview = {
  sheet: SAMPLE_SHEET.name,
  columns: SAMPLE_HEADERS.map((header, i) => ({ col: numberToCol(i + 1), header })),
  rows: SAMPLE_ROWS.map((values, r) => ({ row: r + 2, cells: Object.fromEntries(values.map((v, i) => [numberToCol(i + 1), v])) }))
};
const noop = () => undefined;
type BoardProps = Parameters<typeof RiskResultBoard>[0];
const render = (props: Partial<BoardProps>) =>
  renderToStaticMarkup(createElement(RiskResultBoard, { cards: view.cards, preview, focus: null, onFocus: noop, ...props } as BoardProps));
const visible = (html: string) => html.replace(/<[^>]+>/gu, " ").replace(/&[a-z]+;/gu, " ").replace(/\s+/gu, " ");
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe("목록 상태(시안 B — 원본 격자 + 옆 목록)", () => {
  const html = render({ download: { label: "같은 서식 내려받기", onClick: noop, when: "always" }, ledgerLine: view.ledgerLine });
  const text = visible(html);

  it("맨 위 숫자 하나 「남은 확인 N곳」, 단계 셋 이름과 수", () => {
    expect(text).toMatch(new RegExp(`남은 확인 ${view.summary.remaining} 곳`, "u"));
    expect(text).toContain(`꼭 고칠 것 ${view.summary.byTier.fix}`);
    expect(text).toContain(`확인해 볼 것 ${view.summary.byTier.check}`);
  });

  it("반복은 카드 하나 「○개 행에서 같은 내용」, 짚은 칸은 격자에 단계 표시", () => {
    expect(text).toContain("12개 행에서 같은 내용");
    expect(html).toMatch(/data-mark="check"/u);
    expect(html).toContain('data-testid="sheet-preview"');
  });

  it("책임 문구는 내려받기 옆 한 번만, 원장 묶음 한 줄", () => {
    expect(count(text, DOWNLOAD_NOTE)).toBe(1);
    expect(text).toContain(view.ledgerLine!);
  });

  it("보이는 글에 내부 코드·영문 값·「빠진 칸」·「고쳐 쓰기」·점수 대시보드가 없다", () => {
    expect(text).not.toMatch(/RQ-|required|warning|conditional|unknown|빠진 칸|고쳐 쓰기|점수|등급/u);
  });
});

describe("한 장씩 보기(시안 A — 좁은 화면 기본)", () => {
  const html = render({ initialMode: "deck" });
  const text = visible(html);

  it("카드 한 장과 「1 / N」, 이전·다음, 격자는 「원본에서 보기」로 접혀 있다", () => {
    expect(text).toContain(`1 / ${view.summary.remaining}`);
    expect(count(html, 'data-testid="result-card"')).toBe(1);
    expect(text).toContain("이전");
    expect(text).toContain("다음");
    expect(html).toMatch(/<details[^>]*data-testid="grid-fold"[^>]*>\s*<summary[^>]*>원본에서 보기<\/summary>/u);
    expect(html).not.toMatch(/<details[^>]*data-testid="grid-fold"[^>]*\sopen/u);
  });
});

describe("남은 확인 0곳(시안 D)", () => {
  const notes: ResultCard[] = [{ key: "n", tier: "note", text: "결과 공유 기록으로 보이는 이름표가 있습니다(「결과 게시일」). 내용이 채워졌는지 확인해 보십시오.", places: [], rows: 0, scope: "cycle", basis: [], content: false, fromFile: true }];

  it("「처음 N곳 → 지금 0곳」과 같은 서식 내려받기가 목록·격자보다 앞에 온다", () => {
    const html = render({ cards: notes, baseline: 12, download: { label: "같은 서식 내려받기", onClick: noop, when: "zero" } });
    const text = visible(html);
    expect(text).toContain("처음 12곳 → 지금 0곳");
    const zero = html.indexOf('data-testid="result-zero"');
    expect(zero).toBeGreaterThan(-1);
    expect(html.indexOf("같은 서식 내려받기")).toBeGreaterThan(zero);
    expect(html.indexOf("같은 서식 내려받기")).toBeLessThan(html.indexOf('data-testid="result-card"'));
    expect(html.indexOf("같은 서식 내려받기")).toBeLessThan(html.indexOf('data-testid="sheet-preview"'));
    expect(count(text, DOWNLOAD_NOTE)).toBe(1);
    expect(count(text, "같은 서식 내려받기")).toBe(1);
  });

  it("전후 비교가 없으면 「찾지 못했습니다」 한 줄", () => {
    const text = visible(render({ cards: [], download: { label: "같은 서식 내려받기", onClick: noop, when: "always" } }));
    expect(text).toContain("남은 확인 0 곳");
    expect(text).toContain("점검한 칸에서 확인할 곳을 찾지 못했습니다.");
    expect(count(text, "같은 서식 내려받기")).toBe(1);
  });

  it("원장처럼 「0곳일 때만」 내려받기를 주면, 남은 곳이 있을 때는 단추를 내지 않는다", () => {
    const text = visible(render({ download: { label: "같은 서식으로 내려받기", onClick: noop, when: "zero" } }));
    expect(text).not.toContain("같은 서식으로 내려받기");
    expect(text).not.toContain(DOWNLOAD_NOTE);
  });
});

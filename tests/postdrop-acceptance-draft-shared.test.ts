import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AcceptanceInput } from "@/components/RiskScaleInputs";

// 평가표의 허용 여부 입력은 휴대폰 카드와 표에 각각 하나씩 그려지고 화면 폭(640px)으로 하나만 보인다.
// 미저장 값을 입력마다 따로 들고 있으면 휴대폰을 돌리는 순간 보이는 쪽이 바뀌어 고르던 값이 사라진다.
const base = { label: "합성 행 허용 여부", value: "unknown" as const, condition: "", readOnly: false, disabled: false, onSave: () => {} };
const typing = { editing: true, condition: "작업 전 환기 확인", from: "unknown:" };

describe("허용 여부 입력 — 미저장 값을 같은 행의 두 입력이 나눠 쓴다", () => {
  it("저장 전 「조건부 허용」과 적던 조건이 카드·표 양쪽에 그대로 보인다", () => {
    const card = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, draft: typing, onDraft: () => {} }));
    const table = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, draft: typing, onDraft: () => {} }));

    for (const markup of [card, table]) {
      expect(markup).toContain('<option value="conditional" selected="">조건부 허용</option>');
      expect(markup).toContain('value="작업 전 환기 확인"');
      expect(markup).toMatch(/<button type="button">조건 저장<\/button>/u);
    }
    expect(table).toBe(card);
  });

  it("나눠 쓰는 값이 아직 없으면 저장된 값으로 그린다", () => {
    const untouched = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, onDraft: () => {} }));
    expect(untouched).toContain('<option value="unknown" selected="">미정</option>');
    expect(untouched).not.toContain("조건 저장");

    const saved = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, value: "conditional", condition: "보호구 착용", onDraft: () => {} }));
    expect(saved).toContain('<option value="conditional" selected="">조건부 허용</option>');
    expect(saved).toContain('value="보호구 착용"');
  });

  it("적던 글은 저장된 조건이 그대로일 때만 남고, 바뀌면 새 조건을 보여 준다", () => {
    const show = (condition: string, from = "conditional:옛 조건") => renderToStaticMarkup(createElement(AcceptanceInput, { ...base, value: "conditional", condition: "새 조건",
      draft: { editing: true, condition, from }, onDraft: () => {} }));
    expect(show("옛 조건 ")).toContain('value="새 조건"');
    expect(show("고친 조건")).toContain('value="새 조건"');
    expect(show("고친 조건", "conditional:새 조건")).toContain('value="고친 조건"');
  });

  it("다른 창에서 허용 여부만 바뀌어도 새 결정을 보여 준다", () => {
    const markup = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, value: "unacceptable", draft: typing, onDraft: () => {} }));
    expect(markup).not.toContain("작업 전 환기 확인");
    expect(markup).not.toMatch(/value="conditional" selected/u);
  });

  it("부모가 맡지 않으면(onDraft 없음) 종전처럼 스스로 들고 있는 값으로 그린다", () => {
    const own = renderToStaticMarkup(createElement(AcceptanceInput, { ...base, draft: typing }));
    expect(own).toContain('<option value="unknown" selected="">미정</option>');
    expect(own).not.toContain("작업 전 환기 확인");
  });
});

describe("원장 화면 연결", () => {
  const source = readFileSync(join(process.cwd(), "components", "RiskLedgerWorkspace.tsx"), "utf8");

  it("카드와 표의 허용 여부 입력이 행 id 로 같은 미저장 값을 받는다", () => {
    expect(source.match(/draft=\{acceptanceDrafts\[a\.id\]\}/gu)).toHaveLength(2);
    expect(source.match(/onDraft=\{draft => setAcceptanceDrafts\(all => \(\{ \.\.\.all, \[a\.id\]: draft \}\)\)\}/gu)).toHaveLength(2);
  });

  it("저장에 성공한 행과, 회차 입력을 비우는 자리에서 미저장 값을 지운다", () => {
    expect(source).toContain("setAcceptanceDrafts(all => ({ ...all, [row.id]: undefined }));");
    expect(source).toMatch(/setAcceptanceDrafts\(\{\}\);\s+setDraftVersion\(\(version\) => version \+ 1\);/u);
  });
});

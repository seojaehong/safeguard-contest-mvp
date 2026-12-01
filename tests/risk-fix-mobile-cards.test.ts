import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 261202 재홍님 — 휴대폰에서 평가표가 길고 옆으로 넘친다. 휴대폰은 줄마다 카드 한 장(고칠 것 먼저), 누르면 그 줄 편집기로.
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

describe("고치기 화면 — 휴대폰 카드", () => {
  const tsx = read("components/RiskLedgerWorkspace.tsx");
  const css = read("components/RiskLedgerWorkspace.module.css");
  const fix = tsx.split('<div id="risk-step-fix"')[1].split('<div id="risk-step-finish"')[0];

  it("고치기 단계에 줄 카드 목록이 있고, 누르면 그 줄 편집기를 연다", () => {
    expect(fix).toContain('data-testid="fix-cards"');
    expect(fix).toMatch(/onClick=\{\(\) => openRowEditor\(a\.id\)\}/u);
    expect(tsx).toContain("function openRowEditor(");
  });

  it("카드에는 위험요인·위험성·담당이 보이고, 아직 안 정한 줄은 「정할 것」으로 표시한다", () => {
    expect(fix).toContain("styles.rowCard");
    expect(fix).toContain("정할 것");
  });

  it("휴대폰 폭에서는 표를 숨기고 카드를, PC 폭에서는 카드를 숨기고 표를 보인다", () => {
    expect(css).toMatch(/\.fixCards\s*\{[^}]*display:\s*none/u);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[^@]*\.fixTable\s*\{[^}]*display:\s*none/u);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[^@]*\.fixCards\s*\{[^}]*display:\s*grid/u);
  });
});

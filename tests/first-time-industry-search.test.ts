import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import RiskLedgerPage from "@/app/tools/risk-ledger/page";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { industryOptions as options } from "@/lib/risk-v0/first-time/industry-options";
import rawCatalog from "@/lib/risk-v0/first-time/industry-options.json";
import { findIndustries } from "@/lib/risk-v0/first-time/industry-search";

describe("업종 제안", () => {
  it("서버 플래그가 정확히 true일 때만 화면에 업종 목록을 보낸다", () => {
    try {
      vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
      for (const value of [undefined, "false", "1", "true"]) {
        vi.stubEnv("SAFECLAW_FIRST_TIME_ALL_INDUSTRIES", value);
        // 261213 — 화면 아래에 안내·FAQ가 붙어 자식이 여럿이므로 작업 화면을 찾아 읽는다.
        const workspace = [RiskLedgerPage().props.children].flat().find(child => child?.type === RiskLedgerWorkspace);
        expect(workspace.props.industries).toBe(value === "true" ? options : undefined);
      }
    } finally { vi.unstubAllEnvs(); }
  });
  it("1단계 모집단과 질문 수를 코드별로 대조한다", () => {
    const source = ["restaurant", "all"].flatMap(scope => {
      const { reports }: { reports: { business: string; label: string; questionCount: number }[] } =
        JSON.parse(readFileSync(`evaluation/first-time-all-industries/repro-${scope}.json`, "utf8"));
      return reports.map(({ business: id, label, questionCount }) => ({ id, label, questionCount }));
    });
    expect(rawCatalog).toEqual(source);
  });
  it("정확 일치, 겹친 낱말 수, 같은 경우 코드 순이다", () => {
    const list = ["창고", "냉장 창고", "냉장 창고 관리", "냉장고", "인쇄"].map((label, i) => ({ id: String(i), label, questionCount: 0 }));
    for (const input of [list, [...list].reverse()]) {
      expect(findIndustries(input, "냉장 창고", true).map(x => x.id)).toEqual(["1", "2", "0", "3"]);
      expect(findIndustries(input, "창고 냉장").map(x => x.id)).toEqual(["1", "2"]);
    }
    expect(findIndustries(options, "한식 일반 음식점업", true).map(x => x.id)).toContain("91002");
    expect(findIndustries(options, "해당없음", true)).toEqual([]);
  });
});

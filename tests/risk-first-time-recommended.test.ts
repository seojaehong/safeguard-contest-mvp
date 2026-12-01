import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft, recommendFromSeverity, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

// 261201 재홍님 결정 — 처음 만든 평가표의 위험성 추천값 = 라이브러리 중대성 4→상·3→중·1~2→하,
// 허용 여부 = 상·중 허용 안 됨·하 허용. 기본값은 안내일 뿐이라 이유 한 줄을 같이 싣는다.

function item(id: string, severity: number | null, extra: Partial<HazardSuggestion> = {}): HazardSuggestion {
  return {
    source: "library",
    id,
    hazard: `${id} 위험`,
    measures: [`${id} 대책`],
    harm: { code: "BURN", label: "화상" },
    agent: null,
    task: null,
    hazardGroup: null,
    severity,
    legalBasis: [],
    sources: [],
    status: "overlap_passed",
    statusLabel: null,
    restricted: null,
    weight: 1,
    ...extra
  };
}

describe("처음 만든 평가표 — 위험성·허용 여부 추천값", () => {
  it("중대성 → 상·중·하와 허용 여부", () => {
    expect(recommendFromSeverity(4)).toMatchObject({ riskLevel: "상", acceptable: "unacceptable", severity: 4 });
    expect(recommendFromSeverity(3)).toMatchObject({ riskLevel: "중", acceptable: "unacceptable", severity: 3 });
    expect(recommendFromSeverity(2)).toMatchObject({ riskLevel: "하", acceptable: "acceptable", severity: 2 });
    expect(recommendFromSeverity(1)).toMatchObject({ riskLevel: "하", acceptable: "acceptable", severity: 1 });
    expect(recommendFromSeverity(null)).toBeNull();
    expect(recommendFromSeverity(0)).toBeNull();
    expect(recommendFromSeverity(5)).toBeNull();
  });

  it("이유 문장에 중대성과 바꾸는 법이 들어 있다", () => {
    const rec = recommendFromSeverity(4);
    expect(rec?.reason).toContain("중대성 4");
    expect(rec?.reason).toContain("바꿀 수 있어요");
  });

  it("초안 행에 추천값이 실리고, 같은 답이면 같은 값이다", () => {
    const byProc = new Map<string, HazardSuggestion[]>([["T07287", [item("C-HOT", 3), item("C-CAR", 4), item("C-CUT", 2)]]]);
    const answers: FirstTimeAnswers = { business: "korean", jobs: ["cooking"], presence: {} };
    const a = buildFirstTimeDraft(answers, byProc);
    const b = buildFirstTimeDraft(answers, byProc);
    expect(a.rows.map((r) => r.recommended?.riskLevel)).toEqual(["중", "상", "하"]);
    expect(a.rows.map((r) => r.recommended)).toEqual(b.rows.map((r) => r.recommended));
  });

  it("고치기 화면은 값이 추천값과 같을 때만 이유 한 줄을 보인다", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("components/RiskScaleInputs.tsx", "utf8");
    expect(src).toContain('data-testid="recommended-reason"');
    expect(src).toMatch(/draft\[p\.r\] === row\.recommended\.riskLevel/u);
  });

  it("「현장에서 확인」 행과 중대성 없는 행에는 추천값을 넣지 않는다", () => {
    const byProc = new Map<string, HazardSuggestion[]>([["T07287", [item("C-NONE", null)]]]);
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["cooking", "delivery"], presence: {} }, byProc);
    for (const row of draft.rows) expect(row.recommended).toBeUndefined();
  });
});

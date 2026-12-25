import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseUsageEvent, USAGE_EVENTS } from "@/lib/risk-v0/usage-events";

const source = (name: string) => readFileSync(`components/${name}.tsx`, "utf8");
const ledger = source("RiskLedgerWorkspace");
const panel = () => source("RiskPhotoHazardPanel");

describe("risk ledger photo suggestions", () => {
  it("keeps photo analysis without the reference search in either flow", () => {
    expect(ledger).toContain("<RiskPhotoHazardPanel");
    expect(ledger).not.toMatch(/RiskHazardSuggestPanel|hazard-suggestions|참고 위험요인 찾기/);
    expect(panel()).toContain("사진으로 위험요인 찾기");
  });

  it("renders the shared progressive candidates with their current evidence", () => {
    expect(panel()).toContain("analysis.candidates.map");
    expect(panel()).toContain("photoEvidenceLabel(candidate)");
    expect(panel()).toContain("runInputHazardPhotoAnalysis");
  });

  it("routes the add button to the existing assessment writer with photo provenance", () => {
    expect(panel()).toContain("평가표에 넣기");
    expect(ledger).toMatch(/"POST", "assessments"/u);
    expect(ledger).toContain('identificationMethod: "사진 분석 후보"');
  });

  it("locks photo input for a missing or confirmed cycle", () => {
    expect(ledger).toMatch(/<RiskPhotoHazardPanel[^>]*disabled=\{!cycle \|\| confirmed \|\| Boolean\(busy\)\}/u);
  });

  it("keeps both screens on the same streaming request", () => {
    for (const name of ["SafeGuardCommandCenter", "RiskPhotoHazardPanel"]) {
      expect(source(name)).toContain("runInputHazardPhotoAnalysis");
      expect(source(name)).not.toContain("/api/input-photos/hazard-analysis");
    }
  });

  it.each(["photo_suggest_view", "photo_suggest_add"])("records %s without photo contents", event => {
    expect(parseUsageEvent({ event, rowCount: 1, fileName: "private.jpg" })).toMatchObject({ event, row_count: 1 });
    expect(JSON.stringify(parseUsageEvent({ event, fileName: "private.jpg" }))).not.toContain("private.jpg");
  });

  it("keeps all previously accepted events in the updated database constraint", () => {
    const sql = readFileSync("supabase/migrations/025_risk_photo_usage_events.sql", "utf8");
    const allowed = Array.from(sql.matchAll(/'([a-z_]+)'/gu), match => match[1]).sort();
    expect(allowed).toEqual([...USAGE_EVENTS].sort());
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import WorkspacePage from "@/app/workspace/page";
const daily = () => import("@/lib/workspace-tbm");
import type { HazardPhotoGenerationCandidate } from "@/lib/operation-improvements";

const row = { id: "r", fields: { hazard: "통로 충돌", controlMeasure: "동선 분리" } };
const photo: HazardPhotoGenerationCandidate = {
  id: "p", label: "적재물 낙하", detail: "상단 상자 돌출",
  harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: "2026-12-05", errorMessage: null,
    evidence: [{ sourceId: "e", sourceType: "mcp", title: "적재 점검", excerpt: "고정" }],
    confirmedControls: [{ text: "상자 고정", evidenceSourceIds: ["e"] }] },
  userDecision: { status: "pending", requiresHarnessConfirmation: true, allowed: ["accepted"], reason: null, decidedAt: null }
};

describe("daily TBM workspace", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("opens the daily flow by default and generates only the two TBM documents", async () => {
    vi.stubEnv("SAFECLAW_WORKSPACE_FULL_PACK", "");
    const page = await WorkspacePage({ searchParams: Promise.resolve({}) });
    expect(page.type.name).toBe("DailyTbmWorkspace");
    const { buildTbmDocuments } = await daily();
    expect(buildTbmDocuments("자재 운반", [], [], "2026-12-05").map(doc => doc.title)).toEqual(["TBM 브리핑", "TBM 기록"]);
  });
  it("restores the full command center and its twelve outputs when enabled", async () => {
    vi.stubEnv("SAFECLAW_WORKSPACE_FULL_PACK", "true");
    const page = await WorkspacePage({ searchParams: Promise.resolve({}) });
    expect(page.type.name).toBe("SafeGuardCommandCenter");
    const { outputItems } = await import("@/components/SafeGuardCommandCenter");
    expect(outputItems).toHaveLength(12);
  });
  it("retains each chosen assessment hazard and control in both documents", async () => {
    const { buildTodayHazards, buildTbmDocuments } = await daily();
    const hazards = buildTodayHazards([row, { id: "r2", fields: { hazard: "다른 작업" } }], []);
    const docs = buildTbmDocuments("자재 운반", hazards, [hazards[0].id], "2026-12-05");
    for (const doc of docs) {
      expect(doc.body).toContain("통로 충돌");
      expect(doc.body).toContain("동선 분리");
      expect(doc.body).not.toContain("다른 작업");
    }
  });
  it("offers no import for signed-out users or sites without cycles", async () => {
    const { loadWorkspaceCycles } = await daily();
    const get = vi.fn().mockResolvedValueOnce({ organizations: [{ id: "o", name: "조직", sites: [{ id: "s", name: "현장" }] }] })
      .mockResolvedValueOnce({ cycles: [] });
    expect(await loadWorkspaceCycles(null, get)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
    expect(await loadWorkspaceCycles("session", get)).toEqual([]);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it("combines photo and ledger candidates and excludes pending evidence from generation", async () => {
    const { buildTodayHazards, buildTbmDocuments } = await daily();
    const hazards = buildTodayHazards([row], [photo, { ...photo, id: "pending", label: "미확인", evidenceCheck: "pending" }]);
    expect(hazards.map(h => h.selectable)).toEqual([true, true, false]);
    for (const doc of buildTbmDocuments("운반", hazards, hazards.map(h => h.id), "2026-12-05")) {
      expect(doc.body).toContain("상자 고정");
      expect(doc.body).toContain("동선 분리");
      expect(doc.body).not.toContain("미확인");
    }
  });
});

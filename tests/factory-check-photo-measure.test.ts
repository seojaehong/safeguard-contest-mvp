import { expect, it } from "vitest";

import { toHazard } from "@/components/CheckPhotoHazardSearch";

it("자료에서 붙은 대책은 초안의 감소대책 칸에 넣지 않는다", () => {
  const evidence = { sourceId: "r", sourceType: "safeclaw-db" as const, title: "정비 작업 자료", excerpt: "" };
  const found = toHazard({
    id: "a", label: "부서진 팔레트 위 적재물 기울어짐", detail: "무너질 가능성, 현장 확인 필요",
    harness: { authority: "safeclaw-db-mcp", status: "confirmed", evidence: [evidence], confirmedAt: "2027-01-01", confirmedControls: [{ text: "정비 전 전원 차단 및 잠금표지", evidenceSourceIds: ["r"] }] },
  } as unknown as Parameters<typeof toHazard>[0]);
  expect(found).toEqual({ hazard: "부서진 팔레트 위 적재물 기울어짐 · 무너질 가능성, 현장 확인 필요", measure: "" });
});

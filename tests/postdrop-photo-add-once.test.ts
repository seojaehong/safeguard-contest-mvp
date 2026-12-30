import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addPhotoCandidates, claimPhotoCandidates, photoKey } from "@/components/RiskPhotoHazardPanel";
import type { HazardPhotoGenerationCandidate } from "@/lib/operation-improvements";

function candidate(id: string, accepted = true): HazardPhotoGenerationCandidate {
  return {
    id,
    label: `합성 위험 ${id}`,
    detail: "합성 근거",
    harness: {
      authority: "safeclaw-db-mcp",
      status: accepted ? "confirmed" : "insufficient",
      evidence: [{ sourceId: `src-${id}`, sourceType: "safeclaw-db", title: "합성 자료", excerpt: "합성 발췌" }],
      confirmedControls: [{ text: "합성 대책" }],
      confirmedAt: "2026-12-23T00:00:00.000Z",
    },
    userDecision: { status: "pending", allowed: ["accepted", "rejected"] },
  } as unknown as HazardPhotoGenerationCandidate;
}

describe("사진 위험요인 넣기 — 같은 후보는 한 번만 평가표에 넣는다", () => {
  it("같은 순간에 두 번 눌러도 두 번째는 넣을 후보를 받지 못한다", () => {
    const taken = new Set<string>();
    const list = [candidate("a"), candidate("b")];

    expect(claimPhotoCandidates(list, taken).map(photoKey)).toEqual(["a", "b"]);
    expect(claimPhotoCandidates(list, taken)).toEqual([]);
    expect(claimPhotoCandidates([list[0]], taken)).toEqual([]);
    expect(claimPhotoCandidates([candidate("c"), candidate("c")], taken).map(photoKey)).toEqual(["c"]);
  });

  it("더블클릭을 그대로 흉내 내도 행 추가 요청은 후보마다 한 번이다", async () => {
    const taken = new Set<string>();
    const list = [candidate("a"), candidate("b"), candidate("c")];
    const posted: string[] = [];
    const click = () => addPhotoCandidates(claimPhotoCandidates(list, taken), async (_hazard, key) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      posted.push(key);
      return true;
    });

    const results = await Promise.all([click(), click()]);

    expect(posted.sort()).toEqual(["a", "b", "c"]);
    expect(results).toEqual([{ saved: 3, failed: 0 }, { saved: 0, failed: 0 }]);
  });

  it("근거가 확인되지 않은 후보는 잡지 않는다", () => {
    const taken = new Set<string>();
    expect(claimPhotoCandidates([candidate("a", false), candidate("b")], taken).map(photoKey)).toEqual(["b"]);
    expect([...taken]).toEqual(["b"]);
  });

  it("넣지 못해 풀어 준 후보는 다시 넣을 수 있다", () => {
    const taken = new Set<string>();
    const list = [candidate("a")];
    claimPhotoCandidates(list, taken);
    taken.delete("a");
    expect(claimPhotoCandidates(list, taken).map(photoKey)).toEqual(["a"]);
  });
});

describe("사진 패널 연결", () => {
  const source = readFileSync(join(process.cwd(), "components", "RiskPhotoHazardPanel.tsx"), "utf8");

  it("넣기 전에 후보를 잡고, 잡은 것이 없으면 아무 것도 하지 않는다", () => {
    expect(source).toMatch(/const mine = claimPhotoCandidates\(candidates, taken\);\s+if \(!mine\.length\) return;/u);
    expect(source).toMatch(/addPhotoCandidates\(mine, /u);
  });

  it("넣지 못한 후보는 풀어 주고, 사진을 다시 고르면 잡은 표시를 비운다", () => {
    expect(source).toMatch(/if \(!ok\) taken\.delete\(key\);/u);
    expect(source).toMatch(/taken\.clear\(\);/u);
  });
});

// 재업로드 위험요인 ID 매칭 — 결정적(FR-04). 문장 유사도로 자동 병합하지 않는다.
// known 은 반드시 같은 조직·사업장의 ra_hazards id 집합이어야 한다(다른 조직 ID 는 「모르는 ID」로 떨어진다).
// 한 파일 안에서 같은 ID 가 두 행에 있으면 둘 다 사람 연결로 돌린다.

export type IdMatchStatus = "matched" | "unknown_id" | "no_id" | "duplicate_id";

export type IdMatchResult = {
  rows: { status: IdMatchStatus; hazardId: string | null }[];
  summary: { rows: number; withId: number; matched: number; unknownId: number; noId: number; duplicateId: number };
};

export function matchHazardIds(drafts: readonly { hazardIdInFile: string | null }[], known: ReadonlySet<string>): IdMatchResult {
  const seen = new Map<string, number>();
  for (const draft of drafts) if (draft.hazardIdInFile) seen.set(draft.hazardIdInFile, (seen.get(draft.hazardIdInFile) ?? 0) + 1);
  const rows = drafts.map((draft) => {
    const id = draft.hazardIdInFile;
    if (!id) return { status: "no_id" as const, hazardId: null };
    if ((seen.get(id) ?? 0) > 1) return { status: "duplicate_id" as const, hazardId: null };
    if (!known.has(id)) return { status: "unknown_id" as const, hazardId: null };
    return { status: "matched" as const, hazardId: id };
  });
  const count = (status: IdMatchStatus) => rows.filter((r) => r.status === status).length;
  return {
    rows,
    summary: {
      rows: rows.length,
      withId: drafts.filter((d) => d.hazardIdInFile).length,
      matched: count("matched"),
      unknownId: count("unknown_id"),
      noId: count("no_id"),
      duplicateId: count("duplicate_id")
    }
  };
}

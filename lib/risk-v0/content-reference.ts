// 내용 점검(quality-content) 참고 데이터 — 라이브러리(021)를 서버에서 집계해 재해형태별 「흔한 정도」와 「중대성 하한」을 만든다.
//   · 중대성 하한 = 그 재해형태 개념들의 severity 최솟값(1~4). 업종·공정을 주면 그 개념들로, 아니면 라이브러리 전체로.
//   · 흔한 정도(prevalence) = 공정 중 그 재해형태 개념이 걸린 공정의 비율. 연결 weight 가 전부 비어 있어 공정 비율로 대신한다.
//     공정 코드를 직접 주면 그 공정 하나(걸린 재해형태는 1, 나머지 0). 업종(소분류)을 주면 그 업종의 공정들로 센다.
//   · 결과에는 우리 어휘(harm_code·harm_label)만 싣는다. 공정 코드·KRAS 분류 코드·문장은 넣지 않는다.
// 표는 RLS + service role 전용이라 서버에서만 쓴다. AI 없음.
import type { ContentReference, ContentReferenceHarm } from "@/lib/risk-v0/quality-content";
import type { HazardSuggestionReader, LibraryLinkKind } from "@/lib/risk-v0/hazard-suggest";

const PROCESS_KINDS: LibraryLinkKind[] = ["kras_process", "kras_construction_process"];

export type ContentReferenceQuery = { sclsfCd?: string; procCd?: string };

/** 라이브러리 전체를 읽을 수 없는 조회기(시험용 가짜 등)면 null — 내용 점검의 Q01·Q02 를 건너뛴다 */
export async function buildContentReference(reader: HazardSuggestionReader, query: ContentReferenceQuery = {}): Promise<ContentReference | null> {
  if (!reader.libraryHarms) return null;
  const all = await reader.libraryHarms();
  if (all.length === 0) return null;
  const byConcept = new Map(all.map((r) => [r.concept_id, r]));
  const labels = new Map<string, string>();
  for (const r of all) if (!labels.has(r.harm_code)) labels.set(r.harm_code, r.harm_label ?? r.harm_code);

  const procs = query.procCd ? [query.procCd] : query.sclsfCd && reader.industryProcesses ? await reader.industryProcesses(query.sclsfCd) : [];
  const harmsByProc = new Map<string, Set<string>>();
  const scoped = new Set<string>();
  if (procs.length) {
    for (const link of await reader.libraryLinks({ kinds: PROCESS_KINDS, refs: procs })) {
      const concept = byConcept.get(link.concept_id);
      if (!concept) continue;
      scoped.add(concept.concept_id);
      const set = harmsByProc.get(link.ref) ?? new Set<string>();
      set.add(concept.harm_code);
      harmsByProc.set(link.ref, set);
    }
  }
  const counted = harmsByProc.size;

  const floor = (rows: typeof all, code: string) => {
    const values = rows.filter((r) => r.harm_code === code && typeof r.severity === "number").map((r) => r.severity as number);
    return values.length ? Math.min(...values) : null;
  };
  const scopedRows = all.filter((r) => scoped.has(r.concept_id));
  const harms: ContentReferenceHarm[] = [...labels.entries()].map(([harmCode, label]) => ({
    harmCode,
    label,
    prevalence: counted ? [...harmsByProc.values()].filter((s) => s.has(harmCode)).length / counted : null,
    severityFloor: floor(scopedRows, harmCode) ?? floor(all, harmCode)
  }));
  return { basis: "library", harms };
}

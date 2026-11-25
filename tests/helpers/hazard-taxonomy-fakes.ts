// 위험요인 제안 시험용 가짜 — 화면용 라이브러리(021 safeclaw_hazard_library)·내부 연결표(_links)·
// 우리 가공 분류표(019)를 메모리에 두고 진짜 조회와 같은 칸으로 거른다(link_kind·ref·ref2, proc·sclsf·batch).
// 이름(공종·단위작업·세부작업)·서비스 갈래 대조와 상태·비상업 거르기는 제안 모듈이 한다(가짜는 상태로 거르지 않는다).
import type {
  HazardLibraryRow,
  HazardSuggestionReader,
  LibraryLinkFilter,
  LibraryLinkRow,
  TaxonomyFilter,
  TaxonomyRow
} from "@/lib/risk-v0/hazard-suggest";

export type FakeHazardData = {
  library?: HazardLibraryRow[];
  links?: LibraryLinkRow[];
  taxonomy?: TaxonomyRow[];
};

export function taxonomyRow(partial: Partial<TaxonomyRow> & Pick<TaxonomyRow, "id" | "hazard">): TaxonomyRow {
  return {
    batch: "phase2_construction",
    gap_key: null,
    target: {},
    sector: null,
    kras_sclsf_cd: null,
    kras_proc_cd: null,
    proc: null,
    task: null,
    risk_class: null,
    measures: [],
    legal_basis: [],
    sources: [],
    sif_refs: [],
    status: "채택",
    note: null,
    ...partial
  };
}

export function libraryRow(partial: Partial<HazardLibraryRow> & Pick<HazardLibraryRow, "concept_id" | "hazard">): HazardLibraryRow {
  return {
    origin: "domestic",
    harm_code: "FALL_HEIGHT",
    agent_code: "NONE",
    task_code: "GENERAL",
    harm_label: "떨어짐",
    agent_label: null,
    task_label: null,
    measures: [],
    hazard_group: null,
    severity: null,
    legal_basis: [],
    sources: [],
    status: "overlap_passed",
    overlap_verdict: "PASS",
    restricted: null,
    ...partial
  };
}

export function link(concept_id: string, link_kind: LibraryLinkRow["link_kind"], ref: string, ref2 = "", weight: number | null = null): LibraryLinkRow {
  return { concept_id, link_kind, ref, ref2, weight };
}

export function fakeHazardReader(data: FakeHazardData, calls: string[] = []): HazardSuggestionReader {
  return {
    async libraryLinks(filter: LibraryLinkFilter) {
      calls.push(`links:${JSON.stringify(filter)}`);
      return (data.links ?? []).filter(
        (r) => filter.kinds.includes(r.link_kind) && (filter.refs === undefined || filter.refs.includes(r.ref)) && (filter.ref2 === undefined || r.ref2 === filter.ref2)
      );
    },
    async library(conceptIds: string[]) {
      calls.push(`library:${conceptIds.length}`);
      return (data.library ?? []).filter((r) => conceptIds.includes(r.concept_id));
    },
    async taxonomy(filter: TaxonomyFilter) {
      calls.push(`tax:${JSON.stringify(filter)}`);
      return (data.taxonomy ?? []).filter(
        (r) =>
          (filter.procCd === undefined || r.kras_proc_cd === filter.procCd) &&
          (filter.sclsfCd === undefined || r.kras_sclsf_cd === filter.sclsfCd) &&
          (filter.batch === undefined || r.batch === filter.batch)
      );
    }
  };
}

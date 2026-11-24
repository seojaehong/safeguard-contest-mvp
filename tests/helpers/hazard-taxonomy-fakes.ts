// 위험요인 제안 시험용 가짜 — KRAS 표준요인·건설 요인·우리 가공 분류표(019)를 메모리에 두고
// 진짜 조회와 같은 칸으로 거른다(proc_cd·sclsf·batch). 이름(공종·단위작업·세부작업) 대조는 제안 모듈이 한다.
import type { HazardSuggestionReader, KrasConstructionFactorRow, KrasStdFactorRow, TaxonomyFilter, TaxonomyRow } from "@/lib/risk-v0/hazard-suggest";

export type FakeHazardData = {
  std?: KrasStdFactorRow[];
  construction?: KrasConstructionFactorRow[];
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

export function fakeHazardReader(data: FakeHazardData, calls: string[] = []): HazardSuggestionReader {
  return {
    async krasStdFactors(procCd) {
      calls.push(`std:${procCd}`);
      return (data.std ?? []).filter((r) => r.proc_cd === procCd);
    },
    async krasConstructionFactors(procCd) {
      calls.push(`con:${procCd}`);
      return (data.construction ?? []).filter((r) => r.proc_cd === procCd);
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

// 위험요인 제안 — 업종(소분류)·공정(proc_cd)·건설 공종/단위작업/세부작업을 받아
// KRAS 표준요인(016 kras_std_factors·kras_construction_factors)을 먼저 그대로 돌려주고,
// KRAS 에 없거나 모자란 자리(G1 공정 없는 업종·G3 표준요인 0건 공정·건설 이름·서비스 업종)는
// 우리 가공 분류표(019 safeclaw_hazard_taxonomy) 행을 함께 돌려준다.
// 표는 전부 RLS + service role 전용이라 이 모듈은 서버에서만 쓴다(브라우저 직접 조회 금지).
import type { SupabaseClient } from "@supabase/supabase-js";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-service";

export type KrasStdFactorRow = { factor_no: number; proc_cd: string; hazard: string; add_action: string | null; risk_class_nm: string | null };
export type KrasConstructionFactorRow = { proc_cd: string; ord: number; hazard: string; action: string | null };
export type TaxonomyRow = {
  id: string;
  batch: string;
  gap_key: string | null;
  target: Record<string, unknown>;
  sector: string | null;
  kras_sclsf_cd: string | null;
  kras_proc_cd: string | null;
  proc: string | null;
  task: string | null;
  hazard: string;
  risk_class: string | null;
  measures: string[];
  legal_basis: string[];
  sources: string[];
  sif_refs: string[];
  status: "채택" | "확인대기";
  note: string | null;
};
export type TaxonomyFilter = { procCd?: string; sclsfCd?: string; batch?: string };

export interface HazardSuggestionReader {
  krasStdFactors(procCd: string): Promise<KrasStdFactorRow[]>;
  krasConstructionFactors(procCd: string): Promise<KrasConstructionFactorRow[]>;
  taxonomy(filter: TaxonomyFilter): Promise<TaxonomyRow[]>;
}

export type HazardSuggestQuery = {
  sector?: string;
  /** 서비스 업종 갈래(행의 sector 표기 일부, 예 「보건」「편의점」). 서비스 행 대부분은 소분류 코드가 없다 */
  serviceArea?: string;
  sclsfCd?: string;
  procCd?: string;
  constructionType?: string;
  constructionUnit?: string;
  constructionTask?: string;
};

export type HazardSuggestion = {
  source: "kras" | "safeclaw_taxonomy";
  id: string;
  procCd: string | null;
  proc: string | null;
  task: string | null;
  hazard: string;
  riskClass: string | null;
  measures: string[];
  legalBasis: string[];
  sources: string[];
  /** KRAS = 표준, 우리 행 = 채택 | 확인대기 */
  status: "표준" | "채택" | "확인대기";
  /** 화면 배지 문구. 확인대기만 「확인 중」 */
  statusLabel: "확인 중" | null;
  /** 공백 종류(G1·G2·G2b·G3·서비스 공백). KRAS 행은 null */
  gapKind: string | null;
  /** 우리 행이 이어 둔 KRAS 표준요인(「공정/요인번호」). KRAS 행은 [] */
  krasRefs: string[];
};

export type HazardSuggestResult = {
  query: HazardSuggestQuery;
  items: HazardSuggestion[];
  /** KRAS 행과 같은 뜻이라 따로 내지 않은 우리 행 — 이 응답의 KRAS 행(krasIds) 쪽에 합쳤다. krasIds 가 비면 「새 행 아님」 표시 행 */
  mergedIntoKras: Array<{ id: string; krasIds: string[]; krasRefs: string[] }>;
  counts: { kras: number; taxonomy: number; pending: number };
};

// 적재기(scripts/kras/taxonomy_load.py)가 kras_map 을 note 끝에 「KRAS 매핑: T01319/18548, T01321:18589」로 붙인다.
// G3 행은 kras_map 이 객체(「{'id': 'T04986#538', 'proc_cd': 'T04986', 'std_factor_no': 538, …}」·「{'proc_cd': 'T04993', 'std_no': 8938, …}」)
// 이거나 요인번호만(「21596, 1277」)이다. 세 모양 모두 적재본에 있다.
const KRAS_MAP_SUFFIX = "KRAS 매핑:";
const KRAS_REF = /(T\d+)[/:#](\d+)/u;
const OBJECT_SEGMENT = /\{[^}]*\}/gu;
const SERVICE_BATCH = "phase2_service";
const CONSTRUCTION_BATCH = "phase2_construction";

function clean(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > max) throw new LedgerServiceError(400, "BAD_INPUT", `${field} 는 ${max}자 이하`);
  return text;
}

export function parseHazardSuggestQuery(source: Record<string, unknown>): HazardSuggestQuery {
  const query: HazardSuggestQuery = {
    sector: clean(source.sector, 20, "sector"),
    serviceArea: clean(source.serviceArea, 40, "serviceArea"),
    sclsfCd: clean(source.sclsfCd, 40, "sclsfCd"),
    procCd: clean(source.procCd, 40, "procCd"),
    constructionType: clean(source.constructionType, 100, "constructionType"),
    constructionUnit: clean(source.constructionUnit, 100, "constructionUnit"),
    constructionTask: clean(source.constructionTask, 100, "constructionTask")
  };
  return Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)) as HazardSuggestQuery;
}

function isService(sector: string | undefined): boolean {
  return sector === "service" || sector === "서비스" || sector === "서비스업";
}

/**
 * 서비스 배치 행은 sector 가 「보건-병원」「소매-편의점·소형 슈퍼」「공통-폭염」 같은 갈래 표기이고 소분류 코드는 대부분 비어 있다.
 * 「공통-」 행은 늘 넣고, 소분류나 갈래를 주면 그것으로 좁힌다. 둘 다 없으면 서비스 배치 전부.
 */
function matchesService(row: TaxonomyRow, query: HazardSuggestQuery): boolean {
  const sector = row.sector ?? "";
  if (sector.startsWith("공통")) return true;
  if (!query.sclsfCd && !query.serviceArea) return true;
  return (Boolean(query.sclsfCd) && row.kras_sclsf_cd === query.sclsfCd) || (Boolean(query.serviceArea) && sector.includes(query.serviceArea!));
}

function parentUnitProcCd(row: TaxonomyRow): string | null {
  const parent = typeof row.target?.parent_unit === "string" ? row.target.parent_unit : "";
  return />\s*(T\d+)/u.exec(parent)?.[1] ?? null;
}

// 건설 target 은 「2. 철근콘크리트 공사」「2.2 작업발판 일체형 거푸집 작업(갱폼 등)」처럼 번호가 붙은 이름이다.
// 번호째 이름, 번호 뗀 이름, 번호만(「2.2」) 어느 쪽으로 와도 같은 칸으로 본다.
const NUMBER_PREFIX = /^(\d+(?:\.\d+)*)\.?\s*/u;
function sameConstructionName(stored: unknown, want: string): boolean {
  const text = String(stored ?? "").trim().replace(/\s+/gu, " ");
  const input = want.trim().replace(/\s+/gu, " ");
  if (!text) return false;
  if (text === input) return true;
  const storedNo = NUMBER_PREFIX.exec(text)?.[1];
  const storedName = text.replace(NUMBER_PREFIX, "");
  const inputNo = NUMBER_PREFIX.exec(input)?.[1];
  const inputName = input.replace(NUMBER_PREFIX, "");
  if (inputName) return storedName === inputName && (!inputNo || !storedNo || inputNo === storedNo);
  return Boolean(inputNo) && inputNo === storedNo;
}

function matchesConstruction(row: TaxonomyRow, query: HazardSuggestQuery): boolean {
  const target = row.target ?? {};
  const pairs: Array<[string, string | undefined]> = [
    ["공종", query.constructionType],
    ["단위작업", query.constructionUnit],
    ["세부작업", query.constructionTask]
  ];
  return pairs.every(([key, want]) => want === undefined || sameConstructionName(target[key], want));
}

/** 「공정/요인번호」(공정을 모르면 요인번호만) 목록 */
function krasRefsOf(note: string): string[] {
  const at = note.lastIndexOf(KRAS_MAP_SUFFIX);
  if (at < 0) return [];
  const text = note.slice(at + KRAS_MAP_SUFFIX.length);
  const refs: string[] = [];
  for (const segment of text.match(OBJECT_SEGMENT) ?? []) {
    const byId = /(T\d+)#(\d+)/u.exec(segment);
    const proc = /'proc_cd':\s*'(T\d+)'/u.exec(segment)?.[1] ?? byId?.[1];
    const no = /'std(?:_factor)?_no':\s*(\d+)/u.exec(segment)?.[1] ?? byId?.[2];
    if (no) refs.push(proc ? `${proc}/${no}` : no);
  }
  for (const token of text.replace(OBJECT_SEGMENT, " ").split(/[,\s]+/u)) {
    const m = new RegExp(`^${KRAS_REF.source}$`, "u").exec(token);
    if (m) refs.push(`${m[1]}/${m[2]}`);
    else if (/^\d+$/u.test(token)) refs.push(token);
  }
  return [...new Set(refs)];
}

const factorNoOf = (ref: string) => ref.split("/").pop() ?? ref;

/** KRAS 행을 이어 붙인 행인가 — 원래 note 가 「KRAS 매핑」으로 시작한다(빈 자리를 채우다 KRAS 이웃을 적어 둔 행은 아니다). */
function isMappingRow(note: string): boolean {
  return note.trimStart().startsWith("KRAS 매핑");
}

function gapKindOf(row: TaxonomyRow): string | null {
  const kind = typeof row.target?.kind === "string" ? row.target.kind : null;
  return kind ?? (row.gap_key ? row.gap_key.split("|")[0] : null);
}

function fromTaxonomy(row: TaxonomyRow): HazardSuggestion {
  return {
    source: "safeclaw_taxonomy",
    id: row.id,
    procCd: row.kras_proc_cd,
    proc: row.proc,
    task: row.task,
    hazard: row.hazard,
    riskClass: row.risk_class,
    measures: [...(row.measures ?? [])],
    legalBasis: [...(row.legal_basis ?? [])],
    sources: [...(row.sources ?? [])],
    status: row.status,
    statusLabel: row.status === "확인대기" ? "확인 중" : null,
    gapKind: gapKindOf(row),
    krasRefs: krasRefsOf(row.note ?? "")
  };
}

function kras(base: { id: string; procCd: string; hazard: string; measure: string | null; riskClass: string | null }): HazardSuggestion {
  return {
    source: "kras",
    id: base.id,
    procCd: base.procCd,
    proc: null,
    task: null,
    hazard: base.hazard,
    riskClass: base.riskClass,
    measures: base.measure ? [base.measure] : [],
    legalBasis: [],
    sources: [],
    status: "표준",
    statusLabel: null,
    gapKind: null,
    krasRefs: []
  };
}

/**
 * 순수 병합 — KRAS 행은 순서·내용 그대로 앞에, 우리 행은 채택 → 확인대기, 같은 상태 안에서는 id 순.
 * KRAS 매핑 행(note 가 「KRAS 매핑」으로 시작)은 이어 둔 KRAS 요인이 이 응답에 이미 있으면 따로 내지 않는다.
 * 「새 행 아님」이라 적힌 매핑 행은 늘 내지 않는다(적재 때 병합 지시). KRAS 0건 공정(G3)에 형제 공정 요인을
 * 이어 둔 매핑 행은 그 KRAS 요인이 이 응답에 없으므로 그대로 나온다.
 */
export function mergeHazardSuggestions(krasItems: HazardSuggestion[], taxonomyRows: TaxonomyRow[]): Pick<HazardSuggestResult, "items" | "mergedIntoKras"> {
  const factorIds = new Map<string, string>();
  for (const item of krasItems) {
    const m = /^kras:std:(\d+)$/u.exec(item.id);
    if (m && item.procCd) factorIds.set(m[1], item.id);
  }
  const seen = new Set<string>();
  const mergedIntoKras: HazardSuggestResult["mergedIntoKras"] = [];
  const ours: TaxonomyRow[] = [];
  for (const row of taxonomyRows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const note = row.note ?? "";
    if (isMappingRow(note)) {
      const krasIds = [...new Set(krasRefsOf(note).map((ref) => factorIds.get(factorNoOf(ref))).filter((id): id is string => Boolean(id)))];
      if (krasIds.length > 0 || note.includes("새 행 아님")) {
        mergedIntoKras.push({ id: row.id, krasIds, krasRefs: krasRefsOf(note) });
        continue;
      }
    }
    ours.push(row);
  }
  ours.sort((a, b) => (a.status === b.status ? a.id.localeCompare(b.id) : a.status === "채택" ? -1 : 1));
  return { items: [...krasItems, ...ours.map(fromTaxonomy)], mergedIntoKras };
}

export async function suggestHazards(reader: HazardSuggestionReader, query: HazardSuggestQuery): Promise<HazardSuggestResult> {
  const { procCd, sclsfCd } = query;
  const hasConstruction = Boolean(query.constructionType || query.constructionUnit || query.constructionTask);
  const service = isService(query.sector);
  if (!procCd && !sclsfCd && !hasConstruction && !service) {
    throw new LedgerServiceError(400, "BAD_INPUT", "업종(sclsfCd)·공정(procCd)·건설 공종/단위작업/세부작업·서비스 업종 중 하나는 있어야 합니다");
  }

  const [std, con, byProc, bySclsf, constructionBatch, serviceBatch] = await Promise.all([
    procCd ? reader.krasStdFactors(procCd) : Promise.resolve([]),
    procCd ? reader.krasConstructionFactors(procCd) : Promise.resolve([]),
    procCd ? reader.taxonomy({ procCd }) : Promise.resolve([]),
    sclsfCd ? reader.taxonomy({ sclsfCd }) : Promise.resolve([]),
    // 건설 세부작업 행 일부는 proc_cd 칸이 비고 parent_unit 에만 「P00252 철골 작업 > T01222 인양, 조립」으로 공정 코드가 있다.
    hasConstruction || procCd ? reader.taxonomy({ batch: CONSTRUCTION_BATCH }) : Promise.resolve([]),
    service ? reader.taxonomy({ batch: SERVICE_BATCH }) : Promise.resolve([])
  ]);

  const krasItems = [
    ...std.map((r) => kras({ id: `kras:std:${r.factor_no}`, procCd: r.proc_cd, hazard: r.hazard, measure: r.add_action, riskClass: r.risk_class_nm })),
    ...con.map((r) => kras({ id: `kras:con:${r.proc_cd}:${r.ord}`, procCd: r.proc_cd, hazard: r.hazard, measure: r.action, riskClass: null }))
  ];

  const candidates = [
    ...byProc,
    // 업종 행은 공정 없는 행(G1)이나 같은 공정 행만 — 다른 공정 행은 그 공정을 고를 때 나온다.
    ...bySclsf.filter((r) => !procCd || !r.kras_proc_cd || r.kras_proc_cd === procCd),
    ...(hasConstruction ? constructionBatch.filter((r) => matchesConstruction(r, query)) : []),
    ...(procCd ? constructionBatch.filter((r) => !r.kras_proc_cd && parentUnitProcCd(r) === procCd) : []),
    ...serviceBatch.filter((r) => matchesService(r, query))
  ];
  const merged = mergeHazardSuggestions(krasItems, candidates);
  const taxonomyItems = merged.items.filter((i) => i.source === "safeclaw_taxonomy");
  return {
    query,
    ...merged,
    counts: { kras: krasItems.length, taxonomy: taxonomyItems.length, pending: taxonomyItems.filter((i) => i.status === "확인대기").length }
  };
}

const TAXONOMY_COLUMNS = "id,batch,gap_key,target,sector,kras_sclsf_cd,kras_proc_cd,proc,task,hazard,risk_class,measures,legal_basis,sources,sif_refs,status,note";

/** service role 클라이언트 전용 조회기. */
export function supabaseHazardSuggestionReader(typed: SupabaseClient): HazardSuggestionReader {
  const client = typed as unknown as SupabaseClient;
  async function rows<T>(promise: PromiseLike<{ data: unknown; error: { message: string } | null }>, table: string): Promise<T[]> {
    const { data, error } = await promise;
    if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
    return (data ?? []) as T[];
  }
  return {
    krasStdFactors: (procCd) =>
      rows<KrasStdFactorRow>(client.from("kras_std_factors").select("factor_no,proc_cd,hazard,add_action,risk_class_nm").eq("proc_cd", procCd).order("factor_no"), "kras_std_factors"),
    krasConstructionFactors: (procCd) =>
      rows<KrasConstructionFactorRow>(client.from("kras_construction_factors").select("proc_cd,ord,hazard,action").eq("proc_cd", procCd).order("ord"), "kras_construction_factors"),
    taxonomy: (filter) => {
      let q = client.from("safeclaw_hazard_taxonomy").select(TAXONOMY_COLUMNS);
      if (filter.procCd !== undefined) q = q.eq("kras_proc_cd", filter.procCd);
      if (filter.sclsfCd !== undefined) q = q.eq("kras_sclsf_cd", filter.sclsfCd);
      if (filter.batch !== undefined) q = q.eq("batch", filter.batch);
      return rows<TaxonomyRow>(q.order("id").limit(1000), "safeclaw_hazard_taxonomy");
    }
  };
}

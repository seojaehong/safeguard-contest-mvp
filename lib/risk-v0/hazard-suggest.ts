// 위험요인 제안 — 업종(소분류)·공정(proc_cd)·건설 공종/단위작업/세부작업·서비스 업종을 받아
// 내부 연결표(021 safeclaw_hazard_library_links)로 위험 개념(concept_id)에 잇고
// 화면용 라이브러리(021 safeclaw_hazard_library) 행을 돌려준다.
//  · 공정 코드는 kras_process·kras_construction_process 연결(ref = 공정)로 바로 잇는다.
//  · 업종·건설 이름·서비스 입력은 우리 가공 분류표(019 safeclaw_hazard_taxonomy) 행을 고른 뒤 taxonomy 연결로 잇는다.
//  · 응답에는 KRAS 원문 문장과 KRAS 코드(공정 코드·요인 번호)를 싣지 않는다. 출처는 라이브러리의 sources·legal_basis 만.
//  · 라이브러리가 흡수하지 않은(연결이 하나도 없는) 분류표 확인대기 행만 「확인 중」으로 뒤에 붙인다.
// 표는 전부 RLS + service role 전용이라 이 모듈은 서버에서만 쓴다(브라우저 직접 조회 금지).
import { krasIndustryDefinition, type IndustryRow, type ProcessRow, type ReadFirstTimeIndustry } from "@/lib/risk-v0/first-time/industries";
import { processIndustryCode } from "@/lib/risk-v0/first-time/industry-borrow";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import { keywordFilter } from "@/lib/risk-v0/first-time/custom-job";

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

export type LibraryStatus = "draft" | "overlap_passed" | "law_verified" | "field_verified" | "published" | "retired";
export type HazardLibraryRow = {
  concept_id: string;
  origin: string;
  harm_code: string;
  agent_code: string;
  task_code: string;
  harm_label: string | null;
  agent_label: string | null;
  task_label: string | null;
  hazard: string;
  measures: string[];
  hazard_group: string | null;
  severity: number | null;
  legal_basis: unknown[];
  sources: unknown[];
  status: LibraryStatus;
  overlap_verdict: string | null;
  restricted: "noncommercial" | null;
  /** 021 행 판(문장이 바뀌면 오른다). 초안 재현 기록용 */
  version?: number | null;
};
export type LibraryLinkKind = "kras_std_factor" | "kras_construction_factor" | "kras_process" | "kras_construction_process" | "taxonomy" | "sif_api" | "foreign";
export type LibraryLinkRow = { concept_id: string; link_kind: LibraryLinkKind; ref: string; ref2: string; weight: number | null };
/** kinds 중 하나이고, refs 를 주면 ref 가 그 안에, ref2 를 주면 ref2 가 같은 연결 */
export type LibraryLinkFilter = { kinds: LibraryLinkKind[]; refs?: string[]; ref2?: string };

/** 내용 점검 집계용 — 라이브러리 개념의 재해형태·중대성만 */
export type LibraryHarmRow = Pick<HazardLibraryRow, "concept_id" | "harm_code" | "harm_label" | "severity">;

export interface HazardSuggestionReader {
  firstTimeByProcess?(procCds: string[], defaults: HazardSuggestDefaults): Promise<Map<string, HazardSuggestion[]>>;
  firstTimeKeywordCandidates?(name: string): Promise<Array<{ concept: string; hazard: string }>>;
  libraryLinks(filter: LibraryLinkFilter): Promise<LibraryLinkRow[]>;
  library(conceptIds: string[]): Promise<HazardLibraryRow[]>;
  taxonomy(filter: TaxonomyFilter): Promise<TaxonomyRow[]>;
  /** 화면에 내는 검증 단계의 라이브러리 전체(재해형태·중대성만). 없으면 내용 점검의 Q01·Q02 를 건너뛴다(content-reference) */
  libraryHarms?(): Promise<LibraryHarmRow[]>;
  /** 업종(소분류) → 공정 코드 목록(KRAS 공정 표). 집계에만 쓰고 응답에 싣지 않는다 */
  industryProcesses?(sclsfCd: string): Promise<string[]>;
  firstTimeIndustry?: ReadFirstTimeIndustry;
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
  /** true 면 비상업 자료(restricted = noncommercial) 행을 뺀다. 요청은 제외를 더할 수만 있고, 서버 기본값(제외)을 풀지 못한다 */
  excludeNoncommercial?: boolean;
};

/** 확인된 조문. 분류표 확인대기 행은 글 한 줄이라 title 만 채운다 */
export type LegalBasisRef = { law?: string | null; article?: string | null; paragraph?: string | null; item?: string | null; title?: string | null; url?: string | null };
/** 출처. 분류표 확인대기 행은 kind = "text" 에 글 한 줄 */
export type SourceRef = { kind: string; id?: string | null; title?: string | null; publisher?: string | null; license?: string | null; url?: string | null; jurisdiction?: string | null };
export type CodeLabel = { code: string; label: string | null };

export type HazardSuggestion = {
  source: "library" | "safeclaw_taxonomy";
  /** 라이브러리 = concept_id, 분류표 = 우리 행 id */
  id: string;
  hazard: string;
  measures: string[];
  harm: CodeLabel | null;
  agent: CodeLabel | null;
  task: CodeLabel | null;
  hazardGroup: string | null;
  /** 우리 기준 중대성 힌트(1~4). 현장 평가가 우선 */
  severity: number | null;
  legalBasis: LegalBasisRef[];
  sources: SourceRef[];
  /** 라이브러리 검증 단계, 분류표 행은 확인대기 */
  status: Exclude<LibraryStatus, "draft" | "retired"> | "확인대기";
  /** 화면 배지 문구. 확인대기만 「확인 중」 */
  statusLabel: "확인 중" | null;
  /** 근거에 비상업 자료가 들어간 행 */
  restricted: "noncommercial" | null;
  /** 이 입력에 걸린 연결 weight 중 최댓값(없으면 null) */
  weight: number | null;
  /** 라이브러리 행 판(분류표 확인대기 행은 없음) */
  libraryVersion?: number | null;
};

export type HazardSuggestResult = {
  items: HazardSuggestion[];
  counts: { library: number; pending: number; excludedRestricted: number };
};

export type HazardSuggestDefaults = { excludeNoncommercial?: boolean };

/** 화면에 내는 검증 단계 — draft·retired 는 내지 않는다 */
export const VISIBLE_LIBRARY_STATUSES: ReadonlyArray<LibraryStatus> = ["overlap_passed", "law_verified", "field_verified", "published"];
const SERVICE_BATCH = "phase2_service";
const CONSTRUCTION_BATCH = "phase2_construction";
const PROCESS_LINKS: LibraryLinkKind[] = ["kras_process", "kras_construction_process", "kras_construction_factor"];

function clean(value: unknown, max: number, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > max) throw new LedgerServiceError(400, "BAD_INPUT", `${field} 는 ${max}자 이하`);
  return text;
}

function flag(value: unknown): boolean | undefined {
  const text = clean(value, 10, "flag")?.toLowerCase();
  if (text === undefined) return undefined;
  if (text === "true" || text === "1") return true;
  if (text === "false" || text === "0") return false;
  throw new LedgerServiceError(400, "BAD_INPUT", "excludeNoncommercial 는 true 또는 false");
}

export function parseHazardSuggestQuery(source: Record<string, unknown>): HazardSuggestQuery {
  const query: HazardSuggestQuery = {
    sector: clean(source.sector, 20, "sector"),
    serviceArea: clean(source.serviceArea, 40, "serviceArea"),
    sclsfCd: clean(source.sclsfCd, 40, "sclsfCd"),
    procCd: clean(source.procCd, 40, "procCd"),
    constructionType: clean(source.constructionType, 100, "constructionType"),
    constructionUnit: clean(source.constructionUnit, 100, "constructionUnit"),
    constructionTask: clean(source.constructionTask, 100, "constructionTask"),
    excludeNoncommercial: flag(source.excludeNoncommercial)
  };
  return Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined)) as HazardSuggestQuery;
}

/** env 기본값 — 비상업 행은 기본으로 뺀다(상용 제품). SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL 이 정확히 "false" 일 때만(내부 검토용) 포함한다 */
export function hazardSuggestDefaultsFromEnv(env: Record<string, string | undefined>): HazardSuggestDefaults {
  return { excludeNoncommercial: env.SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL !== "false" };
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

/** KRAS 원문을 이어 붙인 행 — 원래 note 가 「KRAS 매핑」으로 시작한다. 흡수 여부와 관계없이 화면에 내지 않는다 */
function isMappingRow(row: TaxonomyRow): boolean {
  return (row.note ?? "").trimStart().startsWith("KRAS 매핑");
}

// 분류표 글 칸에 KRAS 코드·이름이 섞인 줄은 내지 않는다(예 「KRAS T001/101 참고」)
const KRAS_TEXT = /KRAS|\bT\d{4,}\b/iu;
const plainLines = (values: string[] | null | undefined) => (values ?? []).filter((v) => typeof v === "string" && v.trim() && !KRAS_TEXT.test(v));

function obj(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
const strOrNull = (value: unknown): string | null => (typeof value === "string" ? value : value === null || value === undefined ? null : String(value));

/** 조문 — 화면에 쓰는 칸만(verified_at 등 내부 칸은 뺀다) */
function legalBasisOf(value: unknown): LegalBasisRef {
  const v = obj(value);
  return { law: strOrNull(v.law), article: strOrNull(v.article), paragraph: strOrNull(v.paragraph), item: strOrNull(v.item), title: strOrNull(v.title), url: strOrNull(v.url) };
}

/** 출처 — 화면에 쓰는 칸만(note·retrieved_at 등 내부 메모는 뺀다) */
function sourceOf(value: unknown): SourceRef {
  const v = obj(value);
  return {
    kind: strOrNull(v.kind) ?? "unknown",
    id: strOrNull(v.id),
    title: strOrNull(v.title),
    publisher: strOrNull(v.publisher),
    license: strOrNull(v.license),
    url: strOrNull(v.url),
    jurisdiction: strOrNull(v.jurisdiction)
  };
}

function fromLibrary(row: HazardLibraryRow, weight: number | null): HazardSuggestion {
  return {
    source: "library",
    id: row.concept_id,
    hazard: row.hazard,
    measures: [...(row.measures ?? [])],
    harm: { code: row.harm_code, label: row.harm_label },
    agent: { code: row.agent_code, label: row.agent_label },
    task: { code: row.task_code, label: row.task_label },
    hazardGroup: row.hazard_group,
    severity: row.severity,
    legalBasis: (Array.isArray(row.legal_basis) ? row.legal_basis : []).map(legalBasisOf),
    sources: (Array.isArray(row.sources) ? row.sources : []).map(sourceOf),
    status: row.status as HazardSuggestion["status"],
    statusLabel: null,
    restricted: row.restricted ?? null,
    weight,
    ...(row.version != null ? { libraryVersion: row.version } : {})
  };
}

function fromPendingTaxonomy(row: TaxonomyRow): HazardSuggestion {
  return {
    source: "safeclaw_taxonomy",
    id: row.id,
    hazard: row.hazard,
    measures: plainLines(row.measures),
    harm: null,
    agent: null,
    task: null,
    hazardGroup: null,
    severity: null,
    legalBasis: plainLines(row.legal_basis).map((title) => ({ title })),
    sources: plainLines(row.sources).map((title) => ({ kind: "text", title })),
    status: "확인대기",
    statusLabel: "확인 중",
    restricted: null,
    weight: null
  };
}

type Score = { weight: number | null; linkCount: number };

/** 개념별 점수 — 걸린 연결 weight 최댓값(값 없으면 null)과 걸린 연결 수 */
function scoreLinks(links: LibraryLinkRow[]): Map<string, Score> {
  const scores = new Map<string, Score>();
  const seen = new Set<string>();
  for (const l of links) {
    const key = `${l.concept_id}|${l.link_kind}|${l.ref}|${l.ref2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const s = scores.get(l.concept_id) ?? { weight: null, linkCount: 0 };
    s.linkCount += 1;
    if (typeof l.weight === "number") s.weight = s.weight === null ? l.weight : Math.max(s.weight, l.weight);
    scores.set(l.concept_id, s);
  }
  return scores;
}

const desc = (a: number | null, b: number | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : b - a);

/**
 * 순수 병합 — 라이브러리 행(표시 단계만, 비상업 거르기 선택)을 weight → severity → 걸린 연결 수 → concept_id 순으로,
 * 그 뒤에 흡수 안 된(연결이 하나도 없는) 분류표 확인대기 행을 id 순으로. 같은 개념·같은 행은 한 번만.
 */
export function mergeHazardSuggestions(
  libraryRows: HazardLibraryRow[],
  links: LibraryLinkRow[],
  taxonomyCandidates: TaxonomyRow[],
  options: { excludeNoncommercial?: boolean } = {}
): HazardSuggestResult {
  const scores = scoreLinks(links);
  const absorbed = new Set(links.filter((l) => l.link_kind === "taxonomy").map((l) => l.ref));
  const byConcept = new Map<string, HazardLibraryRow>();
  let excludedRestricted = 0;
  for (const row of libraryRows) {
    if (byConcept.has(row.concept_id) || !scores.has(row.concept_id)) continue;
    if (!VISIBLE_LIBRARY_STATUSES.includes(row.status)) continue;
    if (options.excludeNoncommercial && row.restricted === "noncommercial") {
      excludedRestricted += 1;
      continue;
    }
    byConcept.set(row.concept_id, row);
  }
  const library = [...byConcept.values()]
    .map((row) => ({ row, score: scores.get(row.concept_id)! }))
    .sort(
      (a, b) =>
        desc(a.score.weight, b.score.weight) ||
        desc(a.row.severity, b.row.severity) ||
        b.score.linkCount - a.score.linkCount ||
        a.row.concept_id.localeCompare(b.row.concept_id)
    )
    .map(({ row, score }) => fromLibrary(row, score.weight));

  const pendingSeen = new Set<string>();
  const pending = taxonomyCandidates
    .filter((row) => {
      if (pendingSeen.has(row.id)) return false;
      pendingSeen.add(row.id);
      return row.status === "확인대기" && !absorbed.has(row.id) && !isMappingRow(row);
    })
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(fromPendingTaxonomy);

  return { items: [...library, ...pending], counts: { library: library.length, pending: pending.length, excludedRestricted } };
}

export function createFirstTimeSuggest(reader: HazardSuggestionReader, defaults: HazardSuggestDefaults = {}) {
  let constructionBatch: Promise<TaxonomyRow[]> | undefined;
  const readConstruction = () => constructionBatch ??= reader.taxonomy({ batch: CONSTRUCTION_BATCH });
  const suggest = async (procCd: string) => (await suggestHazards(reader, { procCd }, defaults, readConstruction)).items;
  return Object.assign(suggest, {
    batch: reader.firstTimeByProcess && ((procCds: string[]) => reader.firstTimeByProcess!(procCds, defaults))
  });
}

export async function suggestHazards(
  reader: HazardSuggestionReader,
  query: HazardSuggestQuery,
  defaults: HazardSuggestDefaults = {},
  readConstruction = () => reader.taxonomy({ batch: CONSTRUCTION_BATCH })
): Promise<HazardSuggestResult> {
  const { procCd, sclsfCd } = query;
  const hasConstruction = Boolean(query.constructionType || query.constructionUnit || query.constructionTask);
  const service = isService(query.sector);
  if (!procCd && !sclsfCd && !hasConstruction && !service) {
    throw new LedgerServiceError(400, "BAD_INPUT", "업종(sclsfCd)·공정(procCd)·건설 공종/단위작업/세부작업·서비스 업종 중 하나는 있어야 합니다");
  }

  const [byProcess, byFactor, byProc, bySclsf, constructionBatch, serviceBatch] = await Promise.all([
    procCd ? reader.libraryLinks({ kinds: PROCESS_LINKS, refs: [procCd] }) : Promise.resolve([]),
    procCd ? reader.libraryLinks({ kinds: ["kras_std_factor"], ref2: procCd }) : Promise.resolve([]),
    procCd ? reader.taxonomy({ procCd }) : Promise.resolve([]),
    sclsfCd ? reader.taxonomy({ sclsfCd }) : Promise.resolve([]),
    // 건설 세부작업 행 일부는 proc_cd 칸이 비고 parent_unit 에만 「P00252 철골 작업 > T01222 인양, 조립」으로 공정 코드가 있다.
    hasConstruction || procCd ? readConstruction() : Promise.resolve([]),
    service ? reader.taxonomy({ batch: SERVICE_BATCH }) : Promise.resolve([])
  ]);

  const candidates = [
    ...byProc,
    // 업종 행은 공정 없는 행(G1)이나 같은 공정 행만 — 다른 공정 행은 그 공정을 고를 때 나온다.
    ...bySclsf.filter((r) => !procCd || !r.kras_proc_cd || r.kras_proc_cd === procCd),
    ...(hasConstruction ? constructionBatch.filter((r) => matchesConstruction(r, query)) : []),
    ...(procCd ? constructionBatch.filter((r) => !r.kras_proc_cd && parentUnitProcCd(r) === procCd) : []),
    ...serviceBatch.filter((r) => matchesService(r, query))
  ];
  const taxonomyIds = [...new Set(candidates.map((r) => r.id))];
  const byTaxonomy = taxonomyIds.length > 0 ? await reader.libraryLinks({ kinds: ["taxonomy"], refs: taxonomyIds }) : [];
  const links = [...byProcess, ...byFactor, ...byTaxonomy];
  const conceptIds = [...new Set(links.map((l) => l.concept_id))];
  const libraryRows = conceptIds.length > 0 ? await reader.library(conceptIds) : [];
  // 서버가 「제외 안 함(false)」을 명시하지 않으면 뺀다. 요청 값은 제외를 더할 수만 있다(요청 false 로 서버 제외를 풀지 못함).
  const excludeNoncommercial = defaults.excludeNoncommercial !== false || query.excludeNoncommercial === true;
  return mergeHazardSuggestions(libraryRows, links, candidates, { excludeNoncommercial });
}

const TAXONOMY_COLUMNS = "id,batch,gap_key,target,sector,kras_sclsf_cd,kras_proc_cd,proc,task,hazard,risk_class,measures,legal_basis,sources,sif_refs,status,note";
const LIBRARY_COLUMNS =
  "concept_id,origin,harm_code,agent_code,task_code,harm_label,agent_label,task_label,hazard,measures,hazard_group,severity,legal_basis,sources,status,overlap_verdict,restricted,version";
const LINK_COLUMNS = "concept_id,link_kind,ref,ref2,weight";
const IN_CHUNK = 200;
const PAGE = 1000;
const TAXONOMY_LIMIT = 1000;
const MAX_BATCH_URL_BYTES = 6000;

function inList(values: Iterable<string>): string {
  // Only quote reserved characters, whitespace and empty values in PostgREST lists.
  const quote = (value: string) => !value || /[,():"\\\s]/u.test(value)
    ? `"${value.replace(/["\\]/gu, "\\$&")}"` : value;
  return `in.(${Array.from(values, quote).join(",")})`;
}

function chunks<T>(values: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/** service role 클라이언트 전용 조회기. */
export function supabaseHazardSuggestionReader(typed: SupabaseClient): HazardSuggestionReader {
  const client = typed as unknown as SupabaseClient;
  async function rows<T>(promise: PromiseLike<{ data: unknown; error: { message: string } | null }>, table: string): Promise<T[]> {
    const { data, error } = await promise;
    if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
    return (data ?? []) as T[];
  }
  async function pages<T>(table: string, query: (from: number) => PromiseLike<{
    data: unknown; error: { message: string } | null; count?: number | null
  }>): Promise<T[]> {
    const result: T[] = [];
    let total: number | null = null;
    for (;;) {
      const { data, error, count } = await query(result.length);
      if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
      const page = (data ?? []) as T[];
      result.push(...page);
      // 「*」 총수는 SDK 가 NaN 으로 준다 — 0 이상 유한 정수만 총수로 믿는다(PR G 2차 비평)
      if (typeof count === "number" && Number.isInteger(count) && count >= 0) total ??= count;
      if (total === null ? page.length < PAGE : result.length >= total) return result;
      if (!page.length) throw new Error(`${table} 조회 실패: 총 행 수에 도달하기 전에 빈 페이지`);
    }
  }
  function batchPages<T>(
    table: string, columns: string, order: string, filters: Record<string, string>,
    key: string, alternatives: string[]
  ): Promise<T[]> {
    const source = client.from(table);
    const params = source.url.searchParams;
    for (const [name, value] of Object.entries(filters)) params.set(name, value);
    params.set("select", columns);
    params.set("order", `${order}.asc`);
    params.set("limit", String(PAGE));
    // Reserve the widest offset so every continuation keeps the same filter.
    params.set("offset", String(Number.MAX_SAFE_INTEGER));
    for (const value of alternatives) {
      params.set(key, value);
      if (Buffer.byteLength(source.url.href) <= MAX_BATCH_URL_BYTES) break;
      params.delete(key);
    }
    if (Buffer.byteLength(source.url.href) > MAX_BATCH_URL_BYTES) throw new Error(`${table} 조회 실패: URL 길이 초과`);
    return pages<T>(table, from => {
      params.set("offset", String(from));
      return source.select(columns, from === 0 ? { count: "exact" } : {});
    });
  }
  // 한 번에 최대 1000행이라 id 순으로 끝까지 넘겨 읽는다
  async function allLinks(filter: LibraryLinkFilter, refs?: string[]): Promise<LibraryLinkRow[]> {
    const out: LibraryLinkRow[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = client.from("safeclaw_hazard_library_links").select(LINK_COLUMNS).in("link_kind", filter.kinds);
      if (refs !== undefined) q = q.in("ref", refs);
      if (filter.ref2 !== undefined) q = q.eq("ref2", filter.ref2);
      const page = await rows<LibraryLinkRow>(q.order("id").range(from, from + PAGE - 1), "safeclaw_hazard_library_links");
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }
  return {
    firstTimeByProcess: async (procCds, defaults) => {
      const groups = new Map<string, { directCount: number; taxonomy: TaxonomyRow[]; links: LibraryLinkRow[] }>(
        procCds.map(code => [code, { directCount: 0, taxonomy: [], links: [] }])
      );
      const suggestions = new Map<string, HazardSuggestion[]>();
      if (!groups.size) return suggestions;
      const codes = inList(groups.keys());
      const taxonomyTable = "safeclaw_hazard_taxonomy";
      const candidates = await batchPages<TaxonomyRow>(taxonomyTable, TAXONOMY_COLUMNS, "id", {},
        "or", [`(kras_proc_cd.${codes},batch.eq.${CONSTRUCTION_BATCH})`]);
      const taxonomyProc = new Map<string, string>();
      let constructionCount = 0;
      for (const row of candidates) {
        // The legacy batch limit counts all construction rows before matching parent_unit.
        const construction = row.batch === CONSTRUCTION_BATCH && ++constructionCount <= TAXONOMY_LIMIT;
        const proc = row.kras_proc_cd || (construction ? parentUnitProcCd(row) : null);
        if (!proc) continue;
        const group = groups.get(proc);
        if (!group || (row.kras_proc_cd && ++group.directCount > TAXONOMY_LIMIT)) continue;
        group.taxonomy.push(row);
        taxonomyProc.set(row.id, proc);
      }

      // For large ID sets, narrow by kind/status and match IDs locally to keep the GET URL bounded.
      const refs = inList([...groups.keys(), ...taxonomyProc.keys()]);
      const linkTable = "safeclaw_hazard_library_links";
      const links = await batchPages<LibraryLinkRow>(linkTable, LINK_COLUMNS, "id",
        { link_kind: inList([...PROCESS_LINKS, "kras_std_factor", "taxonomy"]) },
        "or", [`(ref.${refs},ref2.${codes})`, `(ref.${codes},ref2.${codes},link_kind.eq.taxonomy)`]);
      const conceptIds = new Set<string>();
      for (const link of links) {
        const proc = link.link_kind === "taxonomy" ? taxonomyProc.get(link.ref)
          : link.link_kind === "kras_std_factor" ? link.ref2 : link.ref;
        const group = proc && groups.get(proc);
        if (!group) continue;
        group.links.push(link);
        conceptIds.add(link.concept_id);
      }
      const libraryTable = "safeclaw_hazard_library";
      const library = conceptIds.size ? await batchPages<HazardLibraryRow>(libraryTable, LIBRARY_COLUMNS, "concept_id",
        { status: inList(VISIBLE_LIBRARY_STATUSES) }, "concept_id", [inList(conceptIds)]) : [];
      const byId = new Map(library.map(row => [row.concept_id, row]));
      for (const [proc, group] of groups) {
        const ids = new Set(group.links.map(link => link.concept_id));
        const rows = Array.from(ids, id => byId.get(id)).filter(row => row !== undefined);
        suggestions.set(proc, mergeHazardSuggestions(rows, group.links, group.taxonomy, {
          excludeNoncommercial: defaults.excludeNoncommercial !== false
        }).items);
      }
      return suggestions;
    },
    firstTimeKeywordCandidates: async (name) => {
      const filter = keywordFilter(name);
      if (!filter) return [];
      const candidates = await rows<{ concept_id: string; hazard: string }>(
        client.from("safeclaw_hazard_library").select("concept_id,hazard")
          .in("status", [...VISIBLE_LIBRARY_STATUSES]).is("restricted", null)
          .or(filter).order("concept_id").limit(5),
        "safeclaw_hazard_library"
      );
      return candidates.map((row) => ({ concept: row.concept_id, hazard: row.hazard }));
    },
    libraryLinks: async (filter) => {
      if (filter.refs === undefined) return allLinks(filter);
      const parts = await Promise.all(chunks(filter.refs, IN_CHUNK).map((refs) => allLinks(filter, refs)));
      return parts.flat();
    },
    library: async (conceptIds) => {
      const parts = await Promise.all(
        chunks(conceptIds, IN_CHUNK).map((ids) =>
          rows<HazardLibraryRow>(
            client.from("safeclaw_hazard_library").select(LIBRARY_COLUMNS).in("concept_id", ids).in("status", [...VISIBLE_LIBRARY_STATUSES]),
            "safeclaw_hazard_library"
          )
        )
      );
      return parts.flat();
    },
    libraryHarms: async () => {
      const out: LibraryHarmRow[] = [];
      for (let from = 0; ; from += PAGE) {
        // The SDK otherwise attempts four reads. Retry a transient failure once per page.
        const readPage = () => client.from("safeclaw_hazard_library")
          .select("concept_id,harm_code,harm_label,severity")
          .in("status", [...VISIBLE_LIBRARY_STATUSES])
          .order("concept_id")
          .range(from, from + PAGE - 1)
          .retry(false);
        let response = await readPage();
        if (response.error && [0, 503, 520].includes(response.status)) response = await readPage();
        if (response.error) throw new Error(`safeclaw_hazard_library 조회 실패: ${response.error.message}`);
        const page = (response.data ?? []) as LibraryHarmRow[];
        out.push(...page);
        if (page.length < PAGE) return out;
      }
    },
    firstTimeIndustry: async (code) => {
      const source = processIndustryCode(code);
      const industries = await rows<IndustryRow>(client.from("kras_industries").select("sclsf_cd,sclsf_nm,unit_cd").eq("sclsf_cd", source), "kras_industries");
      if (!industries.length) return undefined;
      const parents = [...new Set([source, ...industries.flatMap(row => row.unit_cd ? [row.unit_cd] : [])])];
      const processes = await pages<ProcessRow>("kras_processes", from => client.from("kras_processes")
        .select("parent_kind,parent_cd,proc_cd,name,seq", from === 0 ? { count: "exact" } : {})
        .in("parent_cd", parents).order("id").range(from, from + PAGE - 1));
      return krasIndustryDefinition(code, industries, processes);
    },
    industryProcesses: async (sclsfCd) => {
      const page = await rows<{ proc_cd: string }>(client.from("kras_processes").select("proc_cd").eq("parent_kind", "sclsf").eq("parent_cd", sclsfCd).limit(1000), "kras_processes");
      return [...new Set(page.map((r) => r.proc_cd))];
    },
    taxonomy: (filter) => {
      let q = client.from("safeclaw_hazard_taxonomy").select(TAXONOMY_COLUMNS);
      if (filter.procCd !== undefined) q = q.eq("kras_proc_cd", filter.procCd);
      if (filter.sclsfCd !== undefined) q = q.eq("kras_sclsf_cd", filter.sclsfCd);
      if (filter.batch !== undefined) q = q.eq("batch", filter.batch);
      return rows<TaxonomyRow>(q.order("id").limit(TAXONOMY_LIMIT), "safeclaw_hazard_taxonomy");
    }
  };
}

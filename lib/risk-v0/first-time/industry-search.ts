import { BUILDING } from "./choices";
import ksicMap from "./ksic-map.json";

type BusinessType = { id: string; label: string; search: string[]; examples?: string[]; ksic?: string; preferred?: string[] };
export type IndustryOption = { id: string; label: string; questionCount: number; reviewed?: boolean; types?: BusinessType[]; examples?: string[]; /** 일상 말로 찾는 낱말 */ search?: string[] };
type BusinessMatch = { industry: IndustryOption; type: BusinessType };
export type JobOption = { id: string; label: string; displayLabel?: string; originalLabel?: string; codes?: string[]; /** 이름이 같은 다른 일. 켤 때는 넣지 않고, 끌 때 함께 뺀다 */ twins?: string[]; initial?: boolean; also?: boolean };

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
/** 어느 사업에나 붙는 말. 하나를 골라 보여 주면 엉뚱한 사업이 된다 */
const TOO_BROAD = new Set(["공장", "사무실", "점포", "주방", "학교"]);
const stem = (term: string) => term.replace(/(?:사무소|업체|가게|매장|집|점|업|소)$/u, "");

export function findBusinessTypes(options: readonly IndustryOption[], query: string): BusinessMatch[] {
  const term = normalize(query);
  if (!term) return [];
  const base = stem(term);
  const exact: BusinessMatch[] = [], variants: BusinessMatch[] = [], prefixes: BusinessMatch[] = [];
  for (const industry of options) {
    for (const type of industry.types ?? []) {
      const match = { industry, type };
      const aliases = [type.label, ...type.search].map(normalize);
      if (aliases.includes(term)) {
        if (type.preferred?.some(word => normalize(word) === term)) exact.unshift(match);
        else exact.push(match);
      } else if (term.length >= 2 && base && aliases.some(word => word === base || stem(word) === base)) {
        variants.push(match);
      } else if (term.length >= 2 && aliases.some(word => word.startsWith(term))) {
        prefixes.push(match);
      }
    }
  }
  if (term === "건설사" || term === "건설회사") {
    const industry = options.find(option => option.id === BUILDING.id);
    if (industry) exact.unshift({ industry, type: { id: BUILDING.typeId, label: BUILDING.label, examples: BUILDING.examples, search: [] } });
  }
  if (exact.length) return exact;
  if (variants.length) return variants;
  // 낱말 앞부분만 같은 유형보다 이름이 꼭 맞는 업종이 먼저다(축사 → 축산업, 지붕 태양광 아님)
  const named = options.some(option => (option.search ?? []).some(word => normalize(word) === term));
  return named || TOO_BROAD.has(term) ? [] : prefixes;
}

export function findBusinessType(options: readonly IndustryOption[], query: string): BusinessMatch | undefined {
  return findBusinessTypes(options, query)[0];
}

/** 자판을 잘못 누른 한 글자만 같은 말로 본다(미용싫 → 미용실). 노래방·빨래방처럼 글자가 통째로 다르면 다른 말이다 */
function isTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.slice(i + Number(a.length >= b.length)) !== b.slice(i + Number(b.length >= a.length))) return false;
  if (a.length !== b.length) return Math.min(a.length, b.length) >= 4;
  const [x, y] = [a, b].map(word => {
    const code = word.charCodeAt(i) - 0xac00;
    return code >= 0 && code < 11172 ? [Math.floor(code / 588), Math.floor(code / 28) % 21, code % 28] : [];
  });
  return x.length === 3 && y.length === 3 && x.filter((part, n) => part === y[n]).length === 2;
}

export function nearestBusinesses(options: readonly IndustryOption[], query: string): BusinessMatch[] {
  const term = normalize(query);
  if (term.length < 2 || TOO_BROAD.has(term)) return [];
  const near: BusinessMatch[] = [];
  for (const industry of options) {
    for (const type of industry.types ?? []) {
      if ([type.label, ...type.search].some(text => {
        const word = normalize(text);
        return word.length >= 2 && (word.includes(term) || isTypo(term, word));
      })) near.push({ industry, type });
    }
  }
  return near.sort((a, b) => Number(normalize(b.type.label).startsWith(term[0]))
    - Number(normalize(a.type.label).startsWith(term[0]))).slice(0, 3);
}

export function popularBusinesses(options: readonly IndustryOption[]): BusinessMatch[] {
  const common = ["한식당", "카페", "미용실", "온라인 쇼핑몰", "학원·공부방", "화물 운송"];
  const matches = options.flatMap(industry => (industry.types ?? []).map(type => ({ industry, type })));
  return common.flatMap(label => {
    const match = matches.find(m => m.type.label === label || m.type.search.some(word => normalize(word) === normalize(label)));
    return match ? [{ ...match, type: { ...match.type, label } }] : [];
  });
}

export function findJobs(options: readonly JobOption[], query: string): JobOption[] {
  const term = query.replace(/\s/gu, "").normalize("NFKC").toLowerCase();
  return options.filter(job => [job.label, job.originalLabel].some(label => label?.replace(/\s/gu, "").normalize("NFKC").toLowerCase().includes(term)));
}

const commonNames: Record<string, string> = {
  "90101": "건물 관리", "91001": "도소매·생활용품 수리", "50006": "창고",
  "91002": "음식점·숙박", "00001": "금융", "00002": "보험·연금"
};

export function industryName(option: IndustryOption): string {
  return commonNames[option.id] ?? option.label
    .replace(/및|또는/gu, "·").replace(/기타/gu, "그 밖의 ").replace(/관련서비스업$/u, " 관련 서비스")
    .replace(/서비스업$/u, " 서비스").replace(/제조업$/u, " 만들기").replace(/관리사업$/u, " 관리")
    .replace(/운수업$/u, " 운송").replace(/작업$/u, " 작업").trim();
}

function words(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().replace(/및/gu, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
}

const RESTAURANT_IDS = ["korean", "chinese", "other"] as const;
const accidentAlternatives = new Map<string, string[]>([
  ["21823", ["21816"]],
  ["50105", ["50110"]]
]);
const ksicIndustries = new Map(Object.entries(ksicMap.map));

export type LookedUpIndustry = { industry: string | null; restaurant: boolean; industryCode?: string | null; ksicCode?: string | null };

export function normalizeAccidentCode(code: string | null | undefined): string | null {
  const digits = code?.replace(/\D/gu, "");
  return digits && digits.length <= 5 ? digits.padStart(5, "0") : null;
}

function restaurantId(name: string, ksic: string): typeof RESTAURANT_IDS[number] {
  if (/한식/u.test(name)) return "korean";
  if (/중식|중국/u.test(name)) return "chinese";
  if (/^5611\d$/u.test(ksic)) return "korean";
  return ksic === "56121" ? "chinese" : "other";
}

export function suggestIndustries(options: readonly IndustryOption[], found: LookedUpIndustry): IndustryOption[] {
  const suggested = officialSuggestions(options, found);
  const ksic = found.ksicCode?.trim() ?? "";
  const group = /^\d{4,5}$/u.test(ksic) ? ksic.slice(0, 4) : "";
  const name = normalize(found.industry ?? "");
  const byCode = normalizeAccidentCode(found.industryCode);
  // Only rank names inside a known industry or a matching KSIC group.
  const candidates = group ? options.filter(o => o.types?.some(t => t.ksic === group))
    : options.filter(o => !ksic && found.restaurant && o.id === "91002" && o.types?.length);
  const matched = candidates.filter(o => o.id === byCode);
  const rows = matched.length ? matched : candidates.length && (!byCode || !suggested.length || group.startsWith("56"))
    ? candidates : suggested;
  const cuisine = restaurantId(name, "");
  const rank = (type: BusinessType) => {
    const inGroup = Boolean(group && type.ksic === group);
    const terms = [type.label, ...type.search].map(normalize);
    const hit = terms.reduce((best, word) => word.length >= 2 && name.includes(word)
      ? Math.max(best, word.length) : best, 0);
    // A named cuisine is more specific than a longer generic phrase such as 일반음식점.
    const named = cuisine !== "other" && type.id === cuisine;
    return (inGroup ? name.length + 2 : 0) + (named ? name.length + 1 : hit);
  };
  const ordered = rows.map(option => option.types?.length
    ? { ...option, types: [...option.types].sort((a, b) => rank(b) - rank(a)) } : option);
  const first = (option: IndustryOption) => option.types?.length ? rank(option.types[0]) : 0;
  return ordered.sort((a, b) => first(b) - first(a)).slice(0, 3);
}

function officialSuggestions(options: readonly IndustryOption[], found: LookedUpIndustry): IndustryOption[] {
  // 낱말 맞추기는 하지 않는다(261208 재홍님 결정) — 흔한 낱말(일반·기타·제조)이 규칙을 바꿔도 계속 엉뚱한 업종을 냈다.
  // 코드가 맞을 때만 추천하고, 코드가 없으면 업종명이 글자 그대로 같을 때만. 그 밖에는 빈 추천(직접 고르기).
  // 표준산업분류는 다섯 자리 — 엑셀 등을 거쳐 앞 0 이 빠진 값(1420)도 01420 으로 맞춘다
  const rawKsic = found.ksicCode?.trim() ?? "";
  const ksic = /^\d{1,4}$/u.test(rawKsic) ? rawKsic.padStart(5, "0") : rawKsic;
  const name = found.industry ?? "";
  const accidentCode = normalizeAccidentCode(found.industryCode);
  const byCode = options.find(option => option.id === accidentCode);

  // 고용 코드 없이 이름만 음식점일 때는 코드 근거(산재 대체표)가 이름 힌트보다 먼저다
  const alternatives = (accidentAlternatives.get(accidentCode ?? "") ?? []).flatMap(id => options.filter(option => option.id === id));
  if (!ksic.startsWith("56") && !byCode && alternatives.length) return alternatives.slice(0, 3);
  if (ksic.startsWith("56") || (!ksic && found.restaurant)) {
    const first = restaurantId(name, ksic);
    const order = ksic.startsWith("562") ? [first, "other", "91002"] : [first, ...RESTAURANT_IDS];
    if (!ksic && byCode) order.unshift(byCode.id);
    return [...new Set(order)].flatMap(id => options.filter(option => option.id === id)).slice(0, 3);
  }
  if (byCode) return [byCode];
  for (const codes of [accidentAlternatives.get(accidentCode ?? ""), ksicIndustries.get(ksic)]) {
    const matches = (codes ?? []).flatMap(id => options.filter(option => option.id === id)).slice(0, 3);
    if (matches.length) return matches;
  }
  const exact = name.normalize("NFKC").replace(/\s+/gu, "");
  return exact ? options.filter(option => /^\d{5}$/u.test(option.id) && option.label.normalize("NFKC").replace(/\s+/gu, "") === exact).slice(0, 1) : [];
}

export function findIndustries(options: readonly IndustryOption[], query: string, lookup = false): IndustryOption[] {
  if (!lookup && ["건설사", "건설회사", "건축회사", "건축공사"].includes(normalize(query))) {
    return options.filter(option => option.id === BUILDING.id);
  }
  const tokens = [...new Set(words(query))];
  if (!tokens.length) return [];
  const joined = normalize(query);
  return options.flatMap(option => {
    const official = words(option.label).join("");
    const readable = words(industryName(option)).join("");
    const aliases = lookup ? [] : (option.search ?? []).map(normalize);
    const exact = normalize(option.label) === joined || aliases.includes(joined);
    const alias = joined.length >= 2 && aliases.some(word => word.startsWith(joined));
    const hits = tokens.filter(token => {
      const word = lookup && token.length > 2 ? token.replace(/업$/u, "") : token;
      return official.includes(word) || readable.includes(word);
    }).length;
    if (!exact && !alias && (lookup ? !hits : hits !== tokens.length)) return [];
    return [{ option, exact, hits }];
  }).sort((a, b) => Number(b.exact) - Number(a.exact) || b.hits - a.hits || a.option.id.localeCompare(b.option.id))
    .map(match => match.option);
}

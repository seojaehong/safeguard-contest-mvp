export type IndustryOption = { id: string; label: string; questionCount: number };
export type JobOption = { id: string; label: string; displayLabel?: string };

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
  const ksic = found.ksicCode?.trim() ?? "";
  if (/^4[12]/u.test(ksic)) return [];
  const name = found.industry ?? "";
  const accidentCode = normalizeAccidentCode(found.industryCode);
  const byCode = options.find(option => option.id === accidentCode);

  if (ksic.startsWith("56") || (!ksic && found.restaurant)) {
    const first = restaurantId(name, ksic);
    const order = ksic.startsWith("562") ? [first, "other", "91002"] : [first, ...RESTAURANT_IDS];
    if (!ksic && byCode) order.unshift(byCode.id);
    return [...new Set(order)].flatMap(id => options.filter(option => option.id === id)).slice(0, 3);
  }
  const catalog = options.filter(option => /^C?\d{5}$/u.test(option.id));
  const names = findIndustries(catalog, name, true);
  return (byCode ? [byCode, ...names.filter(option => option.id !== byCode.id)] : names).slice(0, 3);
}

export function findIndustries(options: readonly IndustryOption[], query: string, lookup = false): IndustryOption[] {
  const input = words(query);
  const tokens = [...new Set(lookup
    ? input.filter(word => word.length > 1).map(word => word.length > 2 ? word.replace(/업$/u, "") : word)
    : input)];
  const exactName = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
  const joined = exactName(query);
  if (!joined || (!lookup && !tokens.length)) return [];

  const frequency = new Map<string, number>();
  const matches = options.map(option => {
    const exact = exactName(option.label) === joined;
    const official = words(option.label).join("");
    const readable = words(industryName(option)).join("");
    const hits = tokens.filter(token => official.includes(token) || readable.includes(token));
    if (lookup) {
      for (const token of hits) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    }
    return { option, exact, hits };
  });
  // If the industry noun itself is in the catalog, a lone modifier (e.g. 일반) cannot replace it.
  const ending = input.at(-1) ?? "";
  const industryNoun = ending.length > 2 && ending.endsWith("업") ? ending.slice(0, -1) : "";
  return matches.filter(({ exact, hits }) => {
    if (exact) return true;
    if (!lookup) return tokens.length > 0 && hits.length === tokens.length;
    if (hits.length !== 1) return hits.length > 1;
    return (frequency.get(hits[0]) ?? 0) <= 8 && (!frequency.has(industryNoun) || hits[0] === industryNoun);
  }).sort((a, b) => Number(b.exact) - Number(a.exact)
    || (lookup ? Number(a.option.questionCount === 0) - Number(b.option.questionCount === 0) : 0)
    || b.hits.length - a.hits.length || a.option.id.localeCompare(b.option.id))
    .map(match => match.option);
}

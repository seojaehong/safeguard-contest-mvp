import ksicMap from "./ksic-map.json";

export type IndustryOption = { id: string; label: string; questionCount: number };
export type JobOption = { id: string; label: string; displayLabel?: string; originalLabel?: string };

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
  const tokens = [...new Set(words(query))];
  if (!tokens.length) return [];
  const exactName = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
  const joined = exactName(query);
  return options.flatMap(option => {
    const official = words(option.label).join("");
    const readable = words(industryName(option)).join("");
    const exact = exactName(option.label) === joined;
    const hits = tokens.filter(token => {
      const word = lookup && token.length > 2 ? token.replace(/업$/u, "") : token;
      return official.includes(word) || readable.includes(word);
    }).length;
    if (!exact && (lookup ? !hits : hits !== tokens.length)) return [];
    return [{ option, exact, hits }];
  }).sort((a, b) => Number(b.exact) - Number(a.exact) || b.hits - a.hits || a.option.id.localeCompare(b.option.id))
    .map(match => match.option);
}

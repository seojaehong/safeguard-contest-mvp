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

// 공단 업종명에 흔히 붙는 낱말 — 이것 하나만 맞아서는 추천하지 않는다(261208 「한식 일반 음식점업」 → 일반제재·일반금물 오추천)
const GENERIC_LOOKUP_WORDS = new Set(["일반", "기타", "그", "외", "기타의", "각종", "관련", "업", "사업", "제조업", "제조", "서비스업", "서비스", "도매업", "소매업", "도소매업"]);
const RESTAURANT_IDS = ["korean", "chinese", "other"] as const;

export type LookedUpIndustry = { industry: string | null; restaurant: boolean; industryCode?: string | null; ksicCode?: string | null };

/**
 * 사업자번호 조회로 받은 공단 업종에서 「가까운 업종」 최대 3개를 고른다. 코드가 먼저, 이름 맞추기는 코드가 없을 때만.
 * ① 음식점(표준산업분류 5611x 또는 공단 업종명이 음식점) → 음식점 세 가지, 56111·한식이면 한식, 56112·중식이면 중식을 맨 위
 * ② 산재 업종코드가 선택지 번호와 같으면 그 업종
 * ③ 이름 맞추기 — 「일반」·「기타」·「제조업」 같은 흔한 낱말은 뺀다
 */
export function suggestIndustries(options: readonly IndustryOption[], found: LookedUpIndustry): IndustryOption[] {
  const ksic = found.ksicCode?.trim() ?? "";
  const name = found.industry ?? "";
  if (found.restaurant || /^5611\d$/u.test(ksic)) {
    const first = ksic === "56112" || /중식|중국/u.test(name) ? "chinese" : ksic === "56111" || /한식/u.test(name) ? "korean" : "other";
    const order = [first, ...RESTAURANT_IDS.filter(id => id !== first)];
    return order.flatMap(id => options.filter(option => option.id === id));
  }
  const code = found.industryCode?.trim() ?? "";
  const byCode = code ? options.filter(option => option.id === code || option.id === "C" + code) : [];
  if (byCode.length) return byCode.slice(0, 1);
  const specific = words(name).filter(word => word.length > 1 && !GENERIC_LOOKUP_WORDS.has(word)).join(" ");
  return findIndustries(options.filter(option => /^C?\d{5}$/u.test(option.id)), specific, true).slice(0, 3);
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

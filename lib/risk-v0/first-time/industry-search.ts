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

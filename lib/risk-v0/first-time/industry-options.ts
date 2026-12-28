import type { IndustryOption } from "./industry-search";
import { BUILDING } from "./choices";
import search from "./type-search.json";
import catalog from "./industry-options.json";
import searchWords from "./industry-words.json";

// 질문 수는 업종마다 전수 재현(evaluation/first-time-all-industries/repro-*.json)에서 잰 값이다.
// 공정을 빌려 쓰는 업종도 자기 값을 쓴다 — 공급 업종 고유의 K 공정은 따라가지 않아 수가 다르다.
// 세부 유형이 없는 업종을 일상 말로 찾게 한다. 세부 유형이 있는 업종의 말은 type-search.json 에 있다.
const words: Record<string, string[] | undefined> = searchWords;
export const industryOptions: IndustryOption[] = [...catalog, BUILDING].map(option => {
  const match = search.find(row => row.industry === option.id);
  return match ? { ...option, types: match.types, ...(match.reviewed && { reviewed: true }) } : words[option.id] ? { ...option, search: words[option.id] } : option;
});

import catalog from "./industry-options.json";
import { processIndustryCode } from "./industry-borrow";

const counts = new Map(catalog.map(option => [option.id, option.questionCount]));

export const industryOptions = catalog.map(option => {
  const source = processIndustryCode(option.id);
  if (source === option.id) return option;
  const questionCount = counts.get(source);
  if (questionCount === undefined) throw new Error(`공정을 빌려올 업종이 목록에 없습니다(${source})`);
  return { ...option, questionCount };
});

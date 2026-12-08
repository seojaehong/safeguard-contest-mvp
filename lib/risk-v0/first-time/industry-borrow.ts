const processSources = new Map<string, string>([
  ["50106", "50107"],
  ["50109", "50107"],
  ["10301", "10309"]
]);

export function processIndustryCode(industry: string): string {
  return processSources.get(industry) ?? industry;
}

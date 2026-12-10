const processSources = new Map<string, string>([
  ["50106", "50108"],
  ["50109", "50108"],
  ["10301", "10309"]
]);

export function processIndustryCode(industry: string): string {
  return processSources.get(industry) ?? industry;
}

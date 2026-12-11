const processNames = new Map([
  ["WATER이송/취급", "물 이송/취급"],
  ["FRAME가공", "프레임 가공"],
  ["BLANK작업", "블랭킹 작업"],
]);

export function displayProcessName(name: string): string {
  return processNames.get(name.trim()) ?? name;
}

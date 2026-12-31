import names from "./process-names.json";

const processNames: Readonly<Record<string, string>> = names;

export function displayProcessName(name: string): string {
  const key = name.trim();
  if (Object.hasOwn(processNames, key)) return processNames[key];
  // 「목가구 공장 · 도장/건조」처럼 앞말이 붙은 이름은 뒤의 일만 다듬는다
  const at = key.lastIndexOf(" · ");
  return at < 0 ? name : key.slice(0, at + 3) + displayProcessName(key.slice(at + 3));
}

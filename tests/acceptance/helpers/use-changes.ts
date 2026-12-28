import { readFileSync } from "node:fs";
import stage6 from "../fixtures/delta21-stage6.json";

/** 유형(이름이 겹치면 「유형@업종」), 무엇을, 일, 앞 위험, 새 위험, 앞 대책(「수준 바꿈」은 앞 수준), 새 대책, 새 수준. 빈 칸은 바뀌지 않은 것이다. */
export type Change = [typeId: string, kind: string, job: string, hazardBefore: string, hazard: string, before: string, after: string, level: string];
const read = (name: string) => JSON.parse(readFileSync("tests/acceptance/fixtures/delta21-" + name + "-changes.json", "utf8")) as Change[];
// 67~71항(c25) → 72~74항(c29) → 78·79항(c33) → 83항(c36) → 84항(c38) → 85항(c41) → 105항(c50) → 111항(대책 4줄)의 정확한 목록을 차례로 옮긴 것.
const lists = [read("usability"), read("second"), read("third"), read("fourth"), read("fifth"), read("sixth"), read("seventh"), read("eighth")];
export const plain = (typeId: string) => typeId.split("@")[0];

/** 그 목록의 줄에 뒤 목록이 다시 바꾼 문장·대책·수준·일을 얹은 최종 모습. */
export const finalChanges = (index: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7) => lists[index].map(change => {
  const row = [...change] as Change;
  // 같은 목록 안에서도 한 줄이 문장과 수준을 함께 바꿀 수 있다.
  const rest = [...(index === 0 ? [] : lists[index].filter(item => item !== change)), ...lists.slice(index + 1).flat()];
  for (const [typeId, kind, job, hazardBefore, hazard, , after, level] of rest) {
    if (plain(typeId) !== plain(row[0]) || (kind !== "자리 옮김" && job !== row[2]) || (hazardBefore || hazard) !== row[4]) continue;
    if (kind === "문장 바꿈" || kind === "대책 바꿈") { row[4] = hazard; if (row[1] !== "수준 바꿈") row[6] = after; }
    if (kind === "자리 옮김") row[2] = job;
    if (kind === "수준 바꿈" && row[7]) row[7] = level;
  }
  // §§123–128. Level-only records do not carry a measure.
  const update = stage6.find(x => x.h === row[4] && (row[1] === "수준 바꿈"
    ? x.l === row[7] : x.y === row[6] && (!row[7] || x.l === row[7])));
  if (update) {
    row[4] = update.nh;
    if (row[1] !== "수준 바꿈") row[6] = update.ny;
    if (row[7]) row[7] = update.nl;
  }
  return row;
});

// @vitest-environment node
import { expect, it } from "vitest";
import { ledger, typed, untyped } from "./helpers/delta18-marks";
import { codesOf, jobsOf, library, linesOf, title, type Selection } from "./helpers/delta21-library";

// delta_21 92항(89항을 넓힘). 6d42b9021 에는 아직 없는 동작이라 그 판에서는 실패한다.
const everything = [...new Map([...typed, ...untyped, ...library].map(selection => [title(selection), selection])).values()];
/** 유형을 꼭 골라야 하는 업종의 유형 없는 답은 목록부터 거절된다. */
const menuOf = (selection: Selection) => jobsOf(selection).catch(() => []);

it("§92 · 같은 위험 문장은 일이 달라도 표 전체에 한 줄만 나온다", async () => {
  const twice: string[] = [];
  let seen = 0;
  for (const selection of everything) {
    const menu = await menuOf(selection);
    if (!menu.length) continue;
    const hazards = (await linesOf(selection, menu.flatMap(codesOf))).filter(row => !row.blank).map(row => row.hazard);
    seen += hazards.length;
    const again = hazards.filter((hazard, at) => hazards.indexOf(hazard) !== at);
    if (again.length) twice.push(title(selection) + " " + again.length + "줄 · " + again[0]);
  }
  expect(seen).toBeGreaterThan(0);
  expect(twice).toEqual([]);
}, 240_000);

it("§92 · 합친 줄이 속한 일을 빼면 그 문장은 다른 고른 일로 옮겨 남고, 「없어요」면 어디로도 돌아오지 않는다", async () => {
  const lost: string[] = [], back: string[] = [];
  let shared = 0;
  for (const selection of library.filter(item => !item.typeId)) {
    const menu = await menuOf(selection), all = await linesOf(selection, menu.flatMap(codesOf));
    // 업종마다 합쳐진 줄 셋까지 본다
    for (const row of all.filter(item => item.also.length).slice(0, 3)) {
      shared++;
      const code = row.key.slice(0, row.key.indexOf(":"));
      const rest = menu.filter(option => !codesOf(option).includes(code)).flatMap(codesOf);
      if (row.also.some(job => rest.includes(job)) && (await linesOf(selection, rest)).filter(item => item.hazard === row.hazard).length !== 1) lost.push(title(selection) + " · " + row.hazard);
      if ((await linesOf(selection, menu.flatMap(codesOf), { [row.key]: "no" })).some(item => item.hazard === row.hazard)) back.push(title(selection) + " · " + row.hazard);
    }
  }
  expect(shared, "합쳐진 줄이 있는 업종").toBeGreaterThan(0);
  expect.soft(lost).toEqual([]);
  expect(back).toEqual([]);
}, 240_000);

it("§92 · 미리보기는 어느 업종에서나 문장을 나눠 쓴다고 알린다", async () => {
  const source = ledger(), refused: string[] = [], wrong: string[] = [];
  for (const selection of everything) {
    const menu = await menuOf(selection);
    if (!menu.length) continue;
    const { status, body } = await source.previewResponse({ ...selection, jobs: codesOf(menu[0]) });
    if (status !== 200) refused.push(title(selection) + " " + status);
    else if (body.sharedHazards !== true) wrong.push(title(selection));
  }
  expect.soft(refused, "미리보기 거절").toEqual([]);
  expect(wrong).toEqual([]);
}, 240_000);

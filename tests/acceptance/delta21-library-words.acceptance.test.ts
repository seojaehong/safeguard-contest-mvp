// @vitest-environment node
import { beforeAll, expect, it } from "vitest";
import words from "@/lib/risk-v0/first-time/industry-words.json";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import { findBusinessTypes, findIndustries } from "@/lib/risk-v0/first-time/industry-search";
import { nameOf } from "./helpers/delta18-marks";
import { codesOf, data, dataKey, isOld, library, linesOf, siteOf, title, type Selection } from "./helpers/delta21-library";

// delta_21 93~98항. 특정 문장 대신 성질을 보고, 명세가 이름을 적은 업종만 이름으로 본다.
const sites = new Map<string, { selection: Selection } & Awaited<ReturnType<typeof siteOf>>>();
beforeAll(async () => {
  for (const selection of library) if (!isOld(selection)) sites.set(title(selection), { selection, ...await siteOf(selection) });
}, 240_000);
const rows = () => [...sites].flatMap(([where, { all }]) => all.map(row => ({ ...row, where })));
const show = (list: ReturnType<typeof rows>) => list.map(row => [row.where, row.job, row.level, row.hazard].join(" · "));

it.each([
  ["21827/press", "프레스 끼임", /프레스.*(?:끼|눌|절단)/u], ["80001/유형 없음", "농기계 뒤집힘", /(?:트랙터|경운기|농기계).*(?:뒤집|넘어)/u],
  ["90101/clean", "높은 곳 청소 추락", /(?:닦|청소).*(?:떨어|추락)/u], ["21856/mix", "믹서 끼임", /믹서.*(?:끼|말려)/u],
])("§94 · %s 의 처음 표에 %s 위험이 「상」으로 있다", (where, _name, hazard) => {
  expect(sites.get(where)!.first.filter(row => row.level === "상" && hazard.test(row.hazard)).length).toBeGreaterThan(0);
});

it("§94 · 축산업은 유가공과 제품 운송을 고르기 목록에도, 옛 답으로 만든 표에도 두지 않는다", async () => {
  const { selection, menu, all } = sites.get("80005/유형 없음")!, retired = /균질화|살균|충전|포장|운송/u;
  expect(menu.length).toBeGreaterThan(0);
  expect(menu.map(nameOf).filter(name => retired.test(name))).toEqual([]);
  const hidden = data.hidden[dataKey(selection)];
  expect(hidden.length).toBeGreaterThan(0);
  for (const jobs of [hidden, [...menu.flatMap(codesOf), ...hidden]]) {
    const lines = await linesOf(selection, jobs);
    expect(lines.filter(row => retired.test(row.job))).toEqual([]);
    expect(lines).toEqual(jobs === hidden ? [] : all);
  }
});

it("§94 · 「식재료나 자재를 들고」 문장과 링크 원문은 어느 표에도 없다", () => {
  expect.soft(show(rows().filter(row => /식재료나 자재를 들고/u.test(row.hazard)))).toEqual([]);
  expect.soft(show(rows().filter(row => /\]\(|https?:/u.test([row.hazard, row.measure, row.law].join())))).toEqual([]);
});

it("§95 · 유독가스는 「상」이고, 부딪히는 줄은 「하」가 아니다", () => {
  const gas = rows().filter(row => /유독\s?가스/u.test(row.hazard)), hit = rows().filter(row => /부딪/u.test(row.hazard));
  expect(gas.length).toBeGreaterThan(0);
  expect(hit.length).toBeGreaterThan(0);
  expect.soft(show(gas.filter(row => row.level !== "상"))).toEqual([]);
  expect.soft(show(hit.filter(row => row.level === "하"))).toEqual([]);
});

it.each(["70009/shell", "90504/wash"])("§96 · %s 의 고르기 목록에는 「출고」가 없다", where => {
  expect(sites.get(where)!.menu.map(nameOf)).not.toContain("출고");
});

const ids = (query: string, lookup = false) => findIndustries(industryOptions, query, lookup).map(option => option.id);
it("§97 · 일상 말은 빈칸이 있든 없든, 두 글자 이상 앞부분만 적어도 자기 업종을 찾는다", () => {
  const missed: string[] = [];
  const entries = Object.entries(words);
  expect(entries.length).toBeGreaterThan(0);
  // 「건설사」·「건설회사」는 건축공사와 토목·굴착공사만 보인다(delta_7 10항, delta_9 2항).
  const fixed = ["건설사", "건설회사"];
  for (const [id, list] of entries) for (const word of list) {
    const bare = word.replace(/\s/gu, "");
    for (const query of [word, bare, [...bare].join(" "), ...[...bare].slice(1, -1).map((_, at) => bare.slice(0, at + 2))]) {
      if (!fixed.includes(query.replace(/\s/gu, "")) && !ids(query).includes(id)) missed.push(id + " · " + word + " ← " + query);
    }
  }
  expect(missed).toEqual([]);
});
it("§97 · 낱말을 적은 업종은 모두 고를 수 있고 세부 유형이 없다", () => {
  expect(Object.keys(words).filter(id => !industryOptions.some(option => option.id === id && !option.types?.length))).toEqual([]);
});
it.each([["빵 공장", "20004"], ["제과", "20004"], ["토사채취", "10310"], ["모래 채취", "10310"], ["어선", "70001"], ["고기잡이", "70001"], ["어업", "70001"], ["샷시", "C00017"], ["돼지 농장", "80005"],
  // 102항
  ["고깃배", "70001"], ["고기잡이배", "70001"], ["밭농사", "80001"], ["금형집", "22417"], ["타일 시공", "C00014"], ["석재 시공", "C00014"]])("§97 · 「%s」로 %s 업종을 찾는다", (query, id) => {
  expect(ids(query)).toContain(id);
});
it("§97 · 사업장 조회로 받은 이름에는 일상 말을 쓰지 않는다", () => {
  const plain = industryOptions.map(option => { const copy = { ...option }; delete copy.search; return copy; });
  const used = Object.values(words).flat().filter(word => JSON.stringify(ids(word, true)) !== JSON.stringify(findIndustries(plain, word, true).map(option => option.id)));
  expect(used).toEqual([]);
});
it.each(["싱크대", "플라스틱 공장", "빨래방", "요양보호사"])("§97 · 「%s」로 세부 유형을 찾는다", query => {
  expect(findBusinessTypes(industryOptions, query).length).toBeGreaterThan(0);
});

it.each([["프레스 공장", "21827/press"], ["철판 가공", "21827/press"], ["네일아트", "90504/nail"], ["간병", "90504/home-care"], ["콘크리트 공장", "21856/mix"]])("§102 · 「%s」로 %s 유형을 찾는다", (query, where) => {
  expect(findBusinessTypes(industryOptions, query).map(({ industry, type }) => industry.id + "/" + type.id)).toContain(where);
});

it("§100·103 · 고르기 목록의 일 번호는 하나씩 따로 골라도 위험이 있고, 전부 골랐을 때 없던 문장이 나오지 않는다", async () => {
  const empty: string[] = [], hidden: string[] = [];
  for (const [where, { selection, menu, all }] of sites) {
    const known = new Set(all.map(row => row.hazard));
    for (const option of menu) for (const code of codesOf(option)) {
      const lines = await linesOf(selection, [code]);
      if (!lines.length) empty.push(where + " · " + option.label + " " + code);
      for (const row of lines) if (!known.has(row.hazard)) hidden.push(where + " · " + code + " · " + row.hazard);
    }
  }
  expect.soft(empty).toEqual([]);
  expect.soft(hidden).toEqual([]);
}, 120_000);

it.each([
  ["91001/supply", /비료|금속\s?제품|원자재/u], ["22905/cut", /야적장/u], ["20405/mill", /입고장.*상자|상자.*입고장/u], ["20405/preserve", /입고장.*상자|상자.*입고장/u],
  ["91002/meal", /광택기/u], ["20401/furniture", /목재나 석재/u],
])("§103 · %s 의 어느 일 번호를 혼자 골라도 뺀 문장 %s 이 나오지 않는다", async (where, retired) => {
  const { selection, menu } = sites.get(where)!, found: string[] = [];
  let lines = 0;
  for (const code of new Set([...menu.flatMap(codesOf), ...data.hidden[dataKey(selection)] ?? []])) for (const row of await linesOf(selection, [code])) {
    lines++;
    if (retired.test(row.hazard + row.measure)) found.push(code + " · " + row.job + " · " + row.hazard);
  }
  expect(lines).toBeGreaterThan(0);
  expect(found).toEqual([]);
}, 120_000);

it("§101 · 열사병·열탈진으로 쓰러지는 위험은 모두 「상」이고, 방문돌봄의 욕실 미끄러짐은 「중」이다", () => {
  const heat = rows().filter(row => /(?:열사병|열탈진).*쓰러/u.test(row.hazard)), bath = rows().filter(row => row.where === "90504/home-care" && /욕실.*미끄러/u.test(row.hazard));
  expect(heat.length).toBeGreaterThan(0);
  expect(bath.length).toBeGreaterThan(0);
  expect.soft(show(heat.filter(row => row.level !== "상"))).toEqual([]);
  expect.soft(show(bath.filter(row => row.level !== "중"))).toEqual([]);
});
it("§101 · 납품 도매상에 비료·금속제품·원자재 문장이 없고, 수의사업과 숙박은 제 업종의 말로 적는다", () => {
  const at = (where: string) => rows().filter(row => row.where === where);
  expect(at("91001/supply").length).toBeGreaterThan(0);
  expect.soft(show(at("91001/supply").filter(row => /비료|금속\s?제품|원자재/u.test(row.hazard + row.measure)))).toEqual([]);
  expect.soft(at("90704/유형 없음").filter(row => row.hazard.includes("동물을 붙잡고")).length).toBeGreaterThan(0);
  for (const where of ["91002/house", "91002/resort"]) expect.soft(at(where).filter(row => row.hazard.includes("투숙객이 위협하면")).length, where).toBeGreaterThan(0);
});

it("§98 · 더하거나 고치거나 채운 대책은 한 줄씩 「~다」로 끝난다", () => {
  const measures = [...Object.values(data.adds).flatMap(jobs => Object.values(jobs).flat().map(row => row.measure)),
    ...Object.values(data.copies).map(row => row[1]), ...Object.values(data.fills).flatMap(row => row ? [row[1]] : [])];
  expect(measures.length).toBeGreaterThan(0);
  expect(measures.flatMap(text => text.split("\n")).filter(line => !/다\.?$/u.test(line.trim()))).toEqual([]);
});

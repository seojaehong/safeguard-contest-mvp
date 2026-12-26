// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import reviews from "@/lib/risk-v0/first-time/type-review.json";
import { snapshotClient } from "./helpers/batch-snapshot";
import { defaults } from "./helpers/delta11";
import { ledger, nameOf, typed } from "./helpers/delta18-marks";
import { ask, batch, codesOf, data, dataKey, firstOf, isOld, jobsOf, library, linesOf, openTypes, plainIndustries, reviewed, siteOf, title, type Line, type Selection } from "./helpers/delta21-library";

const typeOf = (business: string, typeId: string): Selection => ({ business, typeId });

it("§86·88 · 대상 유형과 업종이 빠짐없고, 큰 사고를 더한 열쇠는 모두 그 대상이다", () => {
  expect(openTypes.length + reviewed.length).toBe(typed.length);
  expect(plainIndustries.length).toBeGreaterThan(0);
  const keys = new Set(library.filter(selection => !isOld(selection)).map(dataKey));
  expect(Object.keys(data.adds).length).toBeGreaterThan(0);
  expect(Object.keys(data.adds).filter(key => !keys.has(key))).toEqual([]);
});

it("§90 · 유형이 있는 업종은 모두 처음 위험이 8개 이상이다", async () => {
  const few: string[] = [];
  for (const selection of typed) {
    const first = await linesOf(selection, firstOf(await jobsOf(selection)).flatMap(codesOf));
    if (first.length < 8) few.push(title(selection) + " " + first.length);
  }
  expect(few).toEqual([]);
}, 120_000);

it("§90 · 출장 서비스는 행정 업무와 폭언·폭행 대응을 처음부터 골라 둔다", async () => {
  const { menu, first } = await siteOf(typeOf("90104", "visit"));
  for (const label of ["행정 업무", "폭언·폭행 대응"]) {
    expect.soft(menu.filter(option => nameOf(option) === label).map(option => option.initial), label).toEqual([true]);
    expect.soft(first.filter(row => row.job === label).length, label).toBeGreaterThan(0);
  }
});

it("§91 · 검수한 유형에 새로 더한 위험은 유형 없는 옛 답에 나오지 않는다(택배)", async () => {
  const added = new Set(reviews.filter(row => row.industry === "50110").flatMap(row => (row.add as { hazard: string }[]).map(item => item.hazard)));
  expect(added.size).toBeGreaterThan(0);
  expect((await siteOf(typeOf("50110", "parcel"))).first.some(row => added.has(row.hazard))).toBe(true);
  const old = { business: "50110" }, { menu, all } = await siteOf(old);
  expect(all.filter(row => added.has(row.hazard))).toEqual([]);
  // 일 하나만 담긴 옛 답도 같다.
  for (const option of menu) expect.soft((await linesOf(old, codesOf(option))).filter(row => added.has(row.hazard)), option.label).toEqual([]);
});

it("§87 · 보여 준 적 없는 열쇠의 답은 종전처럼 막는다", async () => {
  const selection = plainIndustries.find(item => !isOld(item))!, jobs = (await jobsOf(selection)).flatMap(codesOf);
  for (const answer of ["yes", "no", "unknown"] as const) {
    await expect(linesOf(selection, jobs, { [jobs[0] + ":C-QA-NEVER-SHOWN"]: answer }), answer).rejects.toThrow();
  }
});

it("§87 · 자료에 없는 새 짝은 종전처럼 현장에서 확인할 줄로 남는다", async () => {
  // 유형이 없는 업종의 일 하나에, 검수 자료가 모르는 개념을 참고표가 새로 준 경우
  const selection = { business: "10001" }, [option] = await jobsOf(selection), [job] = codesOf(option), id = "C-QA-NEW-PAIR";
  const [sample] = [...(await batch([job])).get(job)!].filter(item => item.source !== "safeclaw_taxonomy");
  const read = async (code: string) => [...(await batch([code])).get(code)!, ...(code === job ? [{ ...sample, id, hazard: "다른 현장의 새 문장" }] : [])];
  const suggest = Object.assign(read, { batch: async (codes: string[]) => new Map(await Promise.all(codes.map(async code => [code, await read(code)] as const))) });
  const rows = await linesOf(selection, [job], {}, suggest);
  const added = rows.filter(row => row.key === job + ":" + id);
  expect(added).toHaveLength(1);
  expect(added[0].hazard).toMatch(ask);
  expect(added[0].hazard).not.toContain("다른 현장의 새 문장");
  expect(added[0].measure).toBe("");
  expect(rows.filter(row => row !== added[0])).toEqual(await linesOf(selection, [job]));
});

it("§86~88 · 비회원 미리보기·초안과 회원이 저장한 평가표도 같은 위험·대책·수준이다", async () => {
  const hazards = supabaseHazardSuggestionReader(snapshotClient().client), source = ledger();
  // 채운 줄·더한 줄·수준이 바뀐 줄이 함께 있는 유형과 유형 없는 업종
  for (const selection of [typeOf("20001", "dairy"), typeOf("90104", "visit"), typeOf("10006", "rock"), { business: "10002" }, { business: "20202" }]) {
    const name = title(selection), menu = await jobsOf(selection), jobs = firstOf(menu).flatMap(codesOf), lines = await linesOf(selection, jobs);
    const answers = { ...selection, jobs, presence: {} };
    const guest = async (action: string) => {
      const reply = await handleGuestFirstTime({ method: "POST", action, body: { answers }, clientKey: randomUUID() }, { enabled: true, allIndustries: true, hazards });
      expect(reply.status, name + JSON.stringify(reply.body).slice(0, 200)).toBe(200);
      return reply.body.rows as { key: string; job: string; hazard: string; controlMeasure: string }[];
    };
    const expected = lines.map(row => [row.job, row.hazard, row.measure]);
    expect.soft((await guest("preview")).map(row => [row.job, row.hazard, row.controlMeasure]), name + " 비회원 미리보기").toEqual(expected);
    expect.soft((await guest("draft")).map(row => [row.job, row.hazard, row.controlMeasure]), name + " 비회원 초안").toEqual(expected);
    const site = source.fresh(), id = String((await site.post("first-time", { answers, defaults })).cycleId);
    expect.soft((await site.rows(id)).map(row => [row.fields.process, row.fields.hazard, row.fields.controlMeasure, row.scale?.riskLevel]), name + " 회원 평가표")
      .toEqual(lines.map(row => [row.job, row.hazard, row.measure, row.level]));
  }
}, 120_000);

let sentences: Map<string, { levels: Set<string>; where: string }>;
beforeAll(async () => {
  sentences = new Map();
  for (const selection of library) if (!isOld(selection)) {
    for (const row of await linesOf(selection, (await jobsOf(selection)).flatMap(codesOf))) {
      const seen = sentences.get(row.hazard) ?? { levels: new Set<string>(), where: title(selection) + " · " + row.job };
      sentences.set(row.hazard, { ...seen, levels: seen.levels.add(row.level) });
    }
  }
}, 120_000);
const levelsNot = (word: RegExp, allowed: string[]) => [...sentences].filter(([hazard, { levels }]) => word.test(hazard) && [...levels].some(level => !allowed.includes(level)))
  .map(([hazard, { levels, where }]) => [...levels].join() + " | " + where + " | " + hazard);

it("§86 · 같은 위험 문장은 어느 업종에서나 수준이 하나다", () => {
  expect(sentences.size).toBeGreaterThan(0);
  expect([...sentences].filter(([, { levels }]) => levels.size > 1).map(([hazard]) => hazard)).toEqual([]);
});
// 뜻이 갈리지 않는 말만 본다. 앞의 78·83·85항 기준을 그대로 쓴다.
it("§86(78항) · 감전·교통사고·흉기·익사는 「상」이다", () => {
  expect(levelsNot(/감전|교통사고|흉기|익사/u, ["상"])).toEqual([]);
});
it("§86(78항) · 일산화탄소와, 세제를 섞어 생긴 유독가스에 중독되는 위험은 「상」이다", () => {
  expect(levelsNot(/일산화탄소|유독가스를 마셔 중독/u, ["상"])).toEqual([]);
});
it("§86(78·83항) · 베이거나 데이거나 넘어지는 위험은 「하」가 아니다", () => {
  expect(levelsNot(/베일|베임|벨 (?:수|위험)|화상|넘어질|넘어짐|미끄러져/u, ["중", "상"])).toEqual([]);
});

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader, type HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import { firstTimeDraft, firstTimeJobs } from "@/lib/risk-v0/first-time/assessment";
import type { FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import type { JobOption } from "@/lib/risk-v0/first-time/industry-search";
import options from "@/lib/risk-v0/first-time/industry-options.json";
import reviews from "@/lib/risk-v0/first-time/type-review.json";
import { snapshotClient } from "./batch-snapshot";
import { codesOf, title, typed, type Selection } from "./delta18-marks";

const reader = supabaseHazardSuggestionReader(snapshotClient().client);
const lookup = createFirstTimeSuggest(reader);
export const readIndustry = reader.firstTimeIndustry;
// 참고표 조회는 업종마다 되풀이된다. 전수 시험이 길어지지 않게 공정마다 한 번만 읽는다.
const known = new Map<string, HazardSuggestion[]>();
export async function batch(codes: string[]) {
  const missing = codes.filter(code => !known.has(code));
  if (missing.length) {
    const found = await lookup.batch!(missing);
    for (const code of missing) known.set(code, found.get(code) ?? []);
  }
  return new Map(codes.map(code => [code, known.get(code)!]));
}
const suggest = Object.assign(async (code: string) => (await batch([code])).get(code) ?? [], { batch });

type Row = { hazard: string; measure: string; level: string };
/** 86~88항의 자료 파일. 제품이 읽는 함수를 거치지 않고 파일에서 바로 읽는다. */
export const data = JSON.parse(readFileSync("lib/risk-v0/first-time/library-review.json", "utf8")) as {
  copies: Record<string, string[]>; drops: Record<string, Record<string, string[]>>; hidden: Record<string, string[]>; initial: Record<string, string[]>;
  levels: Record<string, string>; fills: Record<string, string[] | null>; adds: Record<string, Record<string, Row[]>>;
};
const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);
export const pairOf = (hazard: string, measure: string) => digest(JSON.stringify([hazard, measure]));
export const levelOf = (hazard: string) => data.levels[digest(hazard)] as string | undefined;
export const dataKey = ({ business, typeId }: Selection) => business + "/" + (typeId ?? "all");

const isReviewed = ({ business, typeId }: Selection) => reviews.some(row => row.industry === business && row.typeId === typeId);
export const reviewed = typed.filter(isReviewed);
/** 옛 음식점 답(81·86항). 검수 자료와 새 수준을 적용하지 않는다. */
export const oldRestaurants: Selection[] = ["korean", "chinese", "other"].map(business => ({ business }));
export const isOld = ({ business }: Selection) => oldRestaurants.some(row => row.business === business);
/** 검수하지 않은 세부 유형. */
export const openTypes = typed.filter(selection => !isReviewed(selection));
/** 유형이 없는 업종. 옛 음식점 셋도 들어 있다. */
export const plainIndustries: Selection[] = (options as { id: string }[]).filter(({ id }) => !typed.some(row => row.business === id)).map(({ id }) => ({ business: id }));
export const library: Selection[] = [...openTypes, ...plainIndustries];
export { codesOf, title, type Selection };

export type Line = { key: string; job: string; also: string[]; hazard: string; measure: string; level: string; law: string; harm: string; blank: boolean };
export type Presence = FirstTimeAnswers["presence"];
export const jobsOf = (selection: Selection): Promise<JobOption[]> => firstTimeJobs(selection.business, readIndustry, selection.typeId);
export async function linesOf(selection: Selection, jobs: string[], presence: Presence = {}, read = suggest): Promise<Line[]> {
  const { rows } = await firstTimeDraft({ answers: { ...selection, jobs, presence }, suggest: read, readIndustry });
  return rows.map(row => ({ key: row.jobId + ":" + row.conceptId, job: row.fields.process ?? "", also: row.alsoIn ?? [], hazard: row.fields.hazard ?? "",
    measure: row.fields.controlMeasure ?? "", level: row.recommended?.riskLevel ?? "", law: row.fields.legalRequirement ?? "", harm: row.fields.accidentType ?? "", blank: !!row.placeholder }));
}
/** 처음부터 골라 두는 일. 유형이 없는 업종은 표시가 없어 모든 일을 처음에 담는다. */
export const firstOf = (menu: JobOption[]) => menu.some(option => option.initial) ? menu.filter(option => option.initial) : menu;
export async function siteOf(selection: Selection) {
  const menu = await jobsOf(selection), all = menu.flatMap(codesOf), first = firstOf(menu).flatMap(codesOf);
  return { menu, all: await linesOf(selection, all), first: await linesOf(selection, first) };
}
export const ask = /현장에서 확인해|상황을 적어/u;
const codeOf = (key: string) => key.slice(0, key.indexOf(":"));

/** delta_21 99항: 일의 자리는 남은 줄에 따라 바뀔 수 있다. 일마다 줄과 그 순서를 견준다. */
const byJob = (rows: Line[]) => JSON.stringify([...new Set(rows.map(row => row.job))].sort().map(job => [job, rows.filter(row => row.job === job).map(row => [row.key, row.hazard])]));

/** 86~89항을 검수하지 않은 업종·유형에서 모두 본다. 오래 걸려 여러 파일로 나눈다. */
export function librarySweep(index: number, count: number) {
  const mine = library.filter((_, at) => at % count === index);
  const sites: ({ selection: Selection } & Awaited<ReturnType<typeof siteOf>>)[] = [];
  beforeAll(async () => {
    for (const selection of mine) sites.push({ selection, ...await siteOf(selection) });
  }, 240_000);
  const each = (read: (site: (typeof sites)[number]) => string[]) => {
    expect(sites).toHaveLength(mine.length);
    return sites.flatMap(site => read(site).map(text => title(site.selection) + " · " + text));
  };

  it("§87 · 「현장에서 확인해 적어 주세요」 줄이 없고, 수준과 대책이 빈 줄도 없다", () => {
    const rows = (site: (typeof sites)[number]) => [...site.all, ...site.first];
    expect.soft(each(site => rows(site).filter(row => row.blank || ask.test(row.hazard)).map(row => row.job + " · " + row.hazard)), "확인할 줄").toEqual([]);
    expect.soft(each(site => rows(site).filter(row => !["상", "중", "하"].includes(row.level)).map(row => row.hazard)), "빈 수준").toEqual([]);
    expect.soft(each(site => rows(site).filter(row => !row.measure.trim()).map(row => row.hazard)), "빈 대책").toEqual([]);
    expect.soft(each(site => site.all.length ? [] : ["위험 없음"])).toEqual([]);
  });

  it("§86 · 자료에 수준이 있는 문장은 그 수준으로 나온다(옛 음식점 제외)", () => {
    let seen = 0;
    const wrong = each(({ selection, all }) => isOld(selection) ? [] : all.flatMap(row => {
      const level = levelOf(row.hazard);
      if (level) seen++;
      return level && level !== row.level ? [`${row.hazard} — 자료 ${level}, 표 ${row.level}`] : [];
    }));
    expect(seen).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it("§88 · 더한 큰 사고가 그 일에 대책·수준까지 한 번씩 나오고, 처음부터 고른 일이면 처음 제안에도 있다", () => {
    const missing = each(({ selection, all, first, menu }) => Object.entries(data.adds[dataKey(selection)] ?? {}).flatMap(([job, rows]) => rows.flatMap(({ hazard, measure, level }) => {
      const find = (lines: Line[]) => lines.filter(row => row.hazard === hazard && row.measure === measure && row.level === level && (codeOf(row.key) === job || row.also.includes(job))).length;
      const initial = firstOf(menu).some(option => codesOf(option).includes(job));
      return find(all) === 1 && find(first) === Number(initial) ? [] : [job + " · " + hazard];
    })));
    expect(missing).toEqual([]);
  });

  it("§88 · 빼기로 한 줄은 그 일에 없고, 감춘 일은 고르기 목록에 없으며 옛 답에 남아 있어도 표가 같다", async () => {
    expect.soft(each(({ selection, all }) => all.filter(row => data.drops[dataKey(selection)]?.[codeOf(row.key)]?.includes(pairOf(row.hazard, row.measure))).map(row => row.hazard)), "빼기로 한 줄").toEqual([]);
    const wrong: string[] = [];
    for (const { selection, menu, all } of sites) {
      const hidden = data.hidden[dataKey(selection)] ?? [];
      if (!hidden.length) continue;
      if (menu.flatMap(codesOf).some(code => hidden.includes(code))) wrong.push(title(selection) + " · 고르기 목록");
      const old = await linesOf(selection, [...new Set([...menu.flatMap(codesOf), ...hidden])]);
      if (JSON.stringify(old) !== JSON.stringify(all)) wrong.push(title(selection) + " · 옛 답");
    }
    expect(wrong).toEqual([]);
  });

  it("§88 · 고르기 목록의 어느 일도, 처음부터 골라 둔 일도 위험이 비지 않는다", async () => {
    const empty: string[] = [], hole: string[] = [];
    for (const { selection, menu, first } of sites) {
      const initial = firstOf(menu);
      for (const option of menu) {
        const codes = codesOf(option);
        // 유형을 고른 업종은 같은 문장을 다른 일과 합쳐 보인다. 그 일만 골라 비었는지를 먼저 본다.
        if (!(await linesOf(selection, codes)).length) empty.push(title(selection) + " · " + option.label + " " + codes.join());
        else if (initial.includes(option) && !first.some(row => codes.includes(codeOf(row.key)) || row.also.some(code => codes.includes(code)))) hole.push(title(selection) + " · " + option.label);
      }
    }
    expect.soft(empty, "그 일만 골라도 위험이 없음").toEqual([]);
    expect(hole, "처음 제안에 그 일의 위험이 없음").toEqual([]);
  }, 240_000);

  it("§89 · 같은 이름의 일에 같은 위험 문장은 한 번만 나온다", () => {
    expect(each(({ all, first }) => [all, first].flatMap(rows => {
      const names = rows.map(row => row.job + " · " + row.hazard);
      return names.filter((name, at) => names.indexOf(name) !== at);
    }))).toEqual([]);
  });

  it("§89 · 「없어요」로 뺀 문장은 다른 열쇠로 돌아오지 않고 나머지 줄은 그대로 남는다", async () => {
    const wrong: string[] = [];
    for (const { selection, menu, all } of sites) {
      const jobs = menu.flatMap(codesOf);
      // 모두 빼기, 짝수 줄만 빼기, 홀수 줄만 빼기
      for (const pick of [() => true, (at: number) => at % 2 === 0, (at: number) => at % 2 === 1]) {
        const removed = all.filter((_, at) => pick(at)), kept = all.filter((_, at) => !pick(at));
        const rows = await linesOf(selection, jobs, Object.fromEntries(removed.map(row => [row.key, "no"])));
        if (byJob(rows) !== byJob(kept)) {
          wrong.push(title(selection) + " · " + rows.filter(row => !kept.some(item => item.key === row.key)).map(row => row.key + " " + row.hazard).join(" / "));
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 240_000);

  it("§87 · 빼기로 한 줄에 예전 답이 남아 있어도 오류 없이 그 답만 버린다", async () => {
    const gone = Object.keys(data.fills).filter(key => data.fills[key] === null);
    const wrong: string[] = [];
    let tried = 0;
    for (const { selection, menu, all } of sites) {
      if (isOld(selection)) continue;
      const jobs = menu.flatMap(codesOf);
      // 참고표에 있는 짝만 예전 화면에 나올 수 있었다.
      const found = await batch(jobs.filter(code => /^T/u.test(code)));
      const keys = gone.filter(key => found.get(codeOf(key))?.some(item => key === codeOf(key) + ":" + item.id));
      tried += keys.length;
      for (const answer of ["yes", "no", "unknown"] as const) {
        if (!keys.length) break;
        const rows = await linesOf(selection, jobs, Object.fromEntries(keys.map(key => [key, answer]))).catch((error: Error) => error.message);
        if (JSON.stringify(rows) !== JSON.stringify(all)) wrong.push(title(selection) + " · " + answer + " · " + (typeof rows === "string" ? rows : "줄이 달라짐"));
      }
    }
    expect(tried).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  }, 240_000);
}

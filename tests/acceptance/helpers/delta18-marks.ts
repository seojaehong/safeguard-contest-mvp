import processNames from "@/lib/risk-v0/first-time/process-names.json";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import plans from "@/lib/risk-v0/first-time/type-processes.json";
import { fixture, oldKey, origin, type Json } from "./delta11";
import { memberBundle } from "./launch-ux-d-page";
import { snapshotClient } from "./batch-snapshot";

export type Mark = "제안" | "있어요" | "빼기";
export type Option = { id: string; label: string; displayLabel?: string; initial?: boolean; codes?: string[]; twins?: string[] };
export type Risk = { key: string; job: string; hazard: string };
type Shown = { job: string; hazard: string; mark: Mark };
export type Selection = { business: string; typeId?: string };
export const codesOf = (option: Option) => option.codes ?? [option.id];
export const nameOf = (option: Option) => option.displayLabel ?? option.label;
/** 고르기 화면에만 앞말이 붙은 이름(「봉제 공장 · 봉제」)은 같은 이름이다(delta_18 2항). */
export const sameName = (picker: string, shown: string) => picker === shown || picker.endsWith(" · " + shown);
const reference = snapshotClient();
const industries: { industry: string; types: { id: string }[] }[] = plans;
export const typed: Selection[] = industries.flatMap(({ industry, types }) =>
  types.map(({ id }) => ({ business: industry, typeId: id })));
/** 유형을 고르기 전에 저장된 답. 「여러 가지」와 유형 칸이 없는 답을 모두 넣는다. */
export const untyped: Selection[] = industries.flatMap(({ industry }) =>
  [{ business: industry, typeId: "all" }, { business: industry }]);
export const title = ({ business, typeId }: Selection) => business + "/" + (typeId ?? "유형 없음");

type Ledger = ReturnType<typeof fixture> & {
  menu(selection: Selection): Promise<Option[] | null>;
  preview(selection: Selection, options: Option[]): Promise<Risk[]>;
  previewResponse(answers: Json): Promise<{ status: number; body: Json }>;
  fresh(): Ledger;
};
export function ledger(cache = new Map<string, Json>()): Ledger {
  const f = fixture(reference);
  async function menu(selection: Selection) {
    const result = await f.write("first-time-jobs", selection);
    return result.status === 200 ? result.body.jobs as Option[] : null;
  }
  async function previewResponse(answers: Json) {
    const key = JSON.stringify(answers);
    if (!cache.has(key)) {
      const result = await f.write("first-time-preview", { answers });
      cache.set(key, { status: result.status, body: result.body as Json });
    }
    return cache.get(key) as { status: number; body: Json };
  }
  async function preview(selection: Selection, options: Option[]) {
    const { status, body } = await previewResponse({ business: selection.business, jobs: options.flatMap(codesOf),
      ...(selection.typeId ? { typeId: selection.typeId } : {}) });
    expect(status, JSON.stringify(body).slice(0, 200)).toBe(200);
    return body.rows as Risk[];
  }
  /** 같은 유형의 다음 순서를 빈 사업장에서 시작한다. 미리보기 응답만 이어 쓴다. */
  const fresh = () => ledger(cache);
  return { ...f, menu, preview, previewResponse, fresh };
}

/** Installed in the page. Only visible controls are used, so expectations come from the screen alone. */
function installDriver() {
  const buttons = () => [...document.querySelectorAll("button")].filter(b => b.offsetParent !== null);
  const find = (name: RegExp) => buttons().find(b => name.test(b.textContent?.trim() ?? ""));
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  async function until<T>(read: () => T | undefined | null | false, what: string): Promise<T> {
    const limit = performance.now() + 20_000;
    for (;;) {
      const value = read();
      if (value) return value;
      if (performance.now() > limit) throw Error("Timed out: " + what + " / " + document.body.innerText.slice(0, 600));
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
  const heading = () => [...document.querySelectorAll("h3")].find(h => /^위험 \d+개를 담았어요$/u.test(h.textContent?.trim() ?? ""));
  const picker = () => document.querySelector<HTMLElement>('[role="group"][aria-label="하는 일"]');
  const ready = () => heading() && !find(/^(일 더하거나 빼기|일 고치기)$/u)?.disabled;
  async function expand() {
    const all = find(/^모두 펼치기$/u);
    if (all) all.click();
    else [...document.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')]
      .find(b => / · 위험 \d+개/u.test(b.textContent ?? ""))?.click();
    await tick();
    find(/^나머지 \d+줄 보기$/u)?.click();
    await tick();
  }
  const pressed = (article: Element, name: string) => [...article.querySelectorAll("button")]
    .find(b => b.textContent === name)?.getAttribute("aria-pressed") === "true";
  const cards = () => [...document.querySelectorAll("article")];
  async function screen() {
    await until(ready, "proposal");
    await expand();
    return { count: Number(/\d+/u.exec(heading()!.textContent!)![0]), rows: cards().map(card => ({
      job: (card.querySelector("small")?.textContent ?? "")
        .replace(/ · 이어서 가져온 표시$/u, "").replace(/ · (?:뺌|있어요|현장 확인|제안)$/u, ""),
      hazard: card.querySelector("p")?.textContent ?? "",
      mark: pressed(card, "빼기") ? "빼기" : pressed(card, "있어요") ? "있어요" : "제안",
    })) };
  }
  async function mark(index: number, value: string) {
    await expand();
    const card = cards()[index];
    const current = pressed(card, "빼기") ? "빼기" : pressed(card, "있어요") ? "있어요" : "제안";
    if (current !== value) [...card.querySelectorAll("button")].find(b => b.textContent === (value === "제안" ? current : value))!.click();
    await tick();
  }
  /** 고르기 화면에서 켜고 끄기를 모두 바꾼 뒤 「다음」을 한 번 누른다. */
  async function choose(wanted: boolean[]) {
    await until(ready, "proposal before edit");
    find(/^(일 더하거나 빼기|일 고치기)$/u)!.click();
    const group = await until(picker, "job picker");
    await until(() => !group.querySelector("input:disabled"), "picker enabled");
    const boxes = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    if (boxes.length !== wanted.length) throw Error("Picker has " + boxes.length + " jobs, expected " + wanted.length);
    const names = [...group.querySelectorAll("label")].map(label => label.querySelector("span")?.firstChild?.textContent ?? "");
    const before = boxes.map(box => box.checked);
    for (const [index, box] of boxes.entries()) {
      if (box.checked !== wanted[index]) box.click();
      await tick();
    }
    find(/^다음$/u)!.click();
    await until(() => !picker() && ready(), "proposal after edit");
    return { before, names };
  }
  async function create() {
    find(/^(평가표 만들기|다시 저장)$/u)!.click();
    await until(() => document.body.dataset.opened || [...document.querySelectorAll('[role="alert"]')]
      .some(node => node.textContent?.trim()), "created");
  }
  Object.assign(window, { qa: { screen, mark, choose, create } });
}
type Driver = {
  screen(): Promise<{ count: number; rows: Shown[] }>; mark(index: number, value: string): Promise<void>;
  choose(wanted: boolean[]): Promise<{ before: boolean[]; names: string[] }>; create(): Promise<void>;
};
declare global { interface Window { qa: Driver } }

/** 화면에 보였던 것만으로 만든 기대값(delta_19 1항). 한 업종에서는 문장이나 줄 가운데 하나로만 기억한다. */
class Memory {
  marks = new Map<string, Mark>();
  constructor(private shared: boolean) {}
  private name = (row: Shown & { key: string }) => this.shared ? row.hazard : row.key;
  observe(rows: (Shown & { key: string })[], where: string) {
    if (this.shared) expect(rows.length, "합쳐 보이는 업종에서 같은 문장이 두 줄").toBe(new Set(rows.map(row => row.hazard)).size);
    expect(rows.flatMap(row => {
      const expected = this.marks.get(this.name(row)) ?? "제안";
      return row.mark === expected ? [] : [`${where}: ${row.job} / ${row.hazard} — 기대 ${expected}, 화면 ${row.mark}`];
    }), "마지막으로 보인 표시와 다름").toEqual([]);
    this.remember(rows);
  }
  remember(rows: (Shown & { key: string })[]) {
    for (const row of rows) this.marks.set(this.name(row), row.mark);
  }
}

export async function lightPage(browser: Browser, assets: Awaited<ReturnType<typeof memberBundle>>) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.addInitScript("window.__name = value => value;(" + installDriver.toString() + ")()");
  const created: { body: Json; status: number; reply: Json }[] = [];
  const errors: string[] = [];
  let f: Ledger;
  let latest: Json = {};
  let request: Json = {};
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const action = url.pathname.slice(1);
    if (action === "blank") return route.fulfill({ contentType: "text/html", body: "<p>QA</p>" });
    if (action === "") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
    if (action === "app.css") return route.fulfill({ contentType: "text/css", body: assets.css });
    if (action === "app.js") return route.fulfill({ contentType: "text/javascript", body: assets.js });
    if (!action.startsWith("first-time")) return route.fulfill({ status: 404, json: {} });
    const body = route.request().postDataJSON() as Json;
    let result: { status: number; body: unknown };
    if (action === "first-time-preview") {
      result = await f.previewResponse(body.answers as Json);
      latest = result.body as Json;
      request = body.answers as Json;
    } else result = await f.write(action, { ...body, ...f.scope });
    if (action === "first-time") created.push({ body, status: result.status, reply: result.body as Json });
    return route.fulfill({ status: result.status, json: result.body as Json });
  });
  let opened = 0;
  return { page, created, errors, close: () => context.close(),
    rows: () => latest.rows as Risk[], shared: () => latest.sharedHazards, fieldJobs: () => Number(latest.fieldJobs ?? 0), request: () => request,
    async open(selection: Selection, options: Option[], current: Ledger) {
      f = current;
      created.length = 0;
      await page.goto(origin + "/blank?" + ++opened);
      await page.evaluate(({ key, answers, requestId }) => sessionStorage.setItem(key, JSON.stringify({
        v: 3, requestId, savedAt: Date.now(), attempted: true, answers,
      })), { key: oldKey, requestId: randomUUID(), answers: { ...selection, jobs: options.flatMap(codesOf), rowAnswers: {} } });
      await page.goto(origin + "/?" + opened + "#resume");
    } };
}
export type Light = Awaited<ReturnType<typeof lightPage>>;

/** 서버가 준 줄과 화면의 줄이 같은지 보고, 줄마다 열쇠를 붙인다. */
export async function readScreen(light: Light) {
  const { rows, count } = await light.page.evaluate(() => window.qa.screen());
  const groups = new Map<string, Risk[]>();
  for (const row of light.rows()) groups.set(row.job, [...(groups.get(row.job) ?? []), row]);
  const offered = [...groups.values()].flat();
  expect(rows.map(row => [row.job, row.hazard])).toEqual(offered.map(row => [row.job, row.hazard]));
  expect(count, "제목의 위험 수").toBe(rows.filter(row => row.mark !== "빼기").length);
  return rows.map((row, index) => ({ ...row, key: offered[index].key, index }));
}

export async function savedLikeScreen(light: Light, f: Ledger) {
  const visible = await readScreen(light);
  await light.page.evaluate(() => window.qa.create());
  expect(light.created.map(call => [call.status, call.status === 201 ? "" : call.reply])).toEqual([[201, ""]]);
  const [{ body, reply }] = light.created;
  expect((body.answers as { presence: Json }).presence).toEqual(Object.fromEntries(visible.filter(row => row.mark !== "제안")
    .map(row => [row.key, row.mark === "빼기" ? "no" : "yes"])));
  const saved = await f.rows(String(reply.cycleId));
  const left = visible.filter(row => row.mark !== "빼기").map(row => ({ job: row.job, hazard: row.hazard }));
  const extra: string[] = [], renamed: string[] = [];
  for (const row of saved) {
    let index = left.findIndex(item => item.hazard === row.fields.hazard && item.job === row.fields.process);
    if (index < 0) {
      index = left.findIndex(item => item.hazard === row.fields.hazard);
      if (index >= 0) renamed.push(left[index].job + " → " + row.fields.process);
    }
    if (index < 0) extra.push(row.fields.process + " / " + (row.fields.hazard ?? ""));
    else left.splice(index, 1);
  }
  // delta_19 3항: 제안과 평가표의 일 이름은 글자까지 같다.
  expect([...new Set(renamed)], "제안과 평가표의 일 이름이 다름").toEqual([]);
  expect(left, "화면에는 있고 평가표에는 없는 위험").toEqual([]);
  // 현장 확인 줄만 화면 밖에서 더해진다.
  expect(extra.length, extra.join("\n")).toBe(light.fieldJobs());
  const hazards = new Set(visible.map(row => row.hazard));
  expect(extra.filter(text => [...hazards].some(hazard => text.endsWith(" / " + hazard))), "뺀 위험이 평가표에 들어감").toEqual([]);
}

function random(seed: string) {
  let state = [...seed].reduce((sum, letter) => Math.imul(sum ^ letter.codePointAt(0)!, 16777619), 2166136261) >>> 0;
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * limit);
  };
}

type Step = { on: number[]; mark?: [string, Mark][] };
/** 같은 위험 문장을 나눠 쓰는 일을 찾아 순서를 계산한다. */
export async function plan(selection: Selection, options: Option[], f: Ledger) {
  const own: Set<string>[] = [];
  for (const option of options) own.push(new Set((await f.preview(selection, [option])).map(row => row.hazard)));
  const owners = new Map<string, number[]>();
  own.forEach((hazards, index) => hazards.forEach(hazard => owners.set(hazard, [...(owners.get(hazard) ?? []), index])));
  const shared = [...owners].filter(([, jobs]) => jobs.length > 1);
  const cases: { name: string; steps: Step[] }[] = [];
  const limit = 2;
  // 제3의 일을 켠 채 두 일을 맞바꾸고, 다시 원래대로 돌린다.
  for (const [hazard, [a, b, keep]] of shared.filter(([, jobs]) => jobs.length > 2).slice(0, limit)) {
    cases.push({ name: "맞바꾸기", steps: [{ on: [b, keep], mark: [[hazard, "빼기"]] }, { on: [a, keep] },
      { on: [a, keep], mark: [[hazard, "있어요"]] }, { on: [b, keep] }, { on: [a, b, keep], mark: [[hazard, "제안"]] }, { on: [a, keep] }] });
  }
  for (const [hazard, jobs] of shared.slice(0, limit)) {
    const [a, b] = jobs;
    // 그 위험과 상관없는 일만 남기면 위험이 화면에서 사라진다.
    const other = own.findIndex((hazards, index) => hazards.size > 0 && !jobs.includes(index));
    if (other >= 0) cases.push({ name: "모두 껐다 켜기", steps: [{ on: [a, b, other], mark: [[hazard, "있어요"]] },
      { on: [b, other], mark: [[hazard, "빼기"]] }, { on: [other] }, { on: [a, other] }, { on: [other] }, { on: [a, b, other] }] });
    // 전에 켠 적 없는 일로 옮겨 간다. 두 일이 함께 켜진 적은 없다.
    const rest = other >= 0 ? [other] : [];
    cases.push({ name: "켠 적 없는 일로", steps: [{ on: [a, ...rest], mark: [[hazard, "빼기"]] }, { on: [b, ...rest] },
      { on: [b, ...rest], mark: [[hazard, "있어요"]] }, { on: [a, ...rest] }] });
  }
  return { own, shared, cases };
}

const ownerOf = (options: Option[], key: string) => {
  const code = key.split(":")[0];
  const owner = options.find(option => codesOf(option).includes(code) || option.twins?.includes(code));
  return owner ? nameOf(owner) : "고르기 화면에 없음 " + code;
};
const evidence = process.env.QA_ACCEPTANCE_LOG_DIR;
/** 서버가 화면에 주는 이름과 고르기 목록만 보고, 묶음마다 같은 이름의 일을 꺼 본다. */
export function sweepNames(all: Selection[], shard: number, shards: number) {
  const list = all.filter((_, index) => index % shards === shard);
  it.each(list.map(selection => ({ name: title(selection), selection })))(
    "delta 18 §2·§3 · delta 19 §3·§4 · $name 제안의 묶음 이름과 같은 일을 끄면 그 묶음의 위험이 빠진다", async ({ selection }) => {
      const f = ledger();
      const options = await f.menu(selection);
      if (!options?.length) return; // 유형을 꼭 골라야 하는 업종
      const missing: string[] = [], strangers: string[] = [], remains: string[] = [], partial: string[] = [];
      const names = options.map(nameOf);
      expect.soft(names.filter((name, index) => names.indexOf(name) !== index), "고르기 화면에 똑같은 이름").toEqual([]);
      const rows = await f.preview(selection, options);
      const crowded = [...new Set(rows.map(row => row.job))].flatMap(job => {
        const owners = new Set(rows.filter(row => row.job === job).map(row => ownerOf(options, row.key)));
        return owners.size > 1 ? ["「" + job + "」 ← " + [...owners].join(" / ")] : [];
      });
      expect.soft(crowded, "한 묶음에 두 일의 위험이 섞임").toEqual([]);
      for (const job of new Set(rows.map(row => row.job))) {
        const where = "「" + job + "」 ";
        const exact = options.filter(option => nameOf(option) === job);
        const same = exact.length ? exact : options.filter(option => sameName(nameOf(option), job));
        if (!same.length) { missing.push(where); continue; }
        const codes = new Set(same.flatMap(codesOf));
        const mine = rows.filter(row => row.job === job);
        const other = mine.filter(row => !codes.has(row.key.split(":")[0]));
        if (other.length) strangers.push(where + other.map(row => row.key).join(", "));
        const rest = options.filter(option => !same.includes(option));
        const after = rest.length ? await f.preview(selection, rest) : [];
        const left = after.filter(row => row.job === job || mine.some(item => item.key === row.key));
        if (left.length) remains.push(where + left.map(row => row.key + "→" + row.job).join(", "));
      }
      // 묶음의 코드 하나만 담긴 옛 답도 그 일의 이름 아래 보인다.
      for (const option of options.filter(item => codesOf(item).length > 1)) {
        const { status, body } = await f.previewResponse({ business: selection.business, jobs: [codesOf(option)[0]],
          ...(selection.typeId ? { typeId: selection.typeId } : {}) });
        if (status !== 200) partial.push(nameOf(option) + " " + status);
        else for (const row of body.rows as Risk[]) {
          if (!sameName(nameOf(option), row.job)) partial.push(nameOf(option) + " ← " + row.key + " " + row.job);
        }
      }
      // delta_20 6항: 앞말이 붙은 이름도 뒤의 일은 다듬은 이름이고, 그 일만 골라도 제안과 글자까지 같다.
      const raw: string[] = [], alone: string[] = [];
      for (const option of options.filter(item => nameOf(item).includes(" · "))) {
        const name = nameOf(option), tail = name.slice(name.lastIndexOf(" · ") + 3);
        if (((processNames as Record<string, string>)[tail] ?? tail) !== tail) raw.push(name);
        for (const row of await f.preview(selection, [option])) if (!sameName(name, row.job)) alone.push(name + " ← " + row.job);
      }
      expect.soft(raw, "뒤의 일 이름을 다듬지 않음").toEqual([]);
      expect.soft([...new Set(alone)], "그 일만 골랐을 때 이름이 다름").toEqual([]);
      expect.soft(missing, "고르기 화면에 같은 이름의 일이 없음").toEqual([]);
      expect.soft(strangers, "묶음 이름과 같은 일이 그 위험을 끄지 못함").toEqual([]);
      expect.soft(partial, "일부 코드만 있는 답의 이름").toEqual([]);
      expect(remains, "껐는데 남은 위험").toEqual([]);
    }, 180_000);
}
export function sweepMarks(all: Selection[], shard: number, shards: number) {
  describe.each(all.filter((_, index) => index % shards === shard).map(selection => ({ name: title(selection), selection })))(
    "delta 19 §1·§3 · $name", ({ selection }) => {
      it("일을 어떤 순서로 켜고 꺼도 마지막으로 보인 표시가 남고 평가표가 화면과 같다", async context => {
        const f = ledger();
        const options = await f.menu(selection);
        if (!options?.length) return context.skip();
        const { own, shared, cases } = await plan(selection, options, f);
        const usable = own.flatMap((hazards, index) => hazards.size ? [index] : []);
        if (!usable.length) return context.skip();
        // 켜고 끄기와 표시를 섞은 순서. 유형마다 늘 같은 순서가 나온다.
        const next = random(title(selection));
        const favorites = new Set(shared.map(([hazard]) => hazard));
        const initial = options.flatMap((option, index) => option.initial ? [index] : []);
        let on = new Set(initial.some(index => usable.includes(index)) ? initial : usable.slice(0, 6));
        const mixed: Step[] = [{ on: [...on] }];
        for (let step = 0; step < 6; step++) {
          const pool = next(3) ? [...new Set(shared.flatMap(([, jobs]) => jobs))] : options.map((_, index) => index);
          const changed = new Set(on);
          for (let n = 0; n <= next(3); n++) {
            const index = pool.length ? pool[next(pool.length)] : next(options.length);
            if (!changed.delete(index)) changed.add(index);
          }
          if ([...changed].some(index => own[index].size)) on = changed;
          mixed.push({ on: [...on] });
        }
        const light = await lightPage(light_.browser, light_.assets);
        
        try {
          for (const { name, steps } of [...cases, { name: "섞은 순서", steps: mixed }]) {
            const site = f.fresh();
            const target = (step: Step) => options.map((_, index) => step.on.includes(index));
            await light.open(selection, options.filter((_, index) => steps[0].on.includes(index)), site);
            await light.page.evaluate(() => window.qa.screen());
            const shared = light.shared();
            expect(shared, "sharedHazards").toEqual(expect.any(Boolean));
            // delta_19 1항: 유형을 고른 업종은 늘 합쳐 보인다.
            if (selection.typeId && selection.typeId !== "all") expect(shared).toBe(true);
            const memory = new Memory(shared === true);
            for (const [number, step] of steps.entries()) {
              if (number && JSON.stringify(target(step)) !== JSON.stringify(target(steps[number - 1]))) {
                const { before, names } = await light.page.evaluate(wanted => window.qa.choose(wanted), target(step));
                expect(names).toEqual(options.map(nameOf));
                expect(before, title(selection) + " " + name + " 고르기 화면의 켜진 일").toEqual(target(steps[number - 1]));
              }
              let rows = await readScreen(light);
              memory.observe(rows, `${title(selection)} ${name} ${number}`);
              const wanted: [number, Mark][] = step.mark
                ? step.mark.flatMap(([hazard, mark]) => rows.filter(row => row.hazard === hazard).map((row): [number, Mark] => [row.index, mark]))
                : name === "섞은 순서" ? Array.from({ length: Math.min(3, rows.length) }, () => {
                  const pool = next(3) ? rows.filter(row => favorites.has(row.hazard)) : rows;
                  const row = (pool.length ? pool : rows)[next((pool.length ? pool : rows).length)];
                  return [row.index, (["제안", "있어요", "빼기", "빼기"] as const)[next(4)]];
                }) : [];
              if (step.mark) expect(wanted.length, name + " 표시할 위험이 화면에 있음").toBeGreaterThan(0);
              for (const [index, mark] of wanted) await light.page.evaluate(({ index, mark }) => window.qa.mark(index, mark), { index, mark });
              rows = await readScreen(light);
              for (const [index, mark] of new Map(wanted)) expect(rows[index].mark).toBe(mark);
              memory.remember(rows);
            }
            const last = await readScreen(light);
            if (last.every(row => row.mark === "빼기") && !light.fieldJobs()) {
              await light.page.evaluate(() => window.qa.mark(0, "있어요"));
            }
            await savedLikeScreen(light, site);
          }
          expect(light.errors).toEqual([]);
        } finally {
          await light.close();
          if (evidence) {
            mkdirSync(evidence, { recursive: true });
            appendFileSync(evidence + "/delta19-marks-" + shard + ".jsonl", JSON.stringify({ type: title(selection),
              shared: shared.length, sharedHazards: light.shared(), cases: cases.map(item => item.name) }) + "\n");
          }
        }
      }, 180_000);
    });
}
const light_: { browser: Browser; assets: Awaited<ReturnType<typeof memberBundle>> } = {} as never;
export function useLightBrowser() {
  beforeAll(async () => {
    [light_.browser, light_.assets] = await Promise.all([chromium.launch(), memberBundle()]);
  }, 60_000);
  afterAll(async () => { await light_.browser?.close(); }, 60_000);
  return light_;
}

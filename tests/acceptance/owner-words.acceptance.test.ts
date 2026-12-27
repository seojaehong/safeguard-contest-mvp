import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { build } from "vite";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import type { IndustryOption, JobOption } from "@/lib/risk-v0/first-time/industry-search";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { memberBundle } from "./helpers/launch-ux-d-page";

const source = process.env.QA8_SPEC_ROOT ?? "D:/Users/iceam/dev/_goals/drop_tf_261224";
const kras = process.env.QA8_KRAS_ROOT ?? "D:/Users/iceam/dev/ra-samples-public/manual/kosha_kras_261124/library";
const read = <T>(root: string, file: string): T => JSON.parse(readFileSync(join(root, file), "utf8")) as T;
type Hazard = { source: string; hazard: string; measure: string };
type ReviewedType = {
  label: string; search: string[]; ambiguous: string[];
  jobs: { name: string; existing_codes: string[]; hazards: Hazard[] }[];
};
type Target = { code: string; name: string; names: string[] };
const targets = read<Target[]>(source, "top30/targets.json");
const reviewed = read<{ ksic: string; types: ReviewedType[] }[]>(source, "kras/class/top/rev/final.json");
const delta8 = read<{ types: {
  label: string; industry: string; typeId: string; remove: { hazard: string }[];
  replace: { before: string; hazard: string; measure: string }[];
  add: { jobName: string; hazard: string; measure: string }[];
  renameJobs: { from: string; to: string }[]; mergeJobs: { from: string[]; to: string }[];
  addJobs: { name: string; initial: boolean; hazards: { hazard: string; measure: string }[] }[];
}[] }>("evaluation/audit84", "fix.json");
const restoredWords = read<{ industry: string; typeId: string; hazard: string; measure: string;
  currentHazard: string; currentMeasure: string }[]>("evaluation/text84", "restore.json");
const delta9 = read<{ industry: string; typeId: string; beforeHazard: string; beforeMeasure: string; hazard: string; measure: string }[]>(
  "evaluation/text84", "rewrite.json");
const koshaRevisions = read<{ industry: string; typeId: string; currentHazard: string; currentMeasure: string;
  hazard: string; measure: string }[]>("evaluation/kosha261224", "revisions.json");

function updatedJobs(type: ReviewedType): ReviewedType["jobs"] {
  const correction = delta8.types.find(entry => entry.label === type.label);
  if (!correction) throw new Error(`Missing delta_8 review for ${type.label}`);
  const original = type.jobs.map(job => ({ ...job,
    name: correction.renameJobs.find(edit => edit.from === job.name)?.to
      ?? correction.mergeJobs.find(edit => edit.from.includes(job.name))?.to ?? job.name,
    hazards: job.hazards.flatMap(hazard => {
      if (correction.remove.some(edit => edit.hazard === hazard.hazard)) return [];
      const replacement = correction.replace.find(edit => edit.before === hazard.hazard);
      return [{ ...hazard, ...(replacement && { hazard: replacement.hazard, measure: replacement.measure }) }];
    }),
  }));
  const supplemented = original.map(job => ({ ...job, hazards: [...job.hazards,
    ...correction.add.filter(edit => edit.jobName === job.name).map(edit => ({ ...edit, source: "new" })),
  ] }));
  return [...supplemented, ...correction.addJobs.filter(job => job.initial).map(job => ({ name: job.name,
    existing_codes: [], hazards: job.hazards.map(hazard => ({ ...hazard, source: "new" })),
  }))].map(job => ({ ...job, hazards: job.hazards.map(hazard => {
    const next = delta9.find(row => row.industry === correction.industry && row.typeId === correction.typeId
      && row.beforeHazard === hazard.hazard && row.beforeMeasure === hazard.measure);
    const revised = next ? { ...hazard, hazard: next.hazard, measure: next.measure } : hazard;
    const restored = restoredWords.find(row => row.industry === correction.industry && row.typeId === correction.typeId
      && row.currentHazard === revised.hazard && row.currentMeasure === revised.measure);
    const restoredHazard = restored ? { ...revised, hazard: restored.hazard, measure: restored.measure } : revised;
    const kosha = restoredHazard.source === "new" ? koshaRevisions.find(row =>
      row.industry === correction.industry && row.typeId === correction.typeId
      && row.currentHazard === restoredHazard.hazard && row.currentMeasure === restoredHazard.measure) : undefined;
    return kosha ? { ...restoredHazard, hazard: kosha.hazard, measure: kosha.measure } : restoredHazard;
  }) }));
}
type Destination = { ksic: string; label: string } | { industry: string; id: string };
const moves = read<{ word: string; to: Destination | Destination[] | null }[]>(source, "kras/class/top/rev/moves.json");
const olderTypes = read<{ industry: string; types: { id: string; label: string; search: string[] }[] }[]>(source, "kras/class/types/types.json");
const filledTypes = read<{ industry: string; id: string; label: string }[]>(source, "kras/class/fill/rev/final.json");
const origin = "http://127.0.0.1";
const carryKey = "safeclaw:first-time-carry";
const ledgerPrefix = "/api/risk-v0/ledger/";
const guestPrefix = "/api/risk-v0/first-time-guest/";
const logs = process.env.QA_OWNER_WORDS_LOG_DIR ?? "evaluation/qa11_logs";
const question = "어떤 곳인가요?";
const search = (page: Page) => page.getByRole("searchbox", { name: "업종 검색", exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
type Json = Record<string, unknown>;
type Preview = { key: string; jobId?: string; job: string; hazard: string; controlMeasure: string };
const jobIdOf = (row: Preview) => row.jobId ?? row.key.split(":", 1)[0];
type Call = { action: string; method: string; input: Json; status: number; output: Json };
const actions = (calls: Call[]) => calls.filter(call => call.method === "POST"
  && /^(?:workplace|first-time(?:-|$)|jobs$|preview$|draft$)/u.test(call.action));
type Result = { title: string; examples: string[]; text: string };
const resultButtons = (page: Page) => page.locator('button[aria-pressed="false"]:visible');
const clickedResults = async (page: Page): Promise<Result[]> =>
  resultButtons(page).evaluateAll(buttons => buttons.map(button => {
    const span = button.querySelector("span");
    return {
      title: span?.firstChild?.textContent?.trim() ?? "",
      examples: span?.querySelector("small")?.textContent?.split(" · ").filter(Boolean) ?? [],
      text: (button as HTMLButtonElement).innerText,
    };
  }));

let bundle: Awaited<ReturnType<typeof memberBundle>>;
let browser: Browser;
const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
beforeAll(async () => {
  mkdirSync(logs, { recursive: true });
  bundle = await memberBundle();
  browser = await chromium.launch();
}, 90_000);
afterEach(async () => {
  for (const context of contexts.splice(0)) await context.close();
});
afterAll(async () => { await browser?.close(); });

async function open(options: { guest?: boolean; failLibrary?: boolean; workplace?: { name: string; code: string; ksic: string } } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  contexts.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(4_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const user = randomUUID();
  const organizationId = randomUUID(), siteId = randomUUID();
  const db = memoryLedger([{ id: organizationId, name: "QA 업종", owner_id: user }],
    [{ id: siteId, name: "QA 현장", organization_id: organizationId }]);
  const files = memoryRiskFileStore(origin);
  const service = createLedgerService({ store: db.store, scopeReader: db.reader, files: files.store,
    runJob: fakeWorker(files), newId: randomUUID, today: () => "2026-12-24" });
  const snapshot = snapshotClient();
  const reader = supabaseHazardSuggestionReader(snapshot.client);
  let libraryFailures = 0;
  const lookupNumbers: string[] = [];
  const fail = async (): Promise<never> => { libraryFailures++; throw Error("QA library offline"); };
  let failLibrary = options.failLibrary === true;
  const hazards = options.failLibrary ? { ...reader,
    library: (...args: Parameters<typeof reader.library>) => failLibrary ? fail() : reader.library(...args),
    firstTimeByProcess: (...args: Parameters<NonNullable<typeof reader.firstTimeByProcess>>) =>
      failLibrary ? fail() : reader.firstTimeByProcess!(...args),
  } : reader;
  const extras = { enabled: true, allIndustries: true, hazards,
    lookupWorkplaces: async (bizNo: string) => {
      if (!options.workplace) throw Error("Unexpected workplace lookup");
      lookupNumbers.push(bizNo);
      return { ok: true as const, rows: [{ bizNo, since: null, name: "QA 조회 사업장", address: "합성 주소", headcount: 5,
        industry: options.workplace.name, industryCode: options.workplace.code, ksicCode: options.workplace.ksic }] };
    },
  };
  const calls: Call[] = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/": return route.fulfill({ contentType: "text/html; charset=utf-8", body:
        '<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/qa.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/qa.js"></script></html>' });
      case "/qa.css": return route.fulfill({ contentType: "text/css", body: bundle.css });
      case "/qa.js": return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: bundle.js });
      case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>로그인</h1>" });
      case "/api/operator-session": return route.fulfill({ status: 204 });
      case "/fixture-session": return json({ access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: user, aud: "authenticated", user_metadata: { full_name: "QA 담당" }, app_metadata: {} } });
    }
    const guest = url.pathname.startsWith(guestPrefix);
    if (!guest && !url.pathname.startsWith(ledgerPrefix)) return route.abort();
    const action = url.pathname.slice((guest ? guestPrefix : ledgerPrefix).length);
    const method = request.method();
    const input = request.postData() ? request.postDataJSON() as Json : {};
    const reply = guest
      ? await handleGuestFirstTime({ method, action, body: input, clientKey: user }, extras)
      : await handleLedgerApi(service, user, { method, segments: action.split("/"), query: url.searchParams, body: input }, extras);
    calls.push({ action, method, input, status: reply.status, output: reply.body });
    return json(reply.body, reply.status);
  });
  const member = async () => { await page.goto(origin + "/?qa=member#workspace-resume"); };
  if (options.guest) await page.goto(origin + "/#guest");
  else await member();
  const find = async (value: string) => {
    if (!(await search(page).isVisible())) await button(page, /^처음 만들어요/).click();
    await search(page).fill(value);
  };
  const pick = async (result: Locator, status = 200) => {
    const action = options.guest ? "preview" : "first-time-preview";
    const prefix = options.guest ? guestPrefix : ledgerPrefix;
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === prefix + action, { timeout: 5_000 }),
      result.click(),
    ]);
    const call = calls.filter(c => c.action === action).at(-1)!;
    expect(call.status, JSON.stringify(call.output)).toBe(status);
    expect(errors).toEqual([]);
    return call;
  };
  return { page, calls, member, find, pick, lookupNumbers, libraryFailures: () => libraryFailures,
    setLibraryFailure: (enabled: boolean) => { failLibrary = enabled; } };
}

const titles = async (page: Page) => (await clickedResults(page)).map(result => result.title);
const fromSource = (target: Target, term: string) => reviewed.find(group => group.ksic === target.code)!.types
  .filter(type => type.label === term || type.search.includes(term) || type.ambiguous.includes(term)).map(type => type.label);

describe("delta_7 사장님 말로 찾기", { timeout: 30_000 }, () => {
  it("1·2·4 상위 45업종 135개 이름을 검색창에 입력해 첫 결과의 사업명과 일 예시를 대조한다", { timeout: 90_000 }, async () => {
    expect(targets).toHaveLength(45);
    expect(targets.flatMap(t => t.names)).toHaveLength(135);
    const f = await open();
    const evidence = [];
    for (const target of targets) {
      for (const term of target.names) {
        const constructionAlias = term === "건설사" || term === "건설회사";
        const expected = constructionAlias ? ["건축공사"] : fromSource(target, term);
        expect(expected.length, term).toBeGreaterThan(0);
        await f.find(term);
        const results = await clickedResults(f.page);
        const first = results[0];
        if (constructionAlias) expect.soft(results.slice(0, 2).map(row => row.title), term)
          .toEqual(["건축공사", "토목·굴착공사"]);
        evidence.push({ term, ksic: target.code, expected, first: first?.title, examples: first?.examples });
        expect.soft(expected, term + " 첫 결과 " + first?.title).toContain(first?.title);
        expect.soft(first?.examples.length, term + " 일 예시").toBeGreaterThanOrEqual(2);
        expect.soft(first?.examples.length, term + " 일 예시").toBeLessThanOrEqual(3);
        expect.soft(first?.text ?? "", term).not.toMatch(/\b(?:[CKT]\d{5}(?:-\d+)?|[SN]-[\da-f]{16}|\d{5})\b/u);
        expect.soft(new Set(results.map(r => r.title)).size, term + " 중복 " + results.map(r => r.title).join(", ")).toBe(results.length);
      }
    }
    writeFileSync(join(logs, "owner-search-135.json"), JSON.stringify(evidence, null, 2));
    expect(actions(f.calls)).toEqual([]);
  });

  it("1 옮긴 옛 검색어가 새 사업을 보여 주고 같은 유형을 한 번만 노출한다", { timeout: 90_000 }, async () => {
    expect(moves).toHaveLength(92);
    const f = await open();
    const evidence = [];
    for (const { word, to } of moves) {
      await f.find(word);
      const found = await titles(f.page);
      evidence.push({ word, to, found });
      if (!to) {
        expect.soft(found.filter(title => title === word), word).toEqual([]);
        continue;
      }
      for (const destination of Array.isArray(to) ? to : [to]) {
        const label = "label" in destination ? destination.label :
          filledTypes.find(type => type.industry === destination.industry && type.id === destination.id)?.label ??
          olderTypes.find(group => group.industry === destination.industry)?.types.find(type => type.id === destination.id)?.label;
        expect.soft(label, word).toBeTruthy();
        expect.soft(found.filter(title => title === label), word + " → " + label + " / " + found.join(", ")).toEqual([label]);
      }
    }
    writeFileSync(join(logs, "owner-moves-92.json"), JSON.stringify(evidence, null, 2));
  });

  it.each([
    ["스 마 트 스 토 어", "온라인 쇼핑몰"], ["전세·통학버스", "전세·통학버스"],
    ["전세통학버스", "전세·통학버스"], ["sI   회 사", "소프트웨어 개발사"],
    ["미용", "미용실"], ["스마트스", "온라인 쇼핑몰"],
    ["햄버거", "햄버거집"], ["카페집", "카페"], ["카페가게", "카페"], ["카페점", "카페"],
    ["카페업", "카페"], ["카페소", "카페"], ["카페업체", "카페"], ["카페사무소", "카페"],
  ])("2 %s 검색의 첫 결과는 %s이다", async (term, expected) => {
    const f = await open();
    await f.find(term);
    expect((await titles(f.page))[0]).toBe(expected);
  });

  it("2 한 글자로 카페 유형이 앞부분 일치로 나오지 않는다", async () => {
    const f = await open();
    await f.find("카");
    expect(await titles(f.page)).not.toContain("카페");
  });

  it("3 중의어는 두 유형을 함께 보여 주고 정식 업종명으로는 업종을 고를 수 있다", async () => {
    const f = await open();
    await f.find("베이커리 카페");
    expect(await titles(f.page)).toEqual(expect.arrayContaining(["카페", "빵집·베이커리"]));
    await f.find("개인및가사서비스업");
    const official = f.page.getByRole("group", { name: "검색 결과", exact: true }).getByRole("button", { name: /개인및가사서비스업/u });
    await official.click();
    const heading = f.page.getByRole("heading", { name: question, exact: true });
    await heading.waitFor();
    expect(await heading.count()).toBe(1);
    expect(await button(f.page, "미용실").count()).toBe(1);
    expect(actions(f.calls)).toEqual([]);
  });

  it("5 오타는 유사 결과와 번호 찾기를, 유사 후보 없는 말은 인기 사업 여섯 개와 번호 찾기를 보여 준다", async () => {
    const f = await open();
    await f.find("스마트스토엉");
    await f.page.getByText("비슷한 사업", { exact: true }).waitFor();
    const close = await titles(f.page);
    expect(close).toContain("온라인 쇼핑몰");
    expect(close.length).toBeLessThanOrEqual(3);
    await button(f.page, "사업자번호로 찾기").waitFor();
    await f.find("뙭쯯퓗쀩쫶");
    await f.page.getByText("자주 찾는 사업", { exact: true }).waitFor();
    expect(await titles(f.page)).toEqual(["한식당", "카페", "미용실", "온라인 쇼핑몰", "학원·공부방", "화물 운송"]);
    await button(f.page, "사업자번호로 찾기").click();
    expect(await search(f.page).inputValue()).toBe("");
    expect(await search(f.page).evaluate(input => document.activeElement === input)).toBe(true);
    expect(actions(f.calls)).toEqual([]);
  });

  it("5 비회원 검색 실패에서도 인기 사업과 로그인 경로를 함께 제공한다", async () => {
    const f = await open({ guest: true });
    await f.find("뙭쯯퓗쀩쫶");
    expect(await titles(f.page)).toHaveLength(6);
    expect(await f.page.getByRole("link", { name: /사업자번호로 찾기/u }).getAttribute("href")).toBe("/login?next=/tools/risk-ledger");
    expect(actions(f.calls)).toEqual([]);
  });

  it("6 한식당은 유형을 담은 전체 답을 한 번만 이어 저장하고 표시한 위험 제외를 보존한다", async () => {
    const f = await open({ guest: true });
    await f.find("밥집");
    const preview = await f.pick(resultButtons(f.page).first());
    const selection = preview.input.answers as Json;
    expect(selection).toMatchObject({ business: "91002", typeId: "korean" });
    const rows = preview.output.rows as Preview[];
    expect(rows.length).toBeGreaterThanOrEqual(8);
    const group = button(f.page, new RegExp("^" + rows[0].job + " · 위험"));
    if (await group.getAttribute("aria-expanded") === "false") await group.click();
    await f.page.getByRole("group", { name: rows[0].job + " 묶음 표시", exact: true })
      .getByRole("button", { name: "모두 빼기", exact: true }).click();
    await Promise.all([
      f.page.waitForResponse(response => new URL(response.url()).pathname === guestPrefix + "draft"),
      button(f.page, "평가표 초안 보기").click(),
    ]);
    const draft = f.calls.find(c => c.action === "draft");
    expect(draft?.status).toBe(200);
    await button(f.page, "로그인하고 이어서 저장").click();
    await f.page.waitForURL("**/login?next=/tools/risk-ledger");
    const packet = await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "null") as { answers: Json; requestId: string }, carryKey);
    const presence = Object.fromEntries(rows.filter(row => jobIdOf(row) === jobIdOf(rows[0])).map(row => [row.key, "no"]));
    const excluded = Object.keys(presence).length;
    const expectedSelection = { business: "91002", typeId: "korean",
      jobs: ["T07285", "T07286", "T07287", "T07288", "T07289", "T07290"] };
    const finalAnswers = { ...expectedSelection, presence };
    expect(draft?.input.answers).toEqual(finalAnswers);
    // delta_19 1·2항: 보관본은 위험 문장마다 마지막 표시도 함께 잇는다.
    const answers = (id: "key" | "hazard") => Object.fromEntries(rows.map(row => [
      row[id], { source: "proposal", value: presence[row.key] ?? "unanswered" },
    ]));
    expect(packet.answers).toEqual({ ...expectedSelection, rowAnswers: answers("key"), lastAnswers: answers("hazard") });
    await f.member();
    // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
    await button(f.page, "여기에 저장").waitFor();
    expect(f.calls.filter(c => c.action === "first-time")).toHaveLength(0);
    await button(f.page, "여기에 저장").click();
    await expect.poll(() => f.calls.filter(c => c.action === "first-time").length).toBe(1);
    const save = f.calls.find(c => c.action === "first-time");
    expect(save).toMatchObject({ method: "POST", status: 201, input: { requestId: packet.requestId } });
    expect(save?.input.answers).toEqual(finalAnswers);
    expect(save?.output).toMatchObject({ rowCount: rows.length - excluded, excluded });
    await f.page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(await f.page.evaluate(key => sessionStorage.getItem(key), carryKey)).toBeNull();
  });

  it("6 예전 음식점 v1 이어쓰기는 원래 선택과 있음·없음 답을 한 번 저장한다", async () => {
    const f = await open({ guest: true });
    const answers = { business: "korean", jobs: ["cooking"], presence: {} };
    const oldPreview = await handleGuestFirstTime({ method: "POST", action: "preview", body: { answers }, clientKey: randomUUID() },
      { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) });
    expect(oldPreview.status).toBe(200);
    const rows = oldPreview.body.rows as Preview[];
    expect(rows.length).toBeGreaterThan(1);
    const presence = { [rows[0].key]: "no", [rows[1].key]: "yes" };
    const requestId = randomUUID();
    // delta_12 §2: use current answer storage while retaining exact exclusion, ID and result checks.
    const rowAnswers = Object.fromEntries(Object.entries(presence).map(([key, value]) => [key, { value, source: "proposal" }]));
    await f.page.evaluate(({ key, answers, requestId }) => sessionStorage.setItem(key,
      JSON.stringify({ v: 3, savedAt: Date.now(), answers, requestId })), { key: carryKey, answers: { ...answers, rowAnswers }, requestId });
    await f.member();
    // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
    await button(f.page, "여기에 저장").waitFor();
    expect(f.calls.filter(c => c.action === "first-time")).toHaveLength(0);
    await button(f.page, "여기에 저장").click();
    await expect.poll(() => f.calls.filter(c => c.action === "first-time").length).toBe(1);
    const save = f.calls.find(c => c.action === "first-time")!;
    expect(save).toMatchObject({ status: 201, input: { requestId } });
    expect(save.input.answers).toEqual({ ...answers, presence });
    expect(save.output).toMatchObject({ rowCount: rows.length - 1, excluded: 1 });
    expect(await f.page.evaluate(key => sessionStorage.getItem(key), carryKey)).toBeNull();
    await f.page.reload();
    expect(f.calls.filter(c => c.action === "first-time")).toHaveLength(1);
  });

  it("6 새 한식당 유형에서도 기존과 같은 6개 일의 추천 대책이 채워져 있다", async () => {
    const f = await open({ guest: true });
    const legacy = await handleGuestFirstTime({ method: "POST", action: "preview", clientKey: randomUUID(),
      body: { answers: { business: "korean", jobs: ["storage", "prep", "cooking", "serving", "washing", "waste"] } } },
      { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) });
    expect(legacy.status).toBe(200);
    const oldRows = legacy.body.rows as Preview[];
    await f.find("밥집");
    const preview = await f.pick(resultButtons(f.page).first());
    const newRows = preview.output.rows as Preview[];
    const missing = (rows: Preview[]) => rows.filter(row => !row.controlMeasure.trim());
    writeFileSync(join(logs, "korean-defaults-comparison.json"), JSON.stringify({
      legacy: { total: oldRows.length, missing: missing(oldRows) },
      type: { total: newRows.length, request: preview.input.answers, missing: missing(newRows) },
    }, null, 2));
    expect(oldRows.length).toBeGreaterThanOrEqual(8);
    expect(missing(oldRows)).toHaveLength(0);
    expect(newRows.length).toBeGreaterThanOrEqual(8);
    expect(missing(newRows).map(row => row.key)).toHaveLength(0);
  });

  it("7 검색으로 고른 온라인 장사의 초기 위험은 검수본에 속하며 8개 이상이다", async () => {
    const f = await open({ guest: true });
    await f.find("스마트스토어");
    const preview = await f.pick(resultButtons(f.page).first());
    const type = reviewed.find(group => group.ksic === "4791")!.types[0];
    const reviewedJobs = updatedJobs(type);
    const rows = preview.output.rows as Preview[];
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(new Set(rows.map(row => row.key)).size).toBe(rows.length);
    for (const row of rows) {
      expect(reviewedJobs.filter(job => job.name === row.job).flatMap(job => job.hazards.map(hazard => hazard.hazard)), row.job).toContain(row.hazard);
    }
    for (const hazard of reviewedJobs.flatMap(job => job.hazards.filter(h => h.source === "new"))) {
      expect(rows).toContainEqual(expect.objectContaining({ hazard: hazard.hazard, controlMeasure: hazard.measure }));
    }
  });

  it("1·7 검수본 84개 유형마다 해당 유형의 일과 위험을 돌려준다", { timeout: 90_000 }, async () => {
    const catalog = industryOptions.flatMap((industry: IndustryOption) =>
      (industry.types ?? []).map(type => ({ business: industry.id, type })));
    const cases = reviewed.flatMap(group => group.types.map(type => ({ ksic: group.ksic, type })));
    expect(cases).toHaveLength(84);
    const extras = { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) };
    const evidence = [];
    for (const { ksic, type } of cases) {
      const entries = catalog.filter(entry => entry.type.label === type.label);
      expect.soft(entries.map(entry => entry.business), type.label).toHaveLength(1);
      if (entries.length !== 1) continue;
      const { business, type: selected } = entries[0];
      const clientKey = randomUUID();
      const input = { business, typeId: selected.id };
      const work = await handleGuestFirstTime({ method: "POST", action: "jobs", body: input, clientKey }, extras);
      expect.soft(work.status, type.label + " jobs").toBe(200);
      if (work.status !== 200) continue;
      const jobs = (work.body.jobs as JobOption[]).filter(job => job.initial).flatMap(job => job.codes ?? [job.id]);
      const preview = await handleGuestFirstTime({ method: "POST", action: "preview",
        body: { answers: { ...input, jobs } }, clientKey }, extras);
      expect.soft(preview.status, type.label + " preview").toBe(200);
      if (preview.status !== 200) continue;
      const rows = preview.body.rows as Preview[];
      const reviewedJobs = updatedJobs(type);
      const missing = reviewedJobs.flatMap(job => job.hazards.filter(hazard => hazard.source === "new"))
        .filter(hazard => !rows.some(row => row.hazard === hazard.hazard && row.controlMeasure === hazard.measure))
        .map(hazard => hazard.hazard);
      const foreignJobs = [...new Set(rows.map(row => row.job).filter(job => reviewedJobs.length &&
        !reviewedJobs.some(own => own.name === job)
        && !(selected.id === "clinic" && ["접수·대기 안내", "진료실 소독"].includes(job))
        && !(selected.id === "repair" && type.label === "카센터" && job === "고장 진단·부품 교환과 정비")))];
      evidence.push({ ksic, label: type.label, business, typeId: selected.id, jobs: jobs.length, risks: rows.length, missing, foreignJobs });
      expect.soft(rows.length, type.label).toBeGreaterThanOrEqual(8);
      expect.soft([...new Set(rows.map(jobIdOf).filter(id => !jobs.includes(id)))], type.label + " 선택 밖 공정").toEqual([]);
      expect.soft(missing, type.label + " 빠진 검수 문장").toEqual([]);
      expect.soft(foreignJobs, type.label + " 검수본 밖 일").toEqual([]);
    }
    writeFileSync(join(logs, "owner-types-84.json"), JSON.stringify(evidence, null, 2));
  });

  it("11 §2 참고표 조회 오류는 부분 응답을 숨기고 같은 답으로 미리보기와 초안을 다시 받을 수 있다", async () => {
    const f = await open({ guest: true, failLibrary: true });
    await f.find("감정 사무소");
    const failed = await f.pick(resultButtons(f.page).first(), 500);
    const message = "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요.";
    const failure = { ok: false, code: "INTERNAL", message };
    expect(failed.output).toEqual(failure);
    await f.page.getByText(message, { exact: true }).waitFor();
    expect(await button(f.page, "평가표 초안 보기").count()).toBe(0);
    f.setLibraryFailure(false);
    const preview = await f.pick(resultButtons(f.page).first());
    expect(preview.input).toEqual(failed.input);
    const newHazard = "고객 상담 창구에서 서류를 자르거나 봉투를 열다 커터칼이나 종이 모서리에 손을 벨 위험";
    expect(f.libraryFailures()).toBeGreaterThan(0);
    expect(preview.output.rows).toContainEqual(expect.objectContaining({ hazard: newHazard }));
    const draft = async () => {
      await Promise.all([
        f.page.waitForResponse(response => new URL(response.url()).pathname === guestPrefix + "draft"),
        button(f.page, "평가표 초안 보기").click(),
      ]);
      return f.calls.filter(c => c.action === "draft").at(-1)!;
    };
    f.setLibraryFailure(true);
    const failedDraft = await draft();
    expect(failedDraft.status).toBe(500);
    expect(failedDraft.output).toEqual(failure);
    expect(await f.page.getByRole("table", { name: "평가표 초안" }).count()).toBe(0);
    await f.page.getByText(message, { exact: true }).waitFor();
    f.setLibraryFailure(false);
    const healthyDraft = await draft();
    expect(healthyDraft.status).toBe(200);
    expect(healthyDraft.input).toEqual(failedDraft.input);
    await f.page.getByRole("table", { name: "평가표 초안" }).getByText(newHazard, { exact: true }).waitFor();
  });

  it("8 실제 스크립트·검색 묶음·선택 API 응답을 확인한다", async () => {
    const f = await open({ guest: true });
    const script = f.page.waitForResponse(r => new URL(r.url()).pathname === "/qa.js");
    await f.page.reload();
    const response = await script;
    expect(response.ok()).toBe(true);
    const js = await response.text();
    expect(js).toContain("스마트스토어");
    const needles = reviewed.flatMap(group => group.types.flatMap(type => type.jobs.flatMap(job => job.hazards
      .filter(hazard => hazard.source === "new").map(hazard => hazard.hazard))));
    for (const hazard of new Set(needles)) expect(js).not.toContain(hazard);
    expect(js).not.toMatch(/["']T07298["']\s*,\s*["']T07303["']/u);
    for (const text of [
      "물품을 들여올 때 바닥이 젖어 발이 미끄러지거나 통로에 놓인 짐에 걸려 넘어질 수 있다.",
      "플랩 캐리지 롤러 고정핀을 뒤로 당기다 1.5m 작업대에서 중심을 잃고 떨어질 위험",
    ]) expect.soft(js.includes(text), text).toBe(false);

    const output = await build({ configFile: false, envDir: false, publicDir: false, logLevel: "error",
      build: { write: false, lib: { entry: resolve("lib/risk-v0/first-time/industry-options.ts"), formats: ["es"] },
        rolldownOptions: { input: { options: resolve("lib/risk-v0/first-time/industry-options.ts"),
          matching: resolve("lib/risk-v0/first-time/industry-search.ts") } } } });
    const outputs = Array.isArray(output) ? output : [output];
    const code = outputs.flatMap(build => "output" in build ? build.output : [])
      .flatMap(chunk => chunk.type === "chunk" ? [chunk.code] : []).join("\n");
    expect(code).toContain("스마트스토어");
    const bytes = gzipSync(code).length;
    console.info("QA8 gzip bytes: browser script=" + gzipSync(js).length + ", search modules=" + bytes);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(60_000);

    await f.find("스마트스토어");
    expect(actions(f.calls)).toEqual([]);
    await f.pick(resultButtons(f.page).first());
    expect(actions(f.calls).map(c => [c.action, c.status])).toEqual([["jobs", 200], ["preview", 200]]);
    for (const call of actions(f.calls)) {
      const body = JSON.stringify(call.output);
      console.info("QA8 response " + call.action + ": " + Buffer.byteLength(body) + " bytes, gzip=" + gzipSync(body).length);
      expect(body).not.toContain("샴푸대 옆의 물기나 젖은 머리카락을 밟아 넘어질 위험");
      expect(Object.keys(call.output).sort()).toEqual(call.action === "jobs"
        ? ["jobs", "ok"] : expect.arrayContaining(["ok", "rows"]));
    }
  });

  it.each([
    ["중식 음식점업", "91002", "56121", "중식당"],
    ["자동차 세차업", "21847", "95213", "세차장"],
  ])("9 번호 조회 %s / %s / %s 결과에서 %s을 맨 위에서 한 번 고른다", async (name, code, ksic, label) => {
    const f = await open({ workplace: { name, code, ksic } });
    await f.find("123-45-67891");
    await button(f.page, "사업자번호로 찾기").click();
    await button(f.page, /^QA 조회 사업장/).click();
    expect(f.calls.filter(c => c.action === "workplace").map(c => [c.method, c.input, c.status]))
      .toEqual([["POST", { bizNo: "123-45-67891" }, 200]]);
    expect(f.lookupNumbers).toEqual(["1234567891"]);
    const group = f.page.getByRole("group", { name: "조회한 업종과 가까워요" });
    await group.getByRole("button").first().click();
    await f.page.getByRole("heading", { name: question, exact: true }).waitFor();
    expect(f.calls.filter(c => c.action === "first-time-jobs" || c.action === "first-time-preview")).toHaveLength(0);
    const choices = resultButtons(f.page);
    expect(await choices.first().getAttribute("aria-label")).toBe(label);
    const typeButtons = f.page.getByRole("group", { name: "사업 유형" }).getByRole("button");
    expect(await typeButtons.last().innerText()).toBe("여기에 없어요");
    expect(await button(f.page, "여러 가지 해요").count()).toBe(0);
    const preview = await f.pick(button(f.page, label));
    expect((preview.output.rows as Preview[]).length).toBeGreaterThanOrEqual(8);
    expect(f.calls.filter(c => c.action === "first-time-jobs")).toHaveLength(1);
    expect(f.calls.filter(c => c.action === "first-time-preview")).toHaveLength(1);
    expect(await f.page.getByRole("heading", { name: question, exact: true }).count()).toBe(0);
  });

  const craft = olderTypes.flatMap(group => group.types.filter(type => type.label.includes("공방")).map(type => type.label));
  it.each([
    ["건설사", ["건축공사", "토목·굴착공사"]], ["건설회사", ["건축공사", "토목·굴착공사"]],
    ["공방", craft], ["객실임대", ["숙박업소", "주택·상가 임대"]], ["화물차", ["화물차 운송", "개인 용달"]],
  ] as const)("10 넓은 말 %s의 후보가 각각의 일 예시와 함께 보인다", async (term, expected) => {
    const f = await open();
    await f.find(term);
    const results = await clickedResults(f.page);
    const examples = [];
    for (const title of expected) {
      const matches = results.filter(result => result.title.replace("건축 공사", "건축공사") === title);
      expect.soft(matches, title).toHaveLength(1);
      expect.soft(matches[0]?.examples.length, title).toBeGreaterThanOrEqual(2);
      expect.soft(matches[0]?.examples.length, title).toBeLessThanOrEqual(3);
      examples.push(matches[0]?.examples.join(" / "));
    }
    expect(new Set(examples).size).toBe(expected.length);
    expect(actions(f.calls)).toEqual([]);
  });

  it("10 건축공사 선택은 조적·미장만 하는 업종으로 보내지 않는다", async () => {
    const f = await open();
    await f.find("건설회사");
    const option = resultButtons(f.page).filter({ hasText: /^건축\s*공사/u });
    const request = f.page.waitForRequest(r => new URL(r.url()).pathname === ledgerPrefix + "first-time-jobs", { timeout: 5_000 });
    await option.click();
    expect((await request).postDataJSON()).not.toMatchObject({ business: "C00012" });
  });
});

type CopyRow = { id: string; hazard: string; measures: string[] };
type CopyReport = { rows: { id: string; verdict: string; sentences: { field: string; verdict: string }[] }[] };

it("11 지정된 14건의 예전 문장이 실패하고 새 문장이 같은 KRAS 검사에서 통과한다", { timeout: 90_000 }, () => {
  const reference = join(source, "kras");
  const fixList = [...readFileSync(join(reference, "fix14.txt"), "utf8").matchAll(/"id": "([^"]+)"/gu)].map(match => match[1]);
  expect(fixList).toHaveLength(14);
  const fitFile = "lib/risk-v0/first-time/industry-fit.json";
  const koshaFile = "lib/risk-v0/first-time/kosha-industries.json";
  const base = (file: string) => JSON.parse(execFileSync("git", ["show", "2fd0c4e1:" + file],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })) as unknown;
  type Fit = { pairs: { industry: string; sentence?: { hazard?: string; measures?: string[] } }[] };
  type Kosha = { industries: { jobs: { hazards: (Omit<CopyRow, "id"> & { concept: string })[] }[] }[] };
  const oldFit = base(fitFile) as Fit, newFit = read<Fit>(".", fitFile);
  const oldKosha = base(koshaFile) as Kosha, newKosha = read<Kosha>(".", koshaFile);
  const nextKosha = new Map(newKosha.industries.flatMap(i => i.jobs.flatMap(j => j.hazards.map(h => [h.concept, h] as const))));
  const oldRows: CopyRow[] = [], newRows: CopyRow[] = [];
  for (const bin of [...Array.from({ length: 8 }, (_, i) => "fit" + i), "kosha"]) {
    const candidates = read<CopyRow[]>(reference, "cand_" + bin + ".json");
    const reports = read<CopyReport>(reference, "rep_" + bin + ".json").rows;
    for (const [i, report] of reports.entries()) {
      if (report.verdict !== "FAIL" || !fixList.includes(report.id)) continue;
      const old = candidates[i];
      expect(old.id).toBe(report.id);
      let revised: CopyRow;
      if (bin === "kosha") {
        const id = old.id.split("/").at(-1)!;
        const original = oldKosha.industries.flatMap(x => x.jobs.flatMap(job => job.hazards)).find(h => h.concept === id);
        expect(original?.hazard).toBe(old.hazard);
        revised = { ...nextKosha.get(id)!, id: old.id };
      } else {
        const [, , industry, field] = old.id.split("/");
        const slot = oldFit.pairs.findIndex(pair => pair.industry === industry && (field === "#h"
          ? pair.sentence?.hazard === old.hazard : pair.sentence?.measures?.includes(old.hazard)));
        expect(slot, old.hazard).toBeGreaterThanOrEqual(0);
        const before = oldFit.pairs[slot].sentence!;
        const after = newFit.pairs[slot].sentence!;
        expect(newFit.pairs[slot].industry).toBe(industry);
        const sentence = field === "#h" ? after.hazard : after.measures?.[before.measures!.indexOf(old.hazard)];
        expect(sentence, old.id).toBeTruthy();
        revised = { id: old.id, hazard: sentence!, measures: [] };
      }
      const sentences = (row: CopyRow) => [row.hazard, ...row.measures];
      for (const failed of report.sentences.filter(s => s.verdict === "FAIL")) {
        const index = failed.field === "hazard" ? 0 : Number(failed.field.slice(7)) + 1;
        expect(sentences(revised)[index], report.id).not.toBe(sentences(old)[index]);
      }
      const id = bin + ":" + old.id;
      oldRows.push({ ...old, id });
      newRows.push({ ...revised, id });
    }
  }
  expect(oldRows.map(row => row.id.split(":").slice(1).join(":")).sort()).toEqual(fixList.sort());
  mkdirSync(logs, { recursive: true });
  const candidate = join(logs, "kras-sentences.json"), report = join(logs, "kras-overlap.json");
  writeFileSync(candidate, JSON.stringify([...oldRows.map(row => ({ ...row, id: "before:" + row.id })),
    ...newRows.map(row => ({ ...row, id: "after:" + row.id }))]));
  execFileSync(process.env.QA8_PYTHON ?? "python", ["-B", "scripts/kras/library_overlap.py",
    "--std", join(kras, "raw/std_factors.json"), "--con", join(kras, "raw/construction_factors.json"),
    "--laws", join(kras, "raw/laws.json"), "--allow", join(kras, "allow.txt"), "--cand", candidate, "--out", report],
    { timeout: 60_000, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  const results = read<CopyReport>(logs, "kras-overlap.json").rows;
  for (const row of oldRows) expect.soft(results.find(r => r.id === "before:" + row.id)?.verdict, row.id).toBe("FAIL");
  for (const row of newRows) expect.soft(results.find(r => r.id === "after:" + row.id)?.verdict, row.id).toBe("PASS");
  console.info("QA8 KRAS overlap evidence: " + report);
  const dbChanges = execFileSync("git", ["diff", "--name-only", "2fd0c4e1", "--", "supabase", "data/safety-knowledge"], { encoding: "utf8" });
  expect(dbChanges.trim()).toBe("");
});

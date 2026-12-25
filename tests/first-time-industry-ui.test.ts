import { removeEveryRow } from "./helpers/proposal-page";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { build } from "vite";
import type { Page } from "playwright";
import { connectLocalNextBrowserHarness } from "./helpers/isolated-next-browser-harness";

const nextOrigin = process.env.FIRST_TIME_UI_NEXT_ORIGIN;
const path = "evaluation/first-time-industry-ui";
type Process = { code: string; name: string };
const snapshot: { reports: { business: string; processes: Process[] }[] } = JSON.parse(readFileSync("evaluation/first-time-all-industries/repro-all.json", "utf8"));
const jobs = snapshot.reports.find(row => row.business === "90101")!.processes.map(p => ({ id: p.code, label: p.name }));
const candidates = Array.from({ length: 5 }, (_, i) => ({ concept: "C-" + i, hazard: "세척 중 미끄러짐 " + (i + 1) }));

describe("처음 만들어요 업종 선택 화면", () => {
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;
  let html: string;
  beforeAll(async () => {
    const result = await build({ envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Flow", formats: ["iife"] } } });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Missing test bundle");
    const js = bundle.output.find(o => o.type === "chunk");
    const css = bundle.output.find(o => o.type === "asset" && o.fileName.endsWith(".css"));
    if (!js || css?.type !== "asset") throw new Error("Missing component or stylesheet");
    html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css.source}</style><div id="root"></div><script>window.process={env:{},browser:true};</script><script>${js.code.replace(/<\/script/gi, "<\\/script")}</script></html>`;
    harness = await connectLocalNextBrowserHarness(nextOrigin ?? "http://127.0.0.1");
  }, 60000);
  afterAll(async () => { await harness?.stop(); });
  async function open(page: Page, enabled: boolean, requests: Record<string, unknown>[], guest = false) {
    page.on("pageerror", error => console.error(error.message));
    page.setDefaultTimeout(nextOrigin ? 12000 : 3500);
    page.setDefaultNavigationTimeout(35000);
    const livePage = Boolean(nextOrigin) && enabled && !guest;
    if (livePage) await page.addInitScript(() => {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "fixture-token", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: "worker", aud: "authenticated", user_metadata: {}, app_metadata: {} } }));
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== harness.baseUrl) return route.abort();
      if (livePage && !url.pathname.startsWith("/api/risk-v0/ledger/")) return route.continue();
      const pathname = url.pathname.replace(/^\/api\/risk-v0\/ledger/u, "");
      if (livePage) {
        const cycle = { id: "cycle", cycle_label: "최초 평가", assessment_type: "initial", status: "draft" };
        const workspace: Record<string, unknown> = {
          "/context": { organizations: [{ id: "org", name: "합성 조직", sites: [{ id: "site", name: "합성 현장" }] }] },
          "/cycles": { cycles: requests.length ? [cycle] : [] }, "/assessments": { cycle, assessments: [], bindings: [], scales: [] },
          "/scales": { builtins: [], registered: [] }, "/actions": { actions: [] }, "/decisions": { decisions: [] },
          "/records": { participation: [], sharing: [], tbmCards: [] },
          "/quality": { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }, "/usage": {}
        };
        if (pathname in workspace) return route.fulfill({ json: workspace[pathname] });
      }
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      if (pathname === "/brand/ClawMark.svg") return route.fulfill({ path: "public/brand/ClawMark.svg" });
      if (pathname === "/workplace") return route.fulfill({ json: { ok: true, rows: [{ name: "우리 사업장", address: "합성 주소", headcount: 7, band: "5to49", industry: "건물등의종합관리사업", restaurant: false }] } });
      if (pathname === "/first-time-jobs") {
        const { business, typeId } = route.request().postDataJSON();
        return route.fulfill({ json: { jobs: (business === "91002" && typeId) || business === "C00000"
          ? await firstTimeJobs(business, undefined, typeId) : jobs.map(j => ({ ...j, initial: true })) } });
      }
      if (pathname === "/first-time-preview") return route.fulfill({ json: { customJobCandidates: candidates, rows: [{ key: jobs[0].id + ":C-X", job: jobs[0].label, group: "C-X", question: "넘어짐 위험", hazard: "바닥에서 넘어져요", controlMeasure: "물기를 닦아요" }] } });
      if (pathname === "/first-time") {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: { cycleId: "cycle", cycleLabel: "최초 평가", rowCount: 2, needsCheck: 2, unreviewedCount: 2, excluded: 0 } });
      }
      return route.abort();
    });
    await page.goto(harness.baseUrl + (livePage ? "/tools/risk-ledger" : guest ? "/#guest" : enabled ? "/" : "/#off"));
    if (livePage) {
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    }
  }
  const industrySearch = (page: Page) => page.getByRole("searchbox", { name: "업종 검색" });
  const recommended = (page: Page) => page.getByRole("group", { name: "조회한 업종과 가까워요" });
  const workplaces = (page: Page) => page.getByRole("list", { name: "조회한 사업장" });
  async function lookupWorkplace(page: Page, number = "1234567890") {
    await industrySearch(page).fill(number);
    await page.getByRole("button", { name: "사업자번호로 찾기" }).click();
  }
  async function selectMatchingWorkplace(page: Page) {
    await lookupWorkplace(page);
    await workplaces(page).getByRole("button", { name: /우리 사업장/ }).click();
    await recommended(page).getByRole("button", { name: /건물 관리/ }).waitFor();
  }

  async function openBuildingJobs(page: Page) {
    await page.getByRole("button", { name: "건물 관리사무소", exact: true }).click();
    await page.getByRole("button", { name: "일 더하거나 빼기" }).click();
  }

  it("건설사는 건축공사 한 번 선택으로 기본 일만 제안한다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await open(page, true, []);
      const suggest = createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true });
      await page.route("**/first-time-preview", async route => {
        const { answers } = route.request().postDataJSON();
        await route.fulfill({ json: await firstTimePreview({ answers, suggest }) });
      });
      for (const query of ["건설사", "건설회사"]) {
        await industrySearch(page).fill(query);
        const building = page.getByRole("button", { name: /^건축공사/ });
        await building.waitFor();
        const results = building.locator("..").getByRole("button");
        expect(await results.allTextContents()).toEqual([expect.stringMatching(/^건축공사/), expect.stringMatching(/^토목·굴착공사/)]);
        expect(await results.nth(0).getAttribute("class")).toBe(await results.nth(1).getAttribute("class"));
      }
      await page.getByRole("button", { name: /^건축공사/ }).click();
      await page.getByText("위험 32개를 담았어요", { exact: true }).waitFor();
      expect(await page.locator("body").innerText()).toContain("건축공사");
      expect(await page.locator("body").innerText()).not.toMatch(/조적·미장·견출|C00012|0개 뺌/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally { await page.close(); }
  });

  it("shows the shared hazards under the remaining jobs and restores the original proposal", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const suggest = createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true });
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, []);
      await page.route("**/first-time-jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      await page.route("**/first-time-preview", async route => {
        const { answers } = route.request().postDataJSON();
        await route.fulfill({ json: await firstTimePreview({ answers, suggest }) });
      });
      await industrySearch(page).fill("납품 도매상");
      await button(/^납품 도매상/).click();
      const heading = page.getByRole("heading", { name: "위험 33개를 담았어요" });
      await heading.waitFor();
      const before = await button(/· 위험/).allTextContents();
      expect(before.join(" ")).not.toContain("개 넣음");
      const notice = page.getByText("뺀 일에 있던 위험 중 8개는 다른 일에도 있어 남겨 두었어요");
      for (const remove of [true, false]) {
        await button("일 더하거나 빼기").click();
        await page.getByRole("checkbox", { name: /^입고 및 검수/ }).click();
        await button("다음").click();
        if (remove) {
          await notice.waitFor();
          expect(await page.getByRole("heading", { name: "위험 30개를 담았어요" }).count()).toBe(1);
        } else {
          await heading.waitFor();
          expect(await notice.count()).toBe(0);
          expect(await button(/· 위험/).allTextContents()).toEqual(before);
        }
      }
    } finally { await page.close(); }
  });

  it.each([
    { search: "신협", pick: /^신협/, hazard: "출입구 매트가 들뜨거나 바닥이 젖으면 발이 걸리거나 미끄러질 위험",
      first: /^창구 고객 안내/, second: /^조합원 가입/, begin: "first off" },
    { search: "봉제", pick: /^봉제/, hazard: "", first: /봉제 공장 · 봉제/, second: /봉제 공장 · 재단/, begin: "both on" }
  ])("the last mark on a shared hazard survives every job change ($search)", async ({ search, pick, hazard, first, second, begin }) => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const suggest = createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true });
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
    let shown: { key: string; job: string; hazard: string; alsoIn?: string[] }[] = [];
    const requests: Record<string, unknown>[] = [];
    const change = async (jobs: [RegExp, boolean][]) => {
      await button("일 더하거나 빼기").click();
      for (const [name, on] of jobs) await page.getByRole("checkbox", { name }).first().setChecked(on);
      await button("다음").click();
      await button("일 더하거나 빼기").waitFor();
    };
    const card = async () => {
      const row = shown.find(item => item.hazard === hazard)!;
      const head = page.getByRole("button", { name: row.job + " · 위험" });
      if (await head.getAttribute("aria-expanded") !== "true") await head.click();
      const text = page.getByText(hazard, { exact: true });
      await text.waitFor();
      return text.locator("xpath=ancestor::*[.//button[normalize-space()='있어요']][1]");
    };
    const press = async (name: string) => (await card()).getByRole("button", { name, exact: true }).click();
    const pressed = async (name: string) => (await card()).getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
    try {
      await open(page, true, requests);
      await page.route("**/first-time-jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      await page.route("**/first-time-preview", async route => {
        const { answers } = route.request().postDataJSON();
        const json = await firstTimePreview({ answers, suggest });
        shown = json.rows;
        await route.fulfill({ json });
      });
      await industrySearch(page).fill(search);
      await button(pick).first().click();
      await button("일 더하거나 빼기").waitFor();
      if (begin === "first off") {
        await change([[first, false]]);
        await press("빼기");
        await change([[first, true], [second, false]]);
        expect(await pressed("빼기")).toBe("true");
        await press("있어요");
        await change([[first, false], [second, true]]);
        expect(await pressed("있어요")).toBe("true");
      } else {
        const cutting = new Set(shown.filter(row => /재단$/.test(row.job)).map(row => row.key.split(":")[0]));
        hazard = shown.find(row => /봉제$/.test(row.job) && row.alsoIn?.some(code => cutting.has(code)))!.hazard;
        await press("있어요");
        await change([[first, false]]);
        expect(await pressed("있어요")).toBe("true");
        await press("빼기");
        await change([[second, false]]);
        await change([[first, true]]);
        expect(await pressed("빼기")).toBe("true");
      }
    } finally { await page.close(); }
  }, 60000);

  it.each([
    { name: "세부 유형이 없는 업종도 같은 문장은 한 줄이고 표시가 문장에 붙는다", business: "10006", typeId: "all" },
    { name: "일을 끈 채 새로고침해도 마지막 표시가 남는다", business: "20204", typeId: "sew" }
  ])("$name", async ({ business, typeId }) => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const suggest = createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true });
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
    let shown: { key: string; job: string; hazard: string; alsoIn?: string[] }[] = [];
    const options = await firstTimeJobs(business, undefined, typeId);
    const codes = (option: (typeof options)[number]) => option.codes ?? [option.id];
    const nameOf = (id: string) => { const option = options.find(item => codes(item).includes(id))!; return option.displayLabel ?? option.label; };
    const jobOf = (key: string) => key.split(":")[0];
    const change = async (changes: [string, boolean][]) => {
      await button("일 더하거나 빼기").click();
      for (const [name, on] of changes) await page.locator("label").filter({ hasText: name }).getByRole("checkbox").and(page.getByRole("checkbox", { name, exact: true })).setChecked(on);
      await button("다음").click();
      await button("일 더하거나 빼기").waitFor();
    };
    const card = async (hazard: string, job: string) => {
      const head = page.getByRole("button", { name: job + " · 위험" });
      if (await head.getAttribute("aria-expanded") !== "true") await head.click();
      const index = shown.filter(row => row.hazard === hazard).findIndex(row => row.job === job);
      const text = page.getByText(hazard, { exact: true });
      await text.first().waitFor();
      return (await text.count() > 1 ? text.nth(index) : text).locator("xpath=ancestor::*[.//button[normalize-space()='있어요']][1]");
    };
    const press = async (hazard: string, job: string, mark: string) => (await card(hazard, job)).getByRole("button", { name: mark, exact: true }).click();
    const pressed = async (hazard: string, job: string, mark: string) => (await card(hazard, job)).getByRole("button", { name: mark, exact: true }).getAttribute("aria-pressed");
    try {
      await open(page, true, []);
      await page.route("**/first-time-jobs", route => route.fulfill({ json: { jobs: options } }));
      await page.route("**/first-time-preview", async route => {
        const json = await firstTimePreview({ answers: route.request().postDataJSON().answers, suggest });
        shown = json.rows;
        await route.fulfill({ json });
      });
      const jobs = options.filter(option => typeId === "all" || option.initial).flatMap(codes);
      await page.evaluate(([key, packet]) => sessionStorage.setItem(key, packet),
        [CARRY_KEY, JSON.stringify({ v: 3, savedAt: Date.now(), answers: { business, typeId, jobs, rowAnswers: {} } })]);
      await page.goto(harness.baseUrl + "/?fixture=marks#resume");
      await button("일 더하거나 빼기").waitFor();
      expect(new Set(shown.map(row => row.hazard)).size).toBe(shown.length);
      const row = shown.find(item => item.alsoIn?.length === 1 && options.some(option => codes(option).includes(item.alsoIn![0])))!;
      const [first, second] = [nameOf(jobOf(row.key)), nameOf(row.alsoIn![0])];
      await press(row.hazard, row.job, "빼기");
      await change([[first, false], [second, false]]);
      expect(shown.some(item => item.hazard === row.hazard)).toBe(false);
      await page.reload();
      await button("일 더하거나 빼기").waitFor();
      await change([[second, true]]);
      const back = shown.find(item => item.hazard === row.hazard)!;
      expect(await pressed(back.hazard, back.job, "빼기")).toBe("true");
    } finally { await page.close(); }
  }, 60000);

  it("keeps name search, alternatives and a ranked workplace choice on one mobile path", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 360, height: 800 } });
    try {
      await open(page, true, []);
      const search = industrySearch(page);
      await search.fill("화물차");
      await page.getByRole("button", { name: /^화물차 운송.*거점 간 운송/ }).waitFor();
      await page.getByRole("button", { name: /^개인 용달.*배차/ }).waitFor();
      await search.fill("건설회사");
      await page.getByRole("button", { name: /^건축공사.*거푸집.*철근/ }).waitFor();
      await page.getByRole("button", { name: /^토목·굴착공사.*굴착면/ }).waitFor();
      await search.fill("미용싫");
      await page.getByText("비슷한 사업", { exact: true }).waitFor();
      await page.getByRole("button", { name: /^미용실.*샴푸/ }).waitFor();
      await search.fill("해당없음xyz");
      await page.getByText("자주 찾는 사업", { exact: true }).waitFor();
      expect(await page.getByRole("button", { name: /^(한식당|카페|미용실|온라인 쇼핑몰|학원·공부방|화물 운송)/ }).count()).toBe(6);
      expect(await page.locator("body").innerText()).not.toMatch(/S-[a-f0-9]{16}|T\d{5}|91002/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
      await page.getByRole("button", { name: "사업자번호로 찾기" }).click();
      expect(await search.inputValue()).toBe("");
      await page.route("**/workplace", route => route.fulfill({ json: { ok: true, rows: [
        { name: "합성 커피점", address: "합성 주소", industry: "커피 전문점", industryCode: "91002",
          ksicCode: "56221", headcount: null, band: "unknown", restaurant: true }
      ] } }));
      await lookupWorkplace(page);
      await workplaces(page).getByRole("button", { name: /합성 커피점/ }).click();
      await recommended(page).getByRole("button").first().click();
      await page.getByRole("heading", { name: "어떤 곳인가요?" }).waitFor();
      const first = page.getByRole("group", { name: "사업 유형" }).getByRole("button").first();
      expect(await first.getAttribute("aria-label")).toBe("카페");
      await page.route("**/first-time-jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      const preview = page.waitForRequest("**/first-time-preview");
      await first.click();
      expect((await preview).postDataJSON().answers).toMatchObject({ business: "91002", typeId: "cafe" });
    } finally { await page.close(); }
  }, 30000);

  it("opens a business type directly, then toggles an entire group without losing other codes", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await open(page, true, []);
      const previews: string[][] = [];
      await page.route("**/first-time-jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      await page.route("**/first-time-preview", route => {
        const { jobs, typeId } = route.request().postDataJSON().answers;
        expect(typeId).toBe("supply");
        previews.push(jobs);
        return route.fulfill({ json: { rows: [{ key: jobs[0] + ":C-X", job: "수주", group: "C-X",
          question: "확인", hazard: "넘어짐", controlMeasure: "정리" }] } });
      });
      await industrySearch(page).fill("헤어-샵");
      await page.getByRole("button", { name: /미용실.*개인및가사서비스업/ }).waitFor();
      await industrySearch(page).fill("도매");
      await page.getByRole("button", { name: /납품 도매상/ }).click();
      const edit = page.getByRole("button", { name: "일 더하거나 빼기" });
      await edit.click();
      expect(previews[0]).toHaveLength(9);
      await page.getByText("고른 일 5개", { exact: true }).waitFor();
      expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(5);
      await page.getByRole("checkbox", { name: /입고.*검수/ }).uncheck();
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await edit.waitFor();
      expect(previews[1]).toEqual(previews[0].filter(id => !["T07298", "T07303"].includes(id)));
      expect(await page.locator("body").innerText()).not.toMatch(/T07\d{3}|S-[a-f0-9]{16}/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally { await page.close(); }
  }, 30000);

  it("asks for a reviewed restaurant type from the other-restaurant shortcut", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      let previews = 0;
      await page.route("**/first-time-guest/preview", route => { previews++; return route.fulfill({ json: { rows: [] } }); });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await page.getByRole("button", { name: /^그 밖의 음식점/ }).click();
      await page.getByRole("heading", { name: "어떤 곳인가요?" }).waitFor();
      expect(await page.getByRole("group", { name: "사업 유형" }).getByRole("button", { name: "카페" }).count()).toBe(1);
      expect(previews).toBe(0);
    } finally { await page.close(); }
  });

  it("keeps a removed risk when the same restaurant type is picked again", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      await page.route("**/first-time-guest/jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      await page.route("**/first-time-guest/preview", route => {
        const { jobs } = route.request().postDataJSON().answers;
        return route.fulfill({ json: { rows: [{ key: jobs[0] + ":C-X", job: "일", group: "C-X", question: "확인", hazard: "넘어짐", controlMeasure: "정리" }] } });
      });
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const pick = async (type: string) => {
        await page.getByRole("button", { name: /^그 밖의 음식점/ }).click();
        await page.getByRole("group", { name: "사업 유형" }).getByRole("button", { name: type }).click();
        await button("일 더하거나 빼기").waitFor();
      };
      const back = async () => {
        await button("일 더하거나 빼기").click();
        await button("이전").click();
        await page.getByRole("heading", { name: "어떤 곳인가요?" }).waitFor();
        await button("이전").click();
      };
      const removed = () => page.locator("button", { hasText: /^빼기$/ }).first().getAttribute("aria-pressed");
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await pick("카페");
      const fold = page.locator("button[aria-expanded=false]");
      while (!await page.locator("button", { hasText: /^빼기$/ }).count() && await fold.count()) await fold.first().click();
      await page.locator("button", { hasText: /^빼기$/ }).first().click();
      expect(await removed()).toBe("true");
      await back();
      await pick("카페");
      expect(await removed()).toBe("true");
    } finally { await page.close(); }
  }, 30000);

  it("offers direct entry without a guest lookup for a reviewed industry", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      let previews = 0;
      await page.route("**/first-time-guest/jobs", async route => {
        const { business, typeId } = route.request().postDataJSON();
        await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
      });
      await page.route("**/first-time-guest/preview", route => { previews++; return route.fulfill({ json: { rows: [] } }); });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await industrySearch(page).fill("음식및숙박업");
      await page.getByRole("button", { name: /음식및숙박업/ }).click();
      await page.getByRole("heading", { name: "어떤 곳인가요?" }).waitFor();
      expect(await page.getByRole("button", { name: "여러 가지 해요" }).count()).toBe(0);
      await page.getByText("주로 하는 것 하나를 골라 주세요. 다른 일은 다음 화면에서 더할 수 있어요").waitFor();
      await page.getByRole("button", { name: "여기에 없어요" }).click();
      await page.getByLabel("일 이름", { exact: true }).fill("매장 정리");
      expect(previews).toBe(0);
      expect(await page.getByRole("checkbox").count()).toBe(0);
      const request = page.waitForRequest("**/first-time-guest/preview");
      await page.getByRole("button", { name: "다음", exact: true }).click();
      expect((await request).postDataJSON().answers).toEqual({ business: "91002", jobs: [], customJob: "매장 정리", customOnly: true });
    } finally { await page.close(); }
  }, 30000);

  it("조회 응답의 산재 코드가 업종명과 다르면 코드 업종 하나만 표시한다(낱말 맞추기 없음)", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: true, rows: [
        { name: "합성 사업장", address: "합성 주소", industry: "그 외 기타 일반목적용 기계 제조업",
          industryCode: "21831", ksicCode: "29199", headcount: null, band: "unknown", restaurant: false }
      ] } }));
      await lookupWorkplace(page);
      await workplaces(page).getByRole("button", { name: /합성 사업장/ }).click();
      const buttons = recommended(page).getByRole("button");
      await buttons.first().waitFor();
      const labels = await buttons.allTextContents();
      expect(labels).toHaveLength(1);
      expect(labels[0]).toContain("일반산업용기계장치");
    } finally { await page.close(); }
  });

  it("공단 업종과 가까운 업종이 없으면 직접 선택을 안내하고 검색하면 안내를 지운다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: true, rows: [
        { name: "합성 사업장", address: "합성 주소", industry: null, headcount: null, band: "unknown", restaurant: false }
      ] } }));
      await lookupWorkplace(page);
      await workplaces(page).getByRole("button", { name: /합성 사업장/ }).click();
      const note = page.getByRole("status").filter({ hasText: "가까운 업종을 찾지 못했어요. 직접 골라 주세요." });
      await note.waitFor();
      expect(await recommended(page).count()).toBe(0);
      await industrySearch(page).fill("창고");
      expect(await note.count()).toBe(0);
    } finally { await page.close(); }
  });

  it("추천을 표시할 때만 자주 쓰는 업종에서 같은 업종을 뺀다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      const common = page.getByRole("group", { name: "자주 쓰는 업종" }).getByRole("button", { name: /건물 관리/ });
      expect(await common.count()).toBe(0);
      await industrySearch(page).fill("2222222222");
      expect(await recommended(page).count()).toBe(0);
      await common.waitFor();
    } finally { await page.close(); }
  });

  it("다른 번호 조회가 실패하면 검색창을 비워도 지난 사업장 추천이 되살아나지 않는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: false, reason: "none" } }));
      await lookupWorkplace(page, "2222222222");
      const note = page.getByText("그 번호로 등록된 사업장을 찾지 못했어요. 직접 골라 주세요.");
      await note.waitFor();
      await industrySearch(page).fill("");
      expect(await note.count()).toBe(0);
      expect(await recommended(page).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("비회원이 업종 검색어를 바꿔도 일 상한 안내가 남는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      const manyJobs = Array.from({ length: GUEST_MAX_JOBS + 1 }, (_, i) => ({ id: `T${i}`, label: `합성 일 ${i}` }));
      await page.route("**/first-time-guest/jobs", route => route.fulfill({ json: { jobs: manyJobs.map(j => ({ ...j, initial: true })) } }));
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await page.getByRole("button", { name: "건물 관리사무소", exact: true }).click();
      const limit = page.getByText(GUEST_JOB_LIMIT_MESSAGE, { exact: true });
      await limit.waitFor();
      await page.getByRole("button", { name: "이전" }).click();
      await page.getByRole("button", { name: "이전" }).click();
      await industrySearch(page).fill("창고");
      expect(await limit.isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it("회원 검색창의 Enter는 조회 가능한 번호로만 한 번 요청한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      const bodies: unknown[] = [];
      page.on("request", request => {
        if (new URL(request.url()).pathname.endsWith("/workplace")) bodies.push(request.postDataJSON());
      });
      const search = industrySearch(page);
      await search.fill("123456789");
      await search.press("Enter");
      await search.fill("123-45-67890");
      await page.getByText("근로복지공단 공개 정보로 찾아요. 번호는 저장하지 않아요.").waitFor();
      await search.press("Enter");
      await workplaces(page).getByRole("button", { name: /우리 사업장/ }).waitFor();
      expect(bodies).toEqual([{ bizNo: "123-45-67890" }]);
    } finally { await page.close(); }
  });

  it("비회원 사업자번호 로그인 안내는 상태 알림으로 읽힌다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await industrySearch(page).fill("1234567890");
      await page.getByRole("status").filter({ hasText: "사업자번호로 찾으려면 로그인하세요." }).waitFor();
    } finally { await page.close(); }
  });

  it("나가기 동작이 없는 업종판에는 이전 버튼을 그리지 않는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.evaluate(() => { location.hash = "#noexit"; location.reload(); });
      await industrySearch(page).waitFor();
      expect(await page.getByRole("button", { name: "이전" }).count()).toBe(0);
      expect(await page.getByRole("progressbar", { name: "제안본 준비" }).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("400 BAD_INPUT이면 번호 확인 문구를 표시하고 업종 검색을 계속할 수 있다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      await lookupWorkplace(page);
      await workplaces(page).waitFor();
      const message = "사업자등록번호 10자리를 확인해 주세요"; // 서버 문구 그대로(ledger-api POST workplace)
      await page.route("**/workplace", route => route.fulfill({ status: 400, json: { ok: false, code: "BAD_INPUT", message } }));
      await page.getByRole("button", { name: "사업자번호로 찾기" }).click();
      const note = page.getByRole("status").filter({ hasText: message });
      await note.waitFor();
      expect(await workplaces(page).count()).toBe(0);
      await industrySearch(page).fill("");
      expect(await recommended(page).count()).toBe(0);
      expect(await note.count()).toBe(0);
      await industrySearch(page).fill("창고");
      await page.getByRole("group", { name: "검색 결과" }).getByRole("button", { name: "창고 창고업", exact: true }).waitFor();
    } finally { await page.close(); }
  });

  it("음식점판에서 조회 결과와 인원 안내를 표시하고 비음식점 사업장을 고르면 안내한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, false, []);
      await page.getByRole("textbox", { name: "사업자등록번호" }).fill("1234567890");
      await page.getByRole("button", { name: "조회", exact: true }).click();
      const workplace = workplaces(page).getByRole("button", { name: "우리 사업장 · 합성 주소 · 공단 기준 7명(5~49명)" });
      await workplace.waitFor();
      expect(await page.getByText("공단 보험 기준 인원이라 근로기준법 상시근로자 수와 다를 수 있어요.").isVisible()).toBe(true);
      await workplace.click();
      await page.getByRole("heading", { name: "어떤 음식점인가요?" }).waitFor();
      await page.getByRole("status").filter({ hasText: "공단 업종이 음식점이 아니에요. 지금은 음식점 질문만 있어요 — 음식점이 맞으면 다음에서 골라 주세요." }).waitFor();
    } finally { await page.close(); }
  });

  it("꺼지면 기존 음식점 세 가지와 일곱 가지 일을 그대로 표시한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, false, []);
      await page.getByText("건너뛰기", { exact: true }).click();
      expect(await page.getByRole("heading").allTextContents()).toContain("어떤 음식점인가요?");
      expect(await page.locator("button[aria-pressed]").allTextContents()).toEqual(["한식 음식점", "중식 음식점", "그 밖의 음식점"]);
      expect(await page.getByRole("searchbox").count()).toBe(0);
      await page.getByText("한식 음식점", { exact: true }).click();
      await page.getByText("다음", { exact: true }).click();
      await page.getByRole("heading", { name: "위험 1개를 담았어요" }).waitFor();
      await page.getByRole("button", { name: "일 고치기" }).click();
      expect(await page.getByRole("checkbox", { checked: true }).allTextContents()).toHaveLength(7);
      expect(await page.getByText("우리 사업장에서 안 하는 일은 빼 주세요.").isVisible()).toBe(true);
      expect(await page.getByText("목록에 없는 일이 있어요").count()).toBe(0);
    } finally { await page.close(); }
  });
  it("직접 적은 일을 따로 더하고 빼며 후보가 없으면 바로 제안을 본다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await open(page, true, []);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await button("한식 음식점").click();
      await button("일 더하거나 빼기").click();
      await button("목록에 없는 일이 있어요").click();
      const input = page.getByRole("textbox", { name: "일 이름", exact: true });
      for (const name of ["재고 조사", "발주", "고용 관리"]) {
        await input.fill(name);
        await button("일 추가").click();
      }
      await button("발주 빼기").click();
      await input.fill("재고 조사");
      expect(await button("일 추가").isEnabled()).toBe(false);
      // 적다가 접은 이름은 보이지 않으므로 담지 않는다
      await input.fill("야간 정리");
      await button("목록에 없는 일이 있어요").click();
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: financeRows.slice(0, 1) } }));
      const request = page.waitForRequest("**/first-time-preview");
      await button("다음").click();
      expect((await request).postDataJSON().answers.customJobs).toEqual(["재고 조사", "고용 관리"]);
      await page.getByText("위험 1개를 담았어요", { exact: true }).waitFor();
      expect(await page.getByText(/뺀 위험/).count()).toBe(0);
    } finally { await page.close(); }
  }, 30000);
  it("질문과 직접 입력 후보가 없어도 고른 일만 생성한다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: [], customJobCandidates: [] } }));
      await page.getByRole("button", { name: "한식 음식점" }).click();
      await page.getByRole("button", { name: "일 더하거나 빼기" }).click();
      await page.getByRole("button", { name: "다 해요" }).click();
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("button", { name: "목록에 없는 일이 있어요" }).click();
      await page.getByRole("textbox", { name: "일 이름", exact: true }).fill("기타 세척");
      await page.getByRole("button", { name: "다음", exact: true }).click();
      expect(await page.getByText("비슷한 위험이 있나요?").count()).toBe(0);
      await page.getByRole("button", { name: "평가표 만들기" }).click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", defaults: expect.objectContaining({ due: expect.any(String), conductedFrom: expect.any(String) }),
        answers: { business: "91002", typeId: "korean", jobs: [], customOnly: true, customJob: "기타 세척", presence: {} } }]);
    } finally { await page.close(); }
  }, 45000);
  it("여러 일의 같은 위험은 한 번 묻고 이전 회차가 있으면 평가 종류를 보존한다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: {
        hasEarlierCycles: true, rows: [
          { key: jobs[0].id + ":C-X", job: jobs[0].label, group: "C-X", question: "넘어짐 위험" },
          { key: jobs[1].id + ":C-X", job: jobs[1].label, group: "C-X", question: "넘어짐 위험" },
          { key: jobs[0].id + ":C-Y", job: jobs[0].label, group: "C-Y", question: "부딪힘 위험" }
        ] } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await openBuildingJobs(page);
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: jobs[0].label, exact: true }).check();
      await page.getByRole("checkbox", { name: jobs[1].label, exact: true }).check();
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByRole("button", { name: "있어요", exact: true }).click();
      await page.getByText("어느 일에서요?", { exact: true }).waitFor();
      await page.getByRole("button", { name: jobs[1].label, exact: true }).click();
      await page.getByRole("button", { name: "다음 질문" }).click();
      await page.getByRole("button", { name: "남은 질문 건너뛰고 바로 만들기" }).click();
      await page.getByRole("button", { name: /수시 평가/ }).click();
      await page.getByRole("button", { name: "평가표 만들기", exact: true }).click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", defaults: expect.objectContaining({ due: expect.any(String), conductedFrom: expect.any(String) }), assessmentType: "ad_hoc",
        answers: { business: "90101", typeId: "office", jobs: [jobs[0].id, jobs[1].id],
          presence: { [jobs[0].id + ":C-X"]: "yes", [jobs[1].id + ":C-X"]: "no" } } }]);
    } finally { await page.close(); }
  }, 45000);
  it("D12-5 위험 41개도 한 문장씩 묻고 같은 문장에만 답을 함께 적용한다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests: Record<string, unknown>[] = [];
    const job = jobs[0];
    const rows = Array.from({ length: 41 }, (_, i) => ({
      key: `${job.id}:C-${i}`, jobId: job.id, job: job.label, harmCode: "SLIP", harmLabel: "넘어짐",
      group: `C-${i}`, question: `질문 ${i}`, hazard: `세부 위험 ${i}`
    }));
    const duplicates = rows.slice(0, 2).map(row => ({ ...row, jobId: jobs[1].id, key: `${jobs[1].id}:${row.group}` }));
    rows.push(...duplicates);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await openBuildingJobs(page);
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: job.label, exact: true }).check();
      await page.getByRole("checkbox", { name: jobs[1].label, exact: true }).check();
      await button("다음").click();
      await button("질문으로 하나씩 확인하기").click();
      expect(await page.getByRole("group", { name: /세부 위험 0/ }).count()).toBe(1);
      await button("있어요").click();
      await button("다음 질문").click();
      await button("없어요").click();
      await page.getByRole("group", { name: /세부 위험 2/ }).waitFor();
      await button("남은 질문 건너뛰고 바로 만들기").click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(await page.getByText("평가표 초안이 생겼어요").count()).toBe(0);
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", defaults: expect.objectContaining({ due: expect.any(String), conductedFrom: expect.any(String) }), answers: {
        business: "90101", typeId: "office", jobs: [job.id, jobs[1].id], presence: {
          [rows[0].key]: "yes", [duplicates[0].key]: "yes", [rows[1].key]: "no", [duplicates[1].key]: "no"
        }
      } }]);
    } finally { await page.close(); }
  }, 45000);

  it("D12-5 위험 41개에서도 현장 확인 표시를 이전 화면에서 유지한다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const job = jobs[0];
    const rows = Array.from({ length: 41 }, (_, i) => ({
      key: `${job.id}:C-${i}`, jobId: job.id, job: job.label, harmCode: "SLIP", harmLabel: "넘어짐",
      group: `C-${i}`, question: `질문 ${i}`, hazard: `세부 위험 ${i}`
    }));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, []);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await openBuildingJobs(page);
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: job.label, exact: true }).check();
      await button("다음").click();
      await button("질문으로 하나씩 확인하기").click();
      await page.getByRole("button", { name: /^모르겠어요/ }).click();
      await page.getByRole("group", { name: /세부 위험 1/ }).waitFor();
      await button("이전").click();
      expect(await page.getByRole("button", { name: /^모르겠어요/ }).getAttribute("aria-pressed")).toBe("true");
    } finally { await page.close(); }
  }, 45000);

  it("390px 제안본에서 묶음을 빼고 한 행을 되돌린 뒤 이전 회차의 수시 평가로 만든다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests: Record<string, unknown>[] = [];
    const food = (await firstTimeJobs("91002", undefined, "korean")).filter(j => j.initial);
    const rows = ["화상", "화상", "베임", "끼임", "넘어짐"].map((label, i) => ({
      key: `${food[i].id}:C-${i}`, job: food[i].label, group: `C-${i}`, question: label + " 위험이 있나요?",
      harmLabel: label, hazard: `조리 중 위험 ${i}`, controlMeasure: `확인할 대책 ${i}`
    }));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows, hasEarlierCycles: true } }));
      await button("한식 음식점").click();
      await button("일 더하거나 빼기").click();
      for (const job of food.slice(rows.length)) {
        await page.getByRole("checkbox", { name: job.label, exact: true, checked: true }).uncheck();
      }
      await button("다음").click();
      await page.getByRole("heading", { name: "위험 5개를 담았어요" }).waitFor();
      expect(await page.getByRole("article").count()).toBe(0);
      await removeEveryRow(page);
      expect(await button("평가표 만들기").isDisabled()).toBe(true);
      await page.getByText("담을 위험이 없어요. 위험을 하나 이상 남기거나 다른 일을 골라 주세요.").waitFor();
      const first = page.getByRole("button", { name: /· 위험 1개/ }).first();
      if (await first.getAttribute("aria-expanded") !== "true") await first.click();
      const row = page.getByRole("article").first();
      await row.getByRole("button", { name: "빼기", exact: true }).click();
      await page.getByText("뺀 위험 4개").waitFor();
      await row.getByText("대책 보기").click();
      expect(await row.getByText("확인할 대책 0").isVisible()).toBe(true);
      await row.getByRole("button", { name: "있어요", exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await button("평가표 만들기").click();
      await page.getByRole("button", { name: /수시 평가/ }).click();
      await button("평가표 만들기").click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", defaults: expect.objectContaining({ due: expect.any(String), conductedFrom: expect.any(String) }), assessmentType: "ad_hoc",
        answers: { business: "91002", typeId: "korean", jobs: food.slice(0, rows.length).map(job => job.id),
          presence: Object.fromEntries(rows.map((row, i) => [row.key, i === 0 ? "yes" : "no"])) } }]);
    } finally { await page.close(); }
  }, 45000);

  const financeRows = ["넘어짐", "부딪힘", "끼임", "낙하"].map((name, i) => ({
    key: `T00001:C-${i}`, job: "창구 업무", group: `C-${i}`, question: `${name} 위험이 있나요?`,
    hazard: `창구 업무 중 ${name}`, controlMeasure: "통로 정리"
  }));
  const financeJobs = [{ id: "T00001", label: "창구 업무", initial: true }];
  async function finance(page: Page, requests: Record<string, unknown>[], guest = false) {
    await open(page, true, requests, guest);
    await page.route(guest ? "**/first-time-guest/jobs" : "**/first-time-jobs", route => route.fulfill({ json: { jobs: financeJobs } }));
    await page.route(guest ? "**/first-time-guest/preview" : "**/first-time-preview", route => route.fulfill({ json: { rows: financeRows } }));
    if (guest) {
      await page.route("**/first-time-guest/draft", route => {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: { rows: [] } });
      });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    }
    await page.getByRole("searchbox", { name: "업종 검색" }).fill("금융업");
    await page.getByRole("button", { name: "금융 금융업", exact: true }).click();
    await page.getByRole("button", { name: "은행 지점", exact: true }).click();
    await page.getByRole("heading", { name: "위험 4개를 담았어요" }).waitFor();
  }

  it.each([false, true])("제안본의 두 답만 보존해 나머지 질문을 보류하고 만든다 (guest=%s)", async guest => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await finance(page, requests, guest);
      // 저장할 사업장은 회원에게만 보인다(제안본·질문 화면의 바로 만들기 위)
      expect(await page.getByText("합성 현장에 저장해요", { exact: true }).count()).toBe(guest ? 0 : 1);
      const articles = page.getByRole("article");
      await articles.nth(0).getByRole("button", { name: "빼기" }).click();
      await articles.nth(1).getByRole("button", { name: "있어요" }).click();
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByRole("group", { name: financeRows[2].hazard }).waitFor();
      expect(await page.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2");
      expect(await page.getByText("합성 현장에 저장해요", { exact: true }).count()).toBe(guest ? 0 : 1);
      await page.getByRole("button", { name: /^남은 질문 건너뛰고/ }).click();
      await (guest ? page.getByRole("table", { name: "평가표 초안" }) : page.locator('body[data-opened="cycle/fix"]')).waitFor();
      expect(requests).toHaveLength(1);
      expect(requests[0].answers).toEqual({ business: "00001", typeId: "bank", jobs: ["T00001"],
        presence: { [financeRows[0].key]: "no", [financeRows[1].key]: "yes" } });
    } finally { await page.close(); }
  });

  it("짧은 질문은 없음 이외의 일을 미리 고르고 확정하면 묶음 전체를 질문 답으로 저장한다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const rows = ["접수", "정리", "점검"].map((job, i) => ({
      ...financeRows[0], key: `T0000${i + 1}:C-0`, job,
    }));
    const review = page.getByTestId("first-time-review").getByRole("button");
    try {
      await open(page, false, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.evaluate(({ key, rows }) => sessionStorage.setItem(key, JSON.stringify({
        v: 3, savedAt: Date.now(), answers: { business: "00001", jobs: ["T00001", "T00002", "T00003"],
          rowAnswers: Object.fromEntries(rows.map((row,i) => [row.key, { value: ["yes","no","unknown"][i], source: "question" }])) },
      })), { key: CARRY_KEY, rows });
      await page.goto(harness.baseUrl + "/?fixture=carry#resume");
      await button("질문으로 하나씩 확인하기").click();
      await review.click();
      await button("있어요").click();
      expect(await Promise.all(rows.map(row => button(row.job).getAttribute("aria-pressed")))).toEqual(["true", "false", "true"]);
      await button("정리").click();
      await button("이전").click();
      await button("있어요").click();
      expect(await button("정리").getAttribute("aria-pressed")).toBe("false");
      await button("다음 질문").click();
      expect(await review.textContent()).toContain("있어요 2개 · 없어요 1개 · 현장 확인 0개");
      await review.click();
      await page.getByRole("button", { name: /^모르겠어요/ }).click();
      await button("평가표 만들기").click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests[0].answers).toMatchObject({ presence: { [rows[0].key]: "unknown", [rows[1].key]: "unknown", [rows[2].key]: "unknown" } });
    } finally { await page.close(); }
  }, 30000);

  it("일부 행만 표시한 짧은 질문은 남은 일의 답만 덮어쓴다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, requests);
      await button("일 더하거나 빼기").click();
      const rows = [financeRows[0], { ...financeRows[1], group: financeRows[0].group, question: financeRows[0].question }];
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await button("다음").click();
      await page.getByRole("article").first().getByRole("button", { name: "있어요" }).click();
      await button("질문으로 하나씩 확인하기").click();
      await button("없어요").click();
      await button("평가표 만들기").click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests[0].answers).toMatchObject({ presence: { [rows[0].key]: "yes", [rows[1].key]: "no" } });
    } finally { await page.close(); }
  });

  it("질문에서 표시한 뒤 돌아오면 묶음이 열리고 미리보기에서 빠졌다 돌아온 위험도 마지막 표시를 지킨다", async () => {
    const page = await harness.browser.newPage();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, []);
      const articles = page.getByRole("article");
      expect(await articles.count()).toBe(4);
      for (const article of (await articles.all()).slice(0, 3)) await article.getByRole("button", { name: "있어요" }).click();
      await button("질문으로 하나씩 확인하기").click();
      await button("없어요").click();
      await button("이전").click();
      await button("이전").click();
      const last = page.getByRole("article").filter({ hasText: financeRows[3].hazard });
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      await button("일 더하거나 빼기").click();
      await button("이전").click();
      await button("은행 지점").click();
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      for (const rows of [financeRows.slice(1), financeRows]) {
        await button("일 더하거나 빼기").click();
        await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
        await button("다음").click();
        await page.getByRole("heading", { name: `위험 ${rows.length - 1}개를 담았어요` }).waitFor();
      }
      expect(await page.getByRole("article").first().locator("small").textContent()).toContain("있어요");
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      expect(await page.getByText("뺀 위험 1개").isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it.each(["50106", "50108"])("일 목록이 unlisted뿐인 업종 %s은 직접 적기를 연다", async id => {
    const page = await harness.browser.newPage();
    const name = (await import("@/lib/risk-v0/first-time/industry-options.json")).default.find(option => option.id === id)!.label;
    try {
      await open(page, true, []);
      await page.route("**/first-time-jobs", route => route.fulfill({ json: { jobs: [{ id: "unlisted", label: name + " 현장 확인" }] } }));
      await page.getByRole("searchbox", { name: "업종 검색" }).fill(name);
      await page.getByRole("button", { name: new RegExp(name) }).click();
      await page.getByRole("textbox", { name: "일 이름" }).waitFor();
      expect(await page.getByText("준비된 일 목록이 없어요. 현장에서 하는 일을 아래에 직접 적어 주세요.").isVisible()).toBe(true);
      expect(await page.getByRole("checkbox", { name: name + " 현장 확인" }).isChecked()).toBe(true);
    } finally { await page.close(); }
  });

  it("목록 위험을 모두 빼도 직접 적은 일은 남기고 검수에서 빠진 일은 자리 행으로 세지 않는다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, requests);
      await button("일 더하거나 빼기").click();
      await button("목록에 없는 일이 있어요").click();
      await page.getByRole("textbox", { name: "일 이름" }).fill("문서 정리");
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: financeRows.slice(0, 1) } }));
      await button("다음").click();
      await button("모두 빼기").click();
      expect(await page.getByText(/직접 적은 일 1개\(현장 확인\)/).isVisible()).toBe(true);
      await button("평가표 만들기").click();
      await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests[0].answers).toEqual({ business: "00001", typeId: "bank", jobs: ["T00001"], customJob: "문서 정리",
        presence: { [financeRows[0].key]: "no" } });
      await finance(page, []);
      await button("일 더하거나 빼기").click();
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: [], fieldJobs: 0 } }));
      await button("다음").click();
      await page.getByText(/이 일에 준비된 위험이 없어요/).waitFor();
      // delta_12 §2: 담을 위험이 없으면 일 고르기로 돌아간다
      expect(await button("평가표 만들기").count()).toBe(0);
      expect(await button("다음").isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it.each([390, 1366])("%ipx 조회·검색·다 해요·직접 입력·생성·고치기", async width => {
    const page = await harness.browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    const requests: Record<string, unknown>[] = [];
    async function capture(name: string) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.FIRST_TIME_UI_CAPTURE !== "1") return;
      mkdirSync(path, { recursive: true });
      if (nextOrigin) await page.getByTestId("risk-first-time").evaluate(el => window.scrollTo({ top: scrollY + el.getBoundingClientRect().top - 64, behavior: "instant" }));
      await page.screenshot({ path: resolve(path, name + "-" + width + ".png"), animations: "disabled" });
    }
    try {
      await open(page, true, requests);
      const query = page.getByRole("searchbox", { name: "업종 검색" });
      await query.fill("1234567890");
      await page.getByRole("button", { name: "사업자번호로 찾기", exact: true }).click();
      await page.getByRole("button", { name: /우리 사업장/ }).click();
      expect(await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).count()).toBe(nextOrigin ? 1 : 0);
      const suggested = page.getByRole("group", { name: "조회한 업종과 가까워요" });
      await suggested.getByRole("button", { name: /건물/ }).waitFor();
      await capture("industry");
      await query.fill("창고");
      expect(await page.getByRole("button", { name: "창고 창고업", exact: true }).count()).toBe(1);
      await query.fill("");
      await suggested.getByRole("button", { name: /건물/ }).click();
      await openBuildingJobs(page);
      await page.getByText("우리 사업장에서 안 하는 일은 빼 주세요.", { exact: true }).waitFor();
      expect(await page.locator("input:checked").count()).toBe(jobs.length);
      await page.getByRole("button", { name: "선택 풀기" }).click();
      expect(await page.locator("input:checked").count()).toBe(0);
      const processSearch = page.getByRole("searchbox", { name: "하는 일 검색" });
      await processSearch.fill(jobs[0].label);
      await page.getByRole("button", { name: "다 해요" }).click();
      await processSearch.fill("");
      expect(await page.locator("input:checked").count()).toBe(jobs.length);
      await capture("jobs");
      await processSearch.fill("경비");
      await page.getByRole("button", { name: "목록에 없는 일이 있어요" }).click();
      await page.getByRole("textbox", { name: "일 이름", exact: true }).fill("후드 세척");
      expect(await page.getByText(/사람 이름/).isVisible()).toBe(true);
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("heading", { name: "위험 1개를 담았어요" }).waitFor();
      expect(await page.getByText("비슷한 위험이 있나요?").count()).toBe(0);
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByRole("group", { name: /바닥에서 넘어져요/ }).waitFor();
      await capture("question");
      await page.getByRole("button", { name: "남은 질문 건너뛰고 바로 만들기" }).click();
      if (!nextOrigin) await page.locator('body[data-opened="cycle/fix"]').waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", defaults: expect.objectContaining({ due: expect.any(String), conductedFrom: expect.any(String) }), answers: { business: "90101", typeId: "office", jobs: jobs.map(j => j.id), customJob: "후드 세척", presence: {} } }]);
      if (nextOrigin) await page.locator("#risk-step-fix").waitFor({ state: "visible" });
      else await page.locator('body[data-opened="cycle/fix"]').waitFor();
    } finally { await page.close(); }
  }, 30000);
});

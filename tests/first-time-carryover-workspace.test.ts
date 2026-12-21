import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CARRY_KEY, readCarry, saveCarry, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/carry";
import { buildMockAskResponse } from "@/lib/mock-data";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";

const origin = "http://127.0.0.1";
const ledger = "/api/risk-v0/ledger/";
const notice = "비회원으로 고른 내용을 이어서 열었어요.";
const rows = [1, 2, 3, 4].map(n => ({
  key: `T00001:C${n}`, group: `C${n}`, question: `위험 묶음 ${n}`, job: "현장 정리",
  hazard: `합성 위험 ${n}`, controlMeasure: "작업 전 확인",
}));
const answers: FirstTimeAnswers = {
  business: "90101", jobs: ["T00001"], customJob: "선반 정리", customConcept: "C:custom",
  presence: { [rows[0].key]: "no", [rows[3].key]: "yes" },
};
const site = { id: "site", name: "합성 현장" };
const org = { id: "org", name: "합성 조직", sites: [site] };
const cycle = { id: "cycle", cycle_label: "합성 회차", status: "draft", assessment_type: "initial" };
const authSession = {
  access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
  user: { id: "worker", aud: "authenticated", email: "worker@example.test", user_metadata: {}, app_metadata: {} },
};

function requestGate() {
  let release!: () => void;
  const wait = new Promise<void>(resolveGate => { release = resolveGate; });
  return { wait, release };
}

describe("비회원 답을 회원 원장에서 이어 열기", { timeout: 30_000 }, () => {
  let browser: Browser;
  let page: Page;
  let script: string;
  let stylesheet: string;
  let errors: string[];
  beforeAll(async () => {
    const result = await build({
      envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      },
      build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Workspace", formats: ["iife"] } },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    const chunk = "output" in bundle && bundle.output.find(item => item.type === "chunk");
    if (!chunk) throw new Error("Missing workspace bundle");
    script = chunk.code;
    const css = "output" in bundle && bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!css || css.type !== "asset") throw new Error("Missing workspace stylesheet");
    stylesheet = String(css.source);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 30_000);
  beforeEach(async () => {
    page = await browser.newPage();
    errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(5000);
  });
  afterEach(async () => {
    await page?.close();
    expect(errors).toEqual([]);
  });

  async function open({ canAnalyzePhotos = false, organizations = [org], saved = answers, failPreview = false, guest = false, restaurant = false, path = "/", seed = true, previewStatus = 503, previewCode = "UNAVAILABLE", previewGate = Promise.resolve() } = {}) {
    const previews: unknown[] = [];
    const creates: unknown[] = [];
    const packet = JSON.stringify({ v: 1, savedAt: Date.now(), answers: saved });
    await page.addInitScript(({ key, value }) => {
      if (new URLSearchParams(location.search).has("seed")) sessionStorage.setItem(key, value);
    }, { key: CARRY_KEY, value: packet });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/" || url.pathname === "/login" || url.pathname === "/field" || url.pathname === "/account") return route.fulfill({
        contentType: "text/html",
        body: '<meta charset="utf-8"><style>' + stylesheet + '</style><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>',
      });
      if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
      if (url.pathname === "/fixture-session") return route.fulfill({ body: JSON.stringify(guest ? null : authSession), contentType: "application/json" });
      if (url.pathname === "/fixture-workpack") return route.fulfill({ json: buildMockAskResponse("합성 현장", [], "mock", "test") });
      if (url.pathname === "/api/operator-session") return route.fulfill({ status: 204 });
      if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204 });
      if (!url.pathname.startsWith(ledger)) return route.abort();
      switch (url.pathname.slice(ledger.length)) {
        case "context": return route.fulfill({ json: { organizations, canAnalyzePhotos } });
        case "cycles": return route.fulfill({ json: { cycles: creates.length ? [cycle] : [] } });
        case "assessments": return route.fulfill({ json: { cycle, assessments: [{
          id: "row", fields: { hazard: rows[3].hazard }, scale: {}, acceptable: null, scaleId: null,
        }], bindings: [], scales: [] } });
        case "actions": return route.fulfill({ json: { actions: [] } });
        case "decisions": return route.fulfill({ json: { decisions: [] } });
        case "records": return route.fulfill({ json: { participation: [], sharing: [], tbmCards: [] } });
        case "quality": return route.fulfill({ json: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] } });
        case "scales": return route.fulfill({ json: { builtins: [], registered: [] } });
        case "usage": return route.fulfill({ json: {} });
        case "first-time-jobs": return route.fulfill({ json: { jobs: [{ id: "T00001", label: "현장 정리" }] } });
        case "first-time-preview":
          await previewGate;
          previews.push(route.request().postDataJSON());
          try {
            parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: !restaurant });
          } catch (error) {
            return route.fulfill({ status: 400, json: { code: "BAD_INPUT", message: (error as Error).message } });
          }
          if (failPreview && previews.length === 1) return route.fulfill({ status: previewStatus, json: { code: previewCode, message: "제안본을 불러오지 못했어요." } });
          if (restaurant) return route.fulfill({ json: { rows: rows.map((row, i) => ({ ...row, key: `prep:C${i + 1}`, job: "다듬기·썰기" })) } });
          return route.fulfill({ json: { rows, customJobCandidates: [{ concept: "C:custom", hazard: "선반 낙하" }] } });
        case "first-time":
          creates.push(route.request().postDataJSON());
          parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: !restaurant, presenceRequired: true });
          return route.fulfill({ json: { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: 3, needsCheck: 2, excluded: 1 } });
        default: throw new Error(`Unexpected ledger request: ${url.pathname}`);
      }
    });
    const query = new URLSearchParams();
    if (seed) query.set("seed", "1");
    if (restaurant) query.set("restaurant", "1");
    await page.goto(origin + path + "?" + query + "#workspace-resume");
    return { packet, previews, creates };
  }
  const stored = () => page.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const start = () => page.getByRole("button", { name: /^처음 만들어요/ });
  const noScope = () => page.getByRole("heading", { name: "내 사업장 만들기" }).waitFor();
  const proposal = () => page.getByText(notice, { exact: true }).waitFor();

  it("계정 메뉴는 키보드와 바깥 클릭으로 닫힌다", async () => {
    await open({ seed: false });
    const toggle = button("worker 계정 메뉴");
    await toggle.focus();
    await toggle.press("Enter");
    expect(await toggle.getAttribute("aria-expanded")).toBe("true");
    await page.keyboard.press("Tab");
    const links = page.locator("#account-links");
    expect(await links.locator(":focus").getAttribute("href")).toBe("/tools/risk-ledger");
    await page.keyboard.press("ArrowDown");
    expect(await links.locator(":focus").getAttribute("href")).toBe("/account");
    await page.keyboard.press("Escape");
    expect(await toggle.evaluate(node => node === document.activeElement)).toBe(true);
    expect(await toggle.getAttribute("aria-expanded")).toBe("false");
    await toggle.click();
    await page.locator("main").click({ position: { x: 1, y: 1 } });
    expect(await links.isVisible()).toBe(false);
  });

  it("비회원은 내 계정 대신 로그인으로 이동한다", async () => {
    await open({ path: "/account", guest: true, seed: false });
    await page.waitForURL(origin + "/login?next=/account");
    expect(await page.locator("header a[href='/login']").innerText()).toBe("로그인");
    expect(await page.getByLabel("사업장 이름").count()).toBe(0);
  });

  it("E1·E5 입력 거부는 일을 고쳐 유효한 제안본을 다시 연다", async () => {
    const state = await open({ saved: { ...answers, jobs: ["T1"] } });
    await page.getByText("모르는 일 선택지", { exact: true }).waitFor();
    await button("처음 화면으로").waitFor();
    await button("일 고치기").click();
    await page.getByRole("checkbox", { name: "현장 정리" }).check();
    await button("다음").click();
    await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).waitFor();
    expect(await button("선반 낙하").getAttribute("aria-pressed")).toBe("true");
    await button("다음").click();
    await button("평가표 만들기").waitFor();
    expect(state.previews.at(-1)).toMatchObject({ answers: { jobs: ["T00001"] } });
  });

  it.each([[400, "NO_SCOPE"], [403, "BAD_INPUT"], [503, "UNAVAILABLE"]] as const)(
    "복원 실패 %i %s에서 재시도하거나 처음 화면으로 나간다", async (previewStatus, previewCode) => {
      await open({ failPreview: true, previewStatus, previewCode });
      await button("다시 불러오기").waitFor();
      expect(await button("일 고치기").count()).toBe(0);
      await button("처음 화면으로").click();
      await start().waitFor();
    },
  );

  it("E8 일 고치기를 기다리는 동안 조회 문구를 보인다", async () => {
    await open();
    await proposal();
    const gate = requestGate();
    await page.route("**/ledger/first-time-jobs", async route => { await gate.wait; await route.fallback(); });
    try {
      await button("일 고치기").click();
      await page.getByText("잠시만 기다려 주세요…", { exact: true }).waitFor();
      expect(await page.getByText("평가표를 만드는 중이에요…", { exact: true }).count()).toBe(0);
    } finally { gate.release(); }
    await button("다음").waitFor();
  });

  it("E4·E8 음식점판은 회차 조회 실패와 재시도 동안 완료 화면을 유지한다", async () => {
    const saved = { business: "korean", jobs: ["prep"], presence: {} };
    const preview = requestGate();
    const state = await open({ saved, restaurant: true, previewGate: preview.wait });
    try {
      await page.getByText("잠시만 기다려 주세요…", { exact: true }).waitFor();
    } finally { preview.release(); }
    await proposal();
    const create = requestGate();
    await page.route("**/ledger/first-time", async route => { await create.wait; await route.fallback(); });
    try {
      await button("평가표 만들기").click();
      await page.getByText("평가표를 만드는 중이에요…", { exact: true }).waitFor();
    } finally { create.release(); }
    const finish = page.getByRole("button", { name: /^위험 정도·담당·기한 정하기/ });
    await finish.waitFor();
    await page.route("**/ledger/quality?**", route => route.fulfill({ status: 503, json: { message: "회차 열기 실패" } }), { times: 1 });
    const loading = requestGate();
    await page.route("**/ledger/assessments?**", async route => { await loading.wait; await route.fallback(); }, { times: 1 });
    try {
      await finish.click();
      await page.getByText("처리 중입니다…", { exact: true }).waitFor();
      expect(await finish.isDisabled()).toBe(true);
    } finally { loading.release(); }
    await page.getByText("회차 열기 실패", { exact: true }).waitFor();
    await page.getByText("평가표 초안이 생겼어요", { exact: true }).waitFor();
    await finish.click();
    await page.getByText(/「합성 회차」 초안을 만들었어요/).waitFor();
    await expect.poll(() => state.previews.length).toBe(1);
    expect(state.creates).toHaveLength(1);
  });

  it("이어 쓰지 않은 회원은 기존 회차 열기로 점검한 뒤 선택한 화면으로 간다", async () => {
    const state = await open({ seed: false });
    await start().click();
    await page.getByRole("button", { name: /건물 관리/ }).click();
    await button("평가표 만들기").click();
    const finish = page.getByRole("button", { name: /^평가표 고치기/ });
    const loading = requestGate();
    const qualityRequested = page.waitForRequest("**/ledger/quality?**");
    await page.route("**/ledger/quality?**", async route => { await loading.wait; await route.fallback(); });
    try {
      await finish.click();
      await qualityRequested;
      expect(await page.getByText("처리 중입니다…", { exact: true }).isVisible()).toBe(true);
      await finish.waitFor({ state: "hidden" });
    } finally { loading.release(); }
    await page.getByText(/「합성 회차」 초안을 만들었어요/).waitFor();
    expect(state.creates).toHaveLength(1);
    expect(state.previews).toHaveLength(1);
  });

  it("E9 저장한 선택이 없으면 회원 후보가 있어도 제안본으로 이어진다", async () => {
    await open({ saved: { ...answers, customConcept: undefined } });
    await proposal();
    expect(await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).count()).toBe(0);
  });

  it("E12 일 편집 후 다시 조회하면 현재 후보에 남은 선택만 유지한다", async () => {
    await open();
    await proposal();
    await button("일 고치기").click();
    await button("다음").click();
    expect(await button("선반 낙하").getAttribute("aria-pressed")).toBe("true");
    await button("이전").click();
    await page.route("**/ledger/first-time-preview", route => {
      parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: true });
      return route.fulfill({ json: { rows, customJobCandidates: [{ concept: "C:new", hazard: "다른 위험" }] } });
    });
    await button("다음").click();
    expect(await button("다른 위험").getAttribute("aria-pressed")).toBe("false");
  });

  it("조직이 없으면 키를 남기고 보관 안내를 보이며 미리보기를 요청하지 않는다", async () => {
    const state = await open({ organizations: [] });
    await noScope();
    await page.getByRole("status").filter({ hasText: "고른 내용은 10분 동안 이 창에 보관돼요." }).waitFor();
    expect(await stored()).toBe(state.packet);
    expect(state.previews).toHaveLength(0);
  });

  it("사업장을 만들자마자 같은 창에서 보관한 답을 한 번만 연다", async () => {
    const state = await open({ organizations: [] });
    await noScope();
    await page.route("**/ledger/context", route => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({ companyName: "우리 회사", siteName: "포장실" });
      return route.fulfill({ json: { organizations: [org] } });
    });
    await page.getByLabel("사업장 이름").fill("포장실");
    await button("시작하기").click();
    await proposal();
    expect(await stored()).toBeNull();
    expect(state.previews).toHaveLength(1);
    expect(state.creates).toHaveLength(0);
  });

  it("현장이 있으면 제안본과 표시를 복원하고 처음 화면으로 돌아간다", async () => {
    const state = await open();
    await proposal();
    const row = page.getByRole("article").filter({ hasText: rows[0].hazard });
    expect(await row.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
    expect(await stored()).toBeNull();
    expect(state.creates).toHaveLength(0);
    await button("처음 화면으로").click();
    await start().waitFor();
    await expect.poll(() => state.previews.length).toBe(1);
  });

  it.each<[string, (typeof org)[], string]>([
    ["한 사업장", [org], "합성 현장에 저장해요"],
    ["다른 조직에 같은 이름", [org, { id: "org2", name: "다른 조직", sites: [{ id: "site2", name: " 합성 현장 " }] }], "합성 조직 · 합성 현장에 저장해요"],
    ["조직 이름이 공백", [{ ...org, name: "   " }, { id: "org2", name: "다른 조직", sites: [{ id: "site2", name: "합성 현장" }] }], "합성 현장에 저장해요"],
  ])("이어 연 제안본에 저장할 사업장을 보인다(%s)", async (_label, organizations, text) => {
    await open({ organizations });
    await proposal();
    expect(await page.getByText(text, { exact: true }).count()).toBe(1);
    expect(await page.getByText("저장할 사업장:").count()).toBe(0);
  });

  it("허용되지 않은 업종이면 키를 지우고 시작 화면을 연다", async () => {
    const state = await open({ saved: { ...answers, business: "not-allowed" } });
    await start().waitFor();
    await expect.poll(stored).toBeNull();
    expect(state.previews).toHaveLength(0);
  });

  it("만들기와 회차 열기를 마친 뒤에도 미리보기는 한 건이다", async () => {
    const state = await open();
    await proposal();
    await button("평가표 만들기").click();
    await page.getByRole("button", { name: /^평가표 고치기/ }).click();
    await page.getByText(/「합성 회차」 초안을 만들었어요/).waitFor();
    expect(state.creates).toEqual([{ organizationId: "org", siteId: "site", answers, requestId: expect.any(String) }]);
    await expect.poll(() => state.previews.length).toBe(1);
  });

  it("shows read-only site names and directs change requests to support", async () => {
    await open({ path: "/account", seed: false });
    await page.getByText(org.name, { exact: true }).waitFor();
    expect(await page.locator("main input").count()).toBe(0);
    expect(await page.getByText(site.name, { exact: true }).isVisible()).toBe(true);
    expect(await page.getByText(/이름.*문의/).isVisible()).toBe(true);
  });

  it("keeps the mobile assessment link visible for a guest", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open({ guest: true, seed: false });
    await page.locator("header").getByText("로그인", { exact: true }).waitFor();
    expect(await page.locator("header").getByText("위험성평가표", { exact: true }).isVisible()).toBe(true);
  });

  it.each([false, true])("limits photo selection in the fix step to invited members (%s)", async canAnalyzePhotos => {
    await open({ canAnalyzePhotos });
    await proposal();
    await button("평가표 만들기").click();
    await page.getByRole("button", { name: /^평가표 고치기/ }).click();
    await page.getByText(/「합성 회차」 초안을 만들었어요/).waitFor();
    expect(await page.getByText("사진으로 위험요인 찾기", { exact: true }).count()).toBe(canAnalyzePhotos ? 1 : 0);
    expect(await page.getByText(/사진 분석은.*초대 회원/).count()).toBe(canAnalyzePhotos ? 0 : 1);
  });

  it.each([false, true])("preserves a site draft or opens an existing site without a second error (%s)", async complete => {
    await open({ organizations: [], seed: false });
    await noScope();
    await page.route("**/ledger/context", route => route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { code: "WORKSPACE_CHANGED", message: "이름 충돌" } })
      : route.fulfill({ json: { organizations: [{ ...org, sites: complete ? [site] : [] }] } }));
    await page.locator('[name="siteName"]').fill("창원공장");
    await button("시작하기").click();
    if (complete) {
      await start().waitFor();
      expect(await page.getByText("이름 충돌").count()).toBe(0);
      expect(await page.getByText(/내 계정에서 바꿀/).count()).toBe(0);
    } else {
      await page.locator('[name="companyName"][readonly]').waitFor();
      expect(await page.locator('[name="siteName"]').inputValue()).toBe("창원공장");
    }
  });

  it.each(["/account", "/login"])("recovers focus and retries after SIGNED_OUT precedes a 500 on %s", async path => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open({ path, seed: false });
    let attempts = 0;
    await page.route("**/auth/v1/logout*", route => ++attempts === 1
      ? route.fulfill({ status: 500, json: { message: "offline" } }) : route.fulfill({ status: 204 }));
    await page.locator("main").getByRole("button", { name: "로그아웃" }).click();
    await page.getByText(/서버 로그아웃을 확인하지 못했습니다/).first().waitFor();
    expect(await page.getByText("로그인을 확인하고 있어요.").count()).toBe(0);
    const retry = button("로그아웃 다시 시도");
    await expect.poll(() => retry.evaluate(node => document.activeElement === node)).toBe(true);
    const alertEnd = await page.getByRole("alert").evaluate(node => node.getBoundingClientRect().bottom);
    const contentStart = await page.locator("main").evaluate(node => node.getBoundingClientRect().top);
    expect(alertEnd).toBeLessThanOrEqual(contentStart);
    await retry.click();
    await expect.poll(() => attempts).toBe(2);
    await page.waitForURL(origin + "/");
  });

  it("로그아웃 버튼은 서버 응답이 실패해도 같은 탭의 키를 지운다", async () => {
    const state = await open({ path: "/login" });
    await page.route("**/auth/v1/logout*", route => route.fulfill({ status: 500, json: { message: "logout failed" } }));
    await button("로그아웃").waitFor();
    expect(await stored()).toBe(state.packet);
    await button("로그아웃").click();
    await page.getByText(/서버 로그아웃을 확인하지 못했습니다/).waitFor();
    expect(await stored()).toBeNull();
  });

  it("현장 화면에서 로그아웃하면 로그인 화면으로 이동하며 키를 지운다", async () => {
    const state = await open({ path: "/field" });
    await button("로그아웃").waitFor();
    expect(await stored()).toBe(state.packet);
    await button("로그아웃").click();
    // 이동 중 프레임이 바뀌면 waitForURL 이 ERR_ABORTED 로 끊길 수 있어 주소를 조회해 기다린다
    await expect.poll(() => page.url(), { timeout: 10_000 }).toBe(origin + "/login");
    await expect.poll(() => stored().catch(() => "pending")).toBeNull();
  });

  it("표시가 있는 네 번째 묶음은 처음부터 펼쳐진다", async () => {
    await open();
    await proposal();
    const headings = page.getByRole("main").getByRole("button").and(page.locator("[aria-expanded]"));
    expect(await headings.nth(3).innerText()).toContain(rows[3].question);
    expect(await headings.nth(3).getAttribute("aria-expanded")).toBe("true");
    const row = page.getByRole("article").filter({ hasText: rows[3].hazard });
    expect(await row.getByRole("button", { name: "있어요", exact: true }).getAttribute("aria-pressed")).toBe("true");
  });

  it("미리보기 실패 뒤 같은 답으로 다시 불러오고 일을 고치면 이어 열기 안내를 끈다", async () => {
    const state = await open({ failPreview: true });
    await page.getByText("제안본을 불러오지 못했어요.").waitFor();
    expect(await page.getByText(notice).count()).toBe(0);
    await button("다시 불러오기").click();
    await proposal();
    expect(state.previews).toHaveLength(2);
    expect(state.previews[1]).toEqual(state.previews[0]);
    expect(state.previews[1]).toMatchObject({ answers: { business: answers.business, jobs: answers.jobs, customJob: answers.customJob } });
    const marked = page.getByRole("article").filter({ hasText: rows[3].hazard });
    expect(await marked.getByRole("button", { name: "있어요", exact: true }).getAttribute("aria-pressed")).toBe("true");
    await button("일 고치기").click();
    await button("다음").click();
    await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).waitFor();
    await button("다음").click();
    await button("평가표 만들기").waitFor();
    expect(await page.getByText(notice).count()).toBe(0);
  });

  it("저장한 위험이 회원 후보에 없으면 비슷한 위험을 다시 고른다", async () => {
    await open({ saved: { ...answers, customConcept: "C:gone" } });
    await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).waitFor();
    expect(await button("선반 낙하").getAttribute("aria-pressed")).toBe("false");
    await button("선반 낙하").click();
    await button("다음").click();
    await proposal();
  });

  it("비회원 시작 화면에 들어오면 남아 있던 답을 지운다", async () => {
    await open({ guest: true });
    await start().waitFor();
    expect(await stored()).toBeNull();
  });

  it("preserves the open guest form on sign-in from another tab", async () => {
    await open({ guest: true, seed: false });
    await start().click();
    const flow = page.locator("[data-guest-flow]");
    await flow.waitFor();
    await flow.evaluate(node => node.setAttribute("data-original", "yes"));
    await page.evaluate(session => {
      localStorage.setItem("sb-127-auth-token", JSON.stringify(session));
      const channel = new BroadcastChannel("sb-127-auth-token");
      channel.postMessage({ event: "SIGNED_IN", session });
      channel.close();
    }, authSession);
    await page.locator("header .nav-link-account").waitFor({ state: "attached" });
    expect(await page.locator("[data-guest-flow][data-original=yes]").count()).toBe(1);
    expect(await stored()).toBeNull();
  });

  it("비회원이 직접 고른 위험과 표시를 저장한 뒤 로그인 문서로 이동한다", async () => {
    await open({ guest: true });
    expect(await page.locator("header a[href='/login']").isVisible()).toBe(true);
    const guestApi = origin + "/api/risk-v0/first-time-guest/";
    await page.route(guestApi + "jobs", route => route.fulfill({ json: { jobs: [{ id: "T00001", label: "현장 정리" }] } }));
    await page.route(guestApi + "preview", route => {
      parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: true });
      return route.fulfill({ json: { rows, customJobCandidates: [{ concept: "C:custom", hazard: "선반 낙하" }] } });
    });
    await page.route(guestApi + "draft", route => {
      parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: true, presenceRequired: true });
      return route.fulfill({ json: { rows: [] } });
    });
    await page.route("**/login?**", route => route.fulfill({ contentType: "text/html", body: "<h1>Login</h1>" }));
    await start().click();
    await page.getByRole("button", { name: /건물 관리/ }).click();
    await button("일 고치기").click();
    await button("목록에 없는 일이 있어요").click();
    await page.getByRole("textbox", { name: "일 이름" }).fill("선반 정리");
    await button("다음").click();
    await button("선반 낙하").click();
    await button("다음").click();
    await page.getByRole("article").first().getByRole("button", { name: "빼기" }).click();
    await button("평가표 초안 보기").click();
    await page.getByText("저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.", { exact: true }).waitFor();
    expect(await page.locator("header a[href='/login']").isVisible()).toBe(false);
    const requests: string[] = [];
    page.on("request", req => requests.push(req.url()));
    await button("로그인하고 이어서 저장").click();
    await page.waitForURL(origin + "/login?next=/tools/risk-ledger");
    expect(requests).toEqual([page.url()]);
    const packet = JSON.parse((await stored())!);
    expect(packet.v).toBe(2);
    expect(packet.answers).toEqual({
      business: answers.business, jobs: answers.jobs, customConcept: answers.customConcept, customJob: answers.customJob,
      rowAnswers: Object.fromEntries(rows.map(({ key }, i) =>
        [key, { value: i === 0 ? "no" : "unanswered", source: "proposal" }])),
    });
  });
});

it.each(["C:선반", "C/1", "c".repeat(121), ""])("저장·복원에서 유효하지 않은 후보 ID를 버린다 (%s)", concept => {
  const values = new Map<string, string>();
  const storage = {
    setItem: (key: string, value: string) => values.set(key, value),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  };
  const invalid = { ...answers, customConcept: concept };
  saveCarry(storage, invalid, 100);
  expect(JSON.parse(values.get(CARRY_KEY)!).answers).not.toHaveProperty("customConcept");
  storage.setItem(CARRY_KEY, JSON.stringify({ v: 1, savedAt: 100, answers: invalid }));
  const recovered = readCarry(storage, 100, () => true);
  expect(recovered?.customJob).toBe(answers.customJob);
  expect(recovered).not.toHaveProperty("customConcept");
});

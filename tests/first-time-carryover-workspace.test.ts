import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CARRY_KEY, carryRows, readCarry, saveCarry, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/carry";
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
  business: "90101", jobs: ["T00001"], customJob: "선반 정리",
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
    expect(Object.keys(chunk.modules).filter(id => /first-time[/\\]process-names\.(json|ts)$/.test(id))).toEqual([]);
    script = chunk.code;
    const css = "output" in bundle && bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!css || css.type !== "asset") throw new Error("Missing workspace stylesheet");
    stylesheet = String(css.source);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 90_000);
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

  async function open({ existing = false, earlier = false, failCreate = false, canAnalyzePhotos = false, organizations = [org], saved = answers, failPreview = false, guest = false, restaurant = false, path = "/", seed = true, confirmSave = true, previewStatus = 503, previewCode = "UNAVAILABLE", previewGate = Promise.resolve() } = {}) {
    const previews: unknown[] = [];
    const creates: unknown[] = [];
    const packet = JSON.stringify({ v: 3, requestId: '12222222-2222-4222-8222-222222222222', savedAt: Date.now(), answers: { ...saved, rowAnswers: carryRows(saved) } });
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
        case "cycles": return route.fulfill({ json: { cycles: existing || creates.length ? [cycle] : [] } });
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
          return route.fulfill({ json: { rows, hasEarlierCycles: earlier, customJobCandidates: [{ concept: "C:custom", hazard: "선반 낙하" }] } });
        case "first-time":
          creates.push(route.request().postDataJSON());
          if (failCreate && creates.length === 1) return route.fulfill({ status: 503, json: { message: "저장 실패" } });
          parseFirstTimeAnswers(route.request().postDataJSON().answers, { allIndustries: !restaurant, presenceRequired: true });
          return route.fulfill({ json: { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: 3, needsCheck: 2, excluded: 1 } });
        default: throw new Error(`Unexpected ledger request: ${url.pathname}`);
      }
    });
    const query = new URLSearchParams();
    if (seed) query.set("seed", "1");
    if (restaurant) query.set("restaurant", "1");
    await page.goto(origin + path + "?" + query + "#workspace-resume");
    if (seed && !guest && confirmSave && organizations.flatMap(o => o.sites).length === 1 && saved.business !== "not-allowed" && path === "/") await button("여기에 저장").click();
    return { packet, previews, creates };
  }
  const stored = () => page.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const start = () => page.getByRole("button", { name: /^처음 만들어요/ });
  const noScope = () => page.getByRole("heading", { name: "내 사업장 만들기" }).waitFor();
  const proposal = () => page.getByText(notice, { exact: true }).waitFor();

  it("counts only changed rows and separates preserved conflicts in bulk review", async () => {
    await open({ seed: false, existing: true });
    const assessments = ["default", "conflict", "manual"].map(id => ({
      id, firstTime: true, defaultAssignment: id !== "manual", manualAssignment: id === "manual",
      fields: { hazard: id, owner: "Kim", due: id === "manual" ? "" : "2027-01-06" }, scale: {}, acceptable: "unknown"
    }));
    await page.route("**/ledger/assessments?**", route => route.fulfill({ json: { cycle, assessments, scales: [], bindings: [] } }));
    await page.route("**/ledger/quality?**", route => route.fulfill({ json: {
      policy: "reason", summary: { required: 1, warning: 0 }, findings: [{
        ruleId: "RQ-R04", message: "기한", basis: [], level: "required", target: { kind: "row", assessmentId: "manual" }
      }]
    } }));
    const writes: string[] = [];
    await page.route("**/ledger/assessments/*", route => {
      const id = route.request().url().split("/").pop()!;
      writes.push(id);
      const row = assessments.find(item => item.id === id)!;
      if (id === "conflict") {
        row.fields.owner = "Other";
        row.manualAssignment = true;
        row.defaultAssignment = false;
        return route.fulfill({ status: 409, json: { message: "변경" } });
      }
      row.fields.owner = "Lee";
      return route.fulfill({ json: { assessment: row } });
    });
    await page.getByTestId("cycle-select").selectOption(cycle.id);
    await button("한꺼번에 바꾸기").click();
    await page.getByText("직접 고친 1줄은 그대로 둬요").waitFor();
    const person = page.getByLabel("맡을 사람", { exact: true }).filter({ visible: true });
    expect(await person.inputValue()).toBe("");
    await person.fill("Kim");
    await page.getByText("바꿀 줄이 없어요.").waitFor();
    expect(await button("0줄 바꾸기").isDisabled()).toBe(true);
    await page.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).fill("Lee");
    await button("2줄 바꾸기").click();
    await page.getByText("1줄을 저장했어요. 다른 곳에서 바뀐 1줄은 그대로 뒀어요.").waitFor();
    expect(writes).toEqual(["default", "conflict"]);
  });

  it("keeps forty suggestions short", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open({ seed: false });
    await page.route("**/ledger/first-time-preview", route => route.fulfill({ json: {
      rows: Array.from({ length: 40 }, (_, i) => ({ ...rows[0], key: "T00001:C" + i, job: "조리" }))
    } }));
    await start().click();
    await page.getByRole("button", { name: /^창고/ }).click();
    await page.getByRole("button", { name: /조리 · 위험 40개/ }).waitFor();
    expect(await page.getByRole("button", { name: /이 일은 안 해요$/ }).count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(2110);
    expect(await button("평가표 만들기").evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(844);
    await page.getByRole("button", { name: /조리 · 위험 40개/ }).click();
    await button("나머지 30줄 보기").click();
    await button("빼기").first().click();
    await page.getByText("39개 넣음 · 1개 뺌", { exact: true }).waitFor();
  });

  it.each(["block", "reason"])("reopens a field card, counts each row once and respects %s", async policy => {
    const gate = requestGate();
    await open({ seed: false, existing: true });
    await page.route("**/ledger/assessments?**", route => route.fulfill({ json: {
      cycle: { ...cycle, created_at: "2026-12-22T16:00:00Z", conducted_from: "2026-12-23", person_in_charge: "Kim" }, bindings: [], scales: [],
      assessments: [{ id: "field", firstTime: true, fields: { hazard: "포장 — 어떤 상황인지 현장에서 확인해 적어 주세요" }, scale: {}, acceptable: "unknown" }]
    } }));
    await page.route("**/ledger/quality?**", route => route.fulfill({ json: {
      policy, summary: { required: 2, warning: 0 }, findings: ["RQ-R04", "RQ-R02"].map(ruleId => ({
        ruleId, message: "확인 필요", basis: [], level: "required", target: { kind: "row", assessmentId: "field" }
      }))
    } }));
    await page.getByTestId("cycle-select").selectOption(cycle.id);
    await page.getByText("위험 1개 중 0개를 채워 두었어요. 1개는 현장에서 보고 적어 주세요.").waitFor();
    await button("확인하고 받기").click();
    await page.getByText(/12월 23일 Kim/).waitFor();
    await button("확정하고 엑셀 받기").click();
    await button("먼저 적기").waitFor();
    expect(await button("이대로 확정하고 받기").count()).toBe(policy === "block" ? 0 : 1);
    if (policy === "reason") expect(await page.getByLabel(/남은 것을 채우지 못한 이유/).inputValue()).toContain("위험 1개");
    await button("먼저 적기").click();
    const editor = page.getByTestId("risk-row-editor");
    await expect.poll(() => editor.getByLabel("기한").evaluate(node => node === document.activeElement)).toBe(true);
    await button("안내 문구 지우기").click();
    expect(await editor.getByLabel("위험요인 문장").inputValue()).toBe("포장");
    await editor.getByLabel("허용 가능 여부").selectOption("conditional");
    await editor.getByLabel("허용 조건").fill("보호구 착용");
    const patches: unknown[] = [];
    await page.route("**/ledger/assessments/field", async route => {
      patches.push(route.request().postDataJSON());
      await gate.wait;
      await route.fulfill({ status: 400, json: { message: "저장 실패" } });
    });
    await button("저장하고 다음 줄").click();
    gate.release();
    await page.getByText("저장 실패", { exact: true }).waitFor();
    expect(patches).toMatchObject([{ acceptable: "conditional", fields: { hazard: "포장", acceptanceCondition: "보호구 착용" } }]);
    expect(await editor.getByLabel("허용 조건").inputValue()).toBe("보호구 착용");
  });

  it.each([false, true])("confirms from a single employee count and only retries the failed step (%s)", async failConfirm => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open({ seed: false });
    const requests: string[] = [];
    await page.route("**/ledger/first-time", route => route.fulfill({ json: { cycleId: cycle.id, rowCount: 40 } }));
    // This stub bypasses the shared creation handler, so also expose its draft on the pre-confirm read.
    await page.route("**/ledger/cycles?**", route => route.fulfill({ json: { cycles: [{ ...cycle, conducted_from: "2026-12-23", person_in_charge: "Kim" }] } }));
    await page.route("**/ledger/assessments?**", route => route.fulfill({ json: {
      cycle: { ...cycle, conducted_from: "2026-12-23", person_in_charge: "Kim" }, bindings: [], scales: [],
      assessments: Array.from({ length: 40 }, (_, i) => ({ id: String(i), defaultAssignment: true, fields: { process: "조리", hazard: "위험 " + i, owner: "Kim", due: "2027-01-06" }, scale: { riskLevel: "중" }, acceptable: "unknown" }))
    } }));
    await page.route("**/ledger/records?**", route => route.fulfill({ json: { participation: requests.includes("join") ? [{ participant_count: 3 }] : [], sharing: [], tbmCards: [] } }));
    await page.route("**/ledger/participation", route => {
      requests.push("join");
      expect(route.request().postDataJSON()).toMatchObject({ participantCount: 3, heldAt: "2026-12-23", method: "site_walkthrough" });
      return route.fulfill({ json: {} });
    });
    await page.route("**/ledger/confirm", route => {
      requests.push("confirm");
      if (failConfirm && requests.length === 2) return route.fulfill({ status: 503, json: { message: "confirm failed" } });
      return route.fulfill({ json: { cycle: { ...cycle, status: "confirmed" } } });
    });
    await page.route("**/ledger/standard-exports", route => {
      requests.push("excel");
      return route.fulfill({ status: 503, json: { message: "offline" } });
    });
    await start().click();
    await page.getByRole("button", { name: /^창고/ }).click();
    await button("평가표 만들기").click();
    await button("확인하고 받기").waitFor();
    await page.locator("#risk-step-fix").getByText("평가표를 만들었어요 · 위험 40개", { exact: true }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(2110);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await button("한꺼번에 바꾸기").click();
    await page.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).fill("Lee");
    await button("40줄 바꾸기").waitFor();
    await button("확인하고 받기").click();
    await page.getByText(/^한꺼번에 바꾸던 내용이 남아 있어요/).waitFor();
    expect(await page.getByLabel("함께 본 직원 수").isVisible()).toBe(false);
    await button("한꺼번에 바꾸기").click();
    await button("한꺼번에 바꾸기").click();
    // 비운 칸은 바꾸지 않는다는 뜻이라 받기를 막지 않는다
    await page.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).fill("");
    await button("확인하고 받기").click();
    await page.getByLabel("함께 본 직원 수").fill("3");
    await button("확정하고 엑셀 받기").click();
    if (failConfirm) {
      await page.getByText(/참여 기록까지 저장했어요/).waitFor();
      await button("확정하고 엑셀 받기").click();
    }
    await page.getByText(/평가는 확정했어요/).waitFor();
    await button("엑셀 받기").click();
    await expect.poll(() => requests).toEqual(["join", "confirm", ...(failConfirm ? ["confirm"] : []), "excel", "excel"]);
  });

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
    await open({ failCreate: true });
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

  it("reopens a saved draft after a failed read without creating it twice", async () => {
    const saved = { business: "korean", jobs: ["prep"], presence: {} };
    const preview = requestGate();
    const state = await open({ saved, restaurant: true, previewGate: preview.wait });
    await page.route("**/ledger/quality?**", route => route.fulfill({ status: 503, json: { message: "회차 열기 실패" } }), { times: 1 });
    const create = requestGate();
    await page.route("**/ledger/first-time", async route => { await create.wait; await route.fallback(); });
    try {
      preview.release();
      await page.getByText("평가표를 만드는 중이에요…", { exact: true }).waitFor();
    } finally { create.release(); }
    await page.getByText("회차 열기 실패", { exact: true }).waitFor();
    await button("평가표 열기").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    await expect.poll(() => state.previews.length).toBe(1);
    expect(state.creates).toHaveLength(1);
  });

  it("이어 쓰지 않은 회원은 기존 회차 열기로 점검한 뒤 선택한 화면으로 간다", async () => {
    const state = await open({ seed: false });
    await start().click();
    await page.getByRole("button", { name: /^창고/ }).click();
    await button("평가표 만들기").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button").allTextContents()).toEqual(["1고르기", "2정하기", "3받기"]);
    expect(state.creates).toHaveLength(1);
    expect(state.previews).toHaveLength(1);
  });

  it("E9 저장한 선택이 없으면 회원 후보가 있어도 제안본으로 이어진다", async () => {
    await open({ saved: answers, failCreate: true });
    await proposal();
    expect(await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).count()).toBe(0);
  });

  it("E12 일 편집 뒤 옛 서버가 후보를 보내도 제안으로 돌아간다", async () => {
    await open({ failCreate: true });
    await proposal();
    await button("일 고치기").click();
    await button("다음").click();
    await button("평가표 만들기").waitFor();
    expect(await button("선반 낙하").count()).toBe(0);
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
      expect(route.request().postDataJSON()).toEqual({ companyName: "포장실", siteName: "포장실" });
      return route.fulfill({ json: { organizations: [{ ...org, name: "포장실", sites: [{ ...org.sites[0], name: "포장실" }] }] } });
    });
    expect(await page.locator("form input").count()).toBe(1);
    await page.getByLabel("사업장(가게) 이름").fill("포장실");
    await button("저장하고 계속").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(await stored()).toBeNull();
    expect(state.previews).toHaveLength(1);
    expect(state.creates).toHaveLength(1);
  });

  it("로그인 뒤 저장 실패는 표시를 유지하고 같은 요청으로 다시 저장한다", async () => {
    const state = await open({ failCreate: true });
    await page.getByText("저장 실패", { exact: true }).waitFor();
    const row = page.getByRole("article").filter({ hasText: rows[0].hazard });
    expect(await row.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse((await stored())!).requestId).toBe("12222222-2222-4222-8222-222222222222");
    await button("다시 저장").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toHaveLength(2);
    expect(state.creates[0]).toMatchObject({ requestId: "12222222-2222-4222-8222-222222222222" });
    expect(state.creates[1]).toEqual(state.creates[0]);
    await expect.poll(() => state.previews.length).toBe(1);
  });

  it.each<[string, (typeof org)[], string]>([
    ["한 사업장", [org], "합성 현장에 저장해요"],
    ["다른 조직에 같은 이름", [org, { id: "org2", name: "다른 조직", sites: [{ id: "site2", name: " 합성 현장 " }] }], "합성 조직 · 합성 현장에 저장해요"],
    ["조직 이름이 공백", [{ ...org, name: "   " }, { id: "org2", name: "다른 조직", sites: [{ id: "site2", name: "합성 현장" }] }], "합성 현장에 저장해요"],
  ])("이어 연 제안본에 저장할 사업장을 보인다(%s)", async (_label, organizations, text) => {
    const state = await open({ organizations, failCreate: true });
    if (organizations.length > 1) {
      const destination = page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
      expect(await destination.inputValue()).toBe("");
      expect(state.previews).toHaveLength(0);
      expect(state.creates).toHaveLength(0);
      await destination.selectOption(site.id);
    }
    await proposal();
    await page.getByText("저장 실패", { exact: true }).waitFor();
    expect(state.creates).toHaveLength(1);
    expect(await page.getByText(text, { exact: true }).count()).toBe(1);
    expect(await page.getByText("저장할 사업장:").count()).toBe(0);
  });

  it("saves carried answers only at the chosen site and reads that site's defaults", async () => {
    await page.addInitScript(() => {
      localStorage.setItem("safeclaw:first-time-owner:site", "이전 담당");
      localStorage.setItem("safeclaw:first-time-owner:other", "새 담당");
    });
    const state = await open({ organizations: [org, { id: "org2", name: "다른 조직", sites: [{ id: "other", name: "분점" }] }] });
    const destination = page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
    expect(await destination.inputValue()).toBe("");
    expect(state.creates).toEqual([]);
    const before = JSON.parse((await stored())!).requestId;
    await destination.selectOption("other");
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    // 첫 자동 저장은 이어쓰기에 적힌 번호를 쓴다(delta_12). 탭을 복제해도 같은 평가표가 두 번 생기지 않는다
    expect(state.creates[0]).toMatchObject({ requestId: before });
    expect(state.previews).toMatchObject([{ siteId: "other" }]);
    expect(state.creates).toMatchObject([{ siteId: "other", organizationId: "org2", answers,
      requestId: expect.any(String), defaults: { owner: "새 담당", personInCharge: "새 담당" } }]);
    expect(await stored()).toBeNull();
    await button("확인하고 받기").click();
    await page.getByText(/평가자 미정/).waitFor();
    expect(await page.getByTestId("risk-ledger").innerText()).not.toContain("이전 담당");
  });

  it("사업장이 하나여도 누르기 전에는 만들지 않고, 처음 화면으로 나가면 앞사람의 답을 지운다", async () => {
    const state = await open({ confirmSave: false });
    await page.getByRole("heading", { name: org.sites[0].name + "에 저장할까요?" }).waitFor();
    await page.waitForTimeout(500);
    expect(state.creates).toEqual([]);
    expect(state.previews).toEqual([]);
    await button("처음 화면으로").click();
    await start().waitFor();
    expect(await stored()).toBeNull();
    expect(state.creates).toEqual([]);
  });

  it("저장에 실패한 답은 누른 계정만 이어 쓰고, 다른 계정으로 다시 열면 지운다", async () => {
    const state = await open({ failCreate: true });
    await page.getByText("저장 실패", { exact: true }).waitFor();
    const mine = JSON.parse((await stored())!);
    expect(mine).toMatchObject({ attempted: true, owner: expect.any(String) });
    const reopen = async (packet: object) => {
      state.previews.length = 0;
      await page.evaluate(({ key, value }) => { sessionStorage.setItem(key, value); history.replaceState(null, "", location.pathname + location.hash); }, { key: CARRY_KEY, value: JSON.stringify(packet) });
      await page.reload();
    };
    await reopen(mine);
    await button("평가표 만들기").waitFor();
    expect(await button("여기에 저장").count()).toBe(0);
    // 주인을 모르는 답은 이미 시도했어도 먼저 묻는다
    await reopen({ ...mine, owner: undefined });
    await button("여기에 저장").waitFor();
    expect(state.previews).toEqual([]);
    await reopen({ ...mine, owner: "다른 계정" });
    await expect.poll(stored).toBeNull();
    await page.waitForTimeout(500);
    expect(await button("여기에 저장").count()).toBe(0);
    expect(state.previews).toEqual([]);
    expect(state.creates).toHaveLength(1);
  });

  it("사업장을 만드는 사이 다른 탭이 사업장을 더 만들었으면 어디에 저장할지 묻는다", async () => {
    const other = { id: "org2", name: "다른 조직", sites: [{ id: "other", name: "분점" }] };
    const state = await open({ organizations: [] });
    await noScope();
    // 다른 탭이 마지막으로 연 사업장
    await page.evaluate(() => localStorage.setItem("safeclaw:risk-site:worker", "other"));
    await page.route("**/ledger/context", route => route.fulfill({ json: { organizations: [org, other] } }));
    await page.getByLabel("사업장(가게) 이름").fill("포장실");
    await button("저장하고 계속").click();
    const destination = page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
    await destination.waitFor();
    await page.waitForTimeout(500);
    expect(state.previews).toEqual([]);
    expect(state.creates).toEqual([]);
    await destination.selectOption(org.sites[0].id);
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toMatchObject([{ siteId: org.sites[0].id }]);
  });

  it("사업장을 만든 뒤에는 마지막에 연 곳이 아니라 방금 적은 사업장을 연다", async () => {
    const other = { id: "org2", name: "다른 조직", sites: [{ id: "other", name: "분점" }] };
    const mine = { id: "org", name: "포장실", sites: [{ id: "site", name: "포장실" }] };
    await open({ organizations: [], seed: false });
    await noScope();
    await page.evaluate(() => localStorage.setItem("safeclaw:risk-site:worker", "other"));
    await page.route("**/ledger/context", route => route.fulfill({ json: { organizations: [other, mine] } }));
    await page.getByLabel("사업장(가게) 이름").fill("포장실");
    await button("시작하기").click();
    await expect.poll(() => page.getByRole("combobox", { name: "지금 사업장" }).inputValue()).toBe("site");
  });

  it("다른 탭이 먼저 만들었으면 저장할 사업장을 회사 이름과 함께 적고, 안내도 같은 곳을 가리킨다", async () => {
    const first = { id: "org", name: "가 회사", sites: [{ id: "site", name: "본사" }] };
    const last = { id: "org2", name: "나 회사", sites: [{ id: "other", name: "본사" }] };
    await open({ organizations: [] });
    await noScope();
    await page.evaluate(() => localStorage.setItem("safeclaw:risk-site:worker", "other"));
    await page.route("**/ledger/context", route => route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { code: "WORKSPACE_CHANGED", message: "이름이 달라요" } })
      : route.fulfill({ json: { organizations: [first, last] } }));
    await page.getByLabel("사업장(가게) 이름").fill("다른 이름");
    await button("저장하고 계속").click();
    await page.getByText("이미 만든 사업장이 있어요. 나 회사 · 본사").waitFor();
    expect(await page.getByTestId("risk-ledger").innerText()).not.toContain("가 회사 · 본사를 열었어요");
    await button("여기에 만들기").click();
    await button("평가표 만들기").waitFor();
    expect(await page.locator("body").innerText()).not.toContain("이미 만든 사업장을 열었어요. 가 회사");
    expect(await page.locator("body").innerText()).toContain("이미 만든 사업장을 열었어요. 나 회사 · 본사");
  });

  it("돌아온 사업장이 하나여도 적은 회사와 다르면 회사 이름을 보이고 묻는다", async () => {
    const other = { id: "org", name: "가 회사", sites: [{ id: "site", name: "본사" }] };
    const state = await open({ organizations: [] });
    await noScope();
    await page.route("**/ledger/context", route => route.fulfill({ json: { organizations: [other] } }));
    await button("본사와 사업장 이름이 달라요").click();
    await page.getByLabel("사업장(가게) 이름").fill("본사");
    await page.getByLabel("회사 이름").fill("나 회사");
    await button("저장하고 계속").click();
    await page.getByRole("heading", { name: "본사에 저장할까요?" }).waitFor();
    await page.waitForTimeout(500);
    expect(await page.getByTestId("risk-ledger").innerText()).toContain("가 회사");
    expect(state.previews).toEqual([]);
    expect(state.creates).toEqual([]);
    await button("여기에 저장").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toMatchObject([{ siteId: "site" }]);
  });

  it("사업장이 없는 계정은 사업장을 만들기 전에 고른 내용을 지울 수 있다", async () => {
    const state = await open({ organizations: [] });
    await noScope();
    await page.route("**/ledger/context", route => route.fulfill({ json: { organizations: [org] } }));
    await button("고른 내용 지우기").click();
    expect(await stored()).toBeNull();
    await page.getByLabel("사업장(가게) 이름").fill("포장실");
    await button("시작하기").click();
    await start().waitFor();
    expect(state.previews).toEqual([]);
    expect(state.creates).toEqual([]);
  });

  it("허용되지 않은 업종이면 키를 지우고 시작 화면을 연다", async () => {
    const state = await open({ saved: { ...answers, business: "not-allowed" } });
    await start().waitFor();
    await expect.poll(stored).toBeNull();
    expect(state.previews).toHaveLength(0);
  });

  it("asks for the assessment type before saving a returning site", async () => {
    const state = await open({ earlier: true });
    await button("정기 평가").waitFor();
    expect(state.creates).toHaveLength(0);
    await page.getByRole("button", { name: /수시 평가/ }).click();
    await button("평가표 만들기").click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toMatchObject([{ assessmentType: "ad_hoc" }]);
  });

  it("uses a separate organization name only when requested", async () => {
    await open({ organizations: [], seed: false });
    await noScope();
    const site = page.getByLabel("사업장(가게) 이름");
    expect(await site.inputValue()).toBe("");
    await site.fill("지점");
    await button("본사와 사업장 이름이 달라요").click();
    await page.getByLabel("회사 이름").fill("합성 회사");
    await page.route("**/ledger/context", route => {
      expect(route.request().postDataJSON()).toEqual({ companyName: "합성 회사", siteName: "지점" });
      return route.fulfill({ json: { organizations: [org] } });
    });
    await button("시작하기").click();
    await start().waitFor();
  });

  it("만들기와 회차 열기를 마친 뒤에도 미리보기는 한 건이다", async () => {
    const state = await open();
    await expect.poll(() => state.creates.length).toBe(1);
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toEqual([{ organizationId: "org", siteId: "site", answers, defaults: expect.any(Object), requestId: expect.any(String) }]);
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
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(await page.getByText("사진으로 위험요인 찾기", { exact: true }).count()).toBe(canAnalyzePhotos ? 1 : 0);
    expect(await page.getByText(/사진 분석은.*초대 회원/).count()).toBe(0);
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
      await page.getByText("회사 이름 " + org.name, { exact: true }).waitFor();
      expect(await page.locator("form input:visible").count()).toBe(1);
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

  it("표시가 있는 작은 일 묶음은 처음부터 펼쳐진다", async () => {
    await open({ failCreate: true });
    await proposal();
    expect(await page.getByRole("button", { name: /현장 정리.*위험 4개/ }).getAttribute("aria-expanded")).toBe("true");
    const row = page.getByRole("article").filter({ hasText: rows[3].hazard });
    expect(await row.getByRole("button", { name: "있어요", exact: true }).getAttribute("aria-pressed")).toBe("true");
  });

  it("미리보기 실패 뒤 같은 답으로 다시 불러오고 일을 고치면 이어 열기 안내를 끈다", async () => {
    const state = await open({ failPreview: true, failCreate: true });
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
    await button("평가표 만들기").waitFor();
    expect(await page.getByText(notice).count()).toBe(0);
  });

  it("옛 후보 ID가 남은 이어쓰기도 일 이름과 답을 저장한다", async () => {
    const saved = { ...answers, customConcept: "C:gone" };
    const state = await open({ saved });
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
    expect(state.creates).toMatchObject([{ answers }]);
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
    await page.getByRole("button", { name: /^창고/ }).click();
    await button("일 고치기").click();
    await button("목록에 없는 일이 있어요").click();
    await page.getByRole("textbox", { name: "일 이름" }).fill("선반 정리");
    await button("다음").click();
    await page.getByRole("article").first().getByRole("button", { name: "빼기" }).click();
    await button("평가표 초안 보기").click();
    await page.getByText("저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.", { exact: true }).waitFor();
    await page.getByText("고른 내용은 이 창에 10분 동안 보관돼요.").waitFor();
    expect(await page.locator("header a[href='/login']").isVisible()).toBe(false);
    const requests: string[] = [];
    page.on("request", req => requests.push(req.url()));
    await button("로그인하고 이어서 저장").click();
    await page.waitForURL(origin + "/login?next=/tools/risk-ledger");
    expect(requests).toEqual([page.url()]);
    const packet = JSON.parse((await stored())!);
    expect(packet.v).toBe(3);
    expect(packet.requestId).toMatch(/^[a-f0-9-]{36}$/i);
    expect(packet.answers).toEqual({
      business: "50006", jobs: answers.jobs, customJob: answers.customJob,
      rowAnswers: Object.fromEntries(rows.map(({ key }, i) =>
        [key, { value: i === 0 ? "no" : "unanswered", source: "proposal" }])),
      lastAnswers: packet.answers.rowAnswers,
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
  storage.setItem(CARRY_KEY, JSON.stringify({ v: 3, savedAt: 100, answers: { ...invalid, rowAnswers: carryRows(invalid) } }));
  const recovered = readCarry(storage, 100, () => true);
  expect(recovered?.customJob).toBe(answers.customJob);
  expect(recovered).not.toHaveProperty("customConcept");
});

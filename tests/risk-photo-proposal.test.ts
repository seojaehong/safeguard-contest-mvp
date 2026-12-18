import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FIRST_TIME_JOBS } from "@/lib/risk-v0/first-time/choices";
import { build } from "vite";

let browser: Browser;
let page: Page;
let html: string;

beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: {
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://127.0.0.1"),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      "process.env.NODE_ENV": JSON.stringify("production")
    },
    build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Flow", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing test bundle");
  const js = bundle.output.find(o => o.type === "chunk");
  const css = bundle.output.find(o => o.type === "asset" && o.fileName.endsWith(".css"));
  if (!js || css?.type !== "asset") throw new Error("Missing workspace assets");
  html = `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${css.source}</style><div id="root"></div>
    <script>window.process={env:{},browser:true};</script><script>${js.code.replace(/<\/script/gi, "<\\/script")}</script></html>`;
  browser = await chromium.launch();
}, 60000);

beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => console.error(error));
});
afterEach(async () => { await page?.close(); });
afterAll(async () => { await browser?.close(); }, 30000);

const labels = ["추락", "끼임", "넘어짐"];
const limitMessage = "오늘 쓸 수 있는 사진 분석 횟수를 모두 썼어요.";
const button = (name: string) => page.getByRole("button", { name, exact: true });
const card = () => page.getByRole("region", { name: "사진에서 찾은 위험" });

async function open(options: { guest?: boolean; denied?: boolean; failFirst?: boolean; fix?: boolean; limit?: string; blocked?: boolean } = {}) {
  const writes: unknown[] = [];
  const usage: string[] = [];
  const cycle = { id: "draft", status: "draft", cycle_label: "합성 평가표", assessment_type: "initial" };
  const rows = FIRST_TIME_JOBS.map(job => ({ key: job.id + ":test", job: job.label, group: "화상", question: "뜨겁나요?", hazard: "화상 위험", controlMeasure: "장갑" }));
  const candidates = labels.map((label, i) => ({
    id: String(i), label, detail: "현장 확인",
    harness: { authority: "safeclaw-db-mcp", status: options.blocked && i === 1 ? "insufficient" : "confirmed",
      confirmedAt: "2026-12-18", evidence: [{ sourceId: "ref", sourceType: "safeclaw-db", title: "작업대 점검" }],
      confirmedControls: [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] },
    userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true }
  }));
  const session = { access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
    user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} } };
  await page.route("**/*", async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: html });
    if (pathname === "/fixture-session") return route.fulfill({ json: options.guest ? null : session });
    if (pathname === "/api/input-photos/hazard-analysis") {
      if (options.limit) return route.fulfill({ status: 429, json: { code: options.limit, message: limitMessage } });
      return route.fulfill({ json: { ok: true, analysis: { status: "analyzed", candidates } } });
    }
    const key = pathname.split("/").at(-1)!;
    if (key === "usage") usage.push(request.postDataJSON().event);
    if (key === "assessments" && request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      if (options.failFirst && writes.length === 1) return route.fulfill({ status: 500, json: { message: "저장 실패" } });
      return route.fulfill({ status: 201, json: { assessment: { id: String(writes.length), fields: body.fields, scale: {}, acceptable: "unknown" } } });
    }
    const data: Record<string, unknown> = {
      context: { organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }], canAnalyzePhotos: !options.denied },
      cycles: { cycles: options.fix ? [cycle] : [] }, assessments: { cycle, assessments: [{ id: "existing", fields: { hazard: "기존 위험" }, scale: {}, acceptable: "unknown" }], bindings: [], scales: [] },
      scales: { builtins: [], registered: [] }, actions: { actions: [] }, decisions: { decisions: [] },
      records: { participation: [], sharing: [], tbmCards: [] }, quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] },
      "first-time-preview": { rows }, preview: { rows },
      "first-time": { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: rows.length, needsCheck: rows.length, excluded: 0 }
    };
    return route.fulfill({ json: data[key] ?? {} });
  });
  await page.goto("http://127.0.0.1/tools/risk-ledger?restaurant#workspace-resume");
  if (options.fix) {
    await page.getByText("저장한 평가표 열기", { exact: true }).click();
    await page.getByTestId("cycle-select").selectOption("draft");
    await page.getByRole("button", { name: /^고치기 /u }).click();
  } else {
    await page.getByText("처음 만들어요", { exact: true }).first().click();
    if (!options.guest) await button("건너뛰기").click();
    await button("한식 음식점").click();
    await button("다음").click();
    await page.getByText("남긴 위험 7개").waitFor();
  }
  return { writes, usage };
}

async function choose(count = 1) {
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.locator('input[type="file"]:visible').setInputFiles(Array.from({ length: count }, (_, i) => ({
    name: `scene-${i}.png`, mimeType: "image/png", buffer: Buffer.from(png, "base64")
  })));
}

describe("photo proposals", { timeout: 30000 }, () => {
  it.each([{ guest: true }, { denied: true }])("hides the photo entry for %o", async options => {
    await open(options);
    const flow = page.getByTestId("risk-first-time");
    expect(await flow.getByText("사진으로 위험 더하기").count()).toBe(0);
    expect(await flow.locator('input[type="file"]').count()).toBe(0);
  });

  it("shows the proposed hazards, their evidence and ten local thumbnails without horizontal overflow", async () => {
    await open();
    await choose(10);
    await card().getByText("사진에서 찾은 위험 · 3개").waitFor();
    await card().locator("img").nth(9).waitFor();
    expect(await card().getByText(/^제안/).count()).toBe(3);
    expect(await page.getByText("남긴 위험 10개").count()).toBe(1);
    const first = card().locator("article").first();
    expect(await first.getByText("현장 확인").isVisible()).toBe(false);
    await first.getByText("근거 보기").click();
    expect(await first.getByText("작업대 점검").isVisible()).toBe(true);
    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      wide: Array.from(document.querySelectorAll("body *"))
        .filter(el => el.getBoundingClientRect().right > 390
          && !Array.from(el.children).some(child => child.getBoundingClientRect().right > 390))
        .slice(0, 8)
        .map(el => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().width)}w "${(el.textContent ?? "").slice(0, 30)}"`),
    }));
    expect(overflow.width, overflow.wide.join(" | ")).toBeLessThanOrEqual(390);
    const url = await card().locator("img").first().getAttribute("src");
    expect(url).toMatch(/^blob:/);
    await choose();
    await expect.poll(() => card().locator("img").count()).toBe(1);
    expect(await page.evaluate(async src => fetch(src).then(() => true, () => false), url!)).toBe(false);
  });

  it("writes only kept candidates to the new cycle with photo provenance", async () => {
    const { writes, usage } = await open();
    await choose();
    await card().getByRole("button", { name: "빼기", exact: true }).nth(1).click();
    await button("평가표 만들기").click();
    await page.getByTestId("first-time-done").getByText(/위험 9개/).waitFor();
    expect(writes).toEqual(["추락", "넘어짐"].map(label => ({
      organizationId: "org", siteId: "site", cycleId: "draft",
      fields: { hazard: label + " · 현장 확인", identificationMethod: "사진 분석 후보" }
    })));
    await expect.poll(() => usage.filter(name => name.startsWith("photo_"))).toEqual(["photo_suggest_view", "photo_suggest_add", "photo_suggest_add"]);
  });

  it("continues after a failed write, skips unconfirmed evidence and reports both counts", async () => {
    const { writes, usage } = await open({ failFirst: true, blocked: true });
    await choose();
    await card().waitFor();
    await button("평가표 만들기").click();
    const notice = page.getByTestId("first-time-done").getByRole("status");
    await notice.waitFor();
    expect(await notice.textContent()).toMatch(/위험 1개를 넣지 못했어요.*위험 1개는 제외/);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ fields: { hazard: "넘어짐 · 현장 확인" } });
    await expect.poll(() => usage.filter(name => name === "photo_suggest_add")).toHaveLength(1);
  });

  it("restores the original count on removal and enables creation for photo-only selections", async () => {
    await open();
    await choose();
    await card().getByText("모두 빼기").click();
    expect(await page.getByText("남긴 위험 7개").count()).toBe(1);
    await button("모두 빼기").last().click();
    expect(await button("평가표 만들기").isDisabled()).toBe(true);
    await card().getByText("모두 넣기").click();
    expect(await card().locator('button[aria-pressed="true"]').count()).toBe(3);
    expect(await button("평가표 만들기").isEnabled()).toBe(true);
  });

  it("adds the remaining candidates once in the fix panel", async () => {
    const { writes } = await open({ fix: true });
    await choose();
    await card().locator("img").waitFor();
    await button("평가표에 넣기").nth(1).click();
    await button("평가표에 넣었어요").waitFor();
    await button("모두 넣기").click();
    await expect.poll(() => button("평가표에 넣었어요").count()).toBe(3);
    expect(writes).toMatchObject(["끼임", "추락", "넘어짐"].map(label => ({ fields: { hazard: label + " · 현장 확인" } })));
    expect(await button("모두 넣기").isDisabled()).toBe(true);
  });

  it.each(["PHOTO_DAILY_LIMIT", "PHOTO_MONTHLY_BUDGET"])("shows the server message for %s", async limit => {
    await open({ limit });
    await choose();
    await page.getByText(limitMessage, { exact: true }).waitFor();
    expect(await card().count()).toBe(0);
  });
});

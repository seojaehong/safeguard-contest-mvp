import { removeEveryRow } from "./helpers/proposal-page";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FIRST_TIME_JOBS } from "@/lib/risk-v0/first-time/choices";
import { build } from "vite";

let browser: Browser;
let page: Page;
type TestPage = { html: string; assets: Map<string, string | Uint8Array> };
let proposalPage: TestPage;

async function buildPage(entry: string): Promise<TestPage> {
  const assets = new Map<string, string | Uint8Array>();
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: {
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://127.0.0.1"),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      "process.env.NODE_ENV": JSON.stringify("production")
    },
    build: { write: false, lib: { entry: resolve(`tests/helpers/${entry}.ts`), name: "Flow", formats: ["es"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing test bundle");
  for (const asset of bundle.output) {
    if (asset.type === "chunk") assets.set("/" + asset.fileName, asset.code);
    if (asset.type === "asset" && asset.fileName.endsWith(".js")) assets.set("/" + asset.fileName, asset.source);
  }
  const js = bundle.output.find(o => o.type === "chunk" && o.isEntry);
  const css = bundle.output.find(o => o.type === "asset" && o.fileName.endsWith(".css"));
  if (js?.type !== "chunk" || css?.type !== "asset") throw new Error("Missing workspace assets");
  const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${css.source}</style><div id="root"></div>
    <script>window.process={env:{},browser:true};</script><script type="module" src="/${js.fileName}"></script></html>`;
  return { html, assets };
}

beforeAll(async () => {
  proposalPage = await buildPage("first-time-industry-page");
  browser = await chromium.launch();
}, 120000);

beforeEach(async () => {
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(25000);
  page.on("pageerror", error => console.error(error));
});
afterEach(async () => { await page?.close(); });
afterAll(async () => { await browser?.close(); }, 120000);

const labels = ["추락", "끼임", "넘어짐"];
const limitMessage = "오늘 쓸 수 있는 사진 분석 횟수를 모두 썼어요.";
const button = (name: string) => page.getByRole("button", { name, exact: true });
const card = () => page.getByRole("region", { name: "사진에서 찾은 위험" });

async function open(options: { start?: boolean; partial?: boolean; confirmed?: boolean; carried?: boolean; guest?: boolean; denied?: boolean; failFirst?: boolean; busyStatus?: number; fix?: boolean; limit?: string; blocked?: boolean; face?: boolean; excluded?: boolean } = {}) {
  const uploads: Buffer[] = [];
  const writes: unknown[] = [];
  // 얼굴이 하나 있다고 답하면 MediaPipe 재검사를 건너뛴다 — 느린 CI 에서 화면 배치만 보는 시험이 검출 시간에 묶이지 않게
  await page.addInitScript(face => {
    Object.defineProperty(window, "FaceDetector", { configurable: true, value: class { async detect() { return face ? [{ boundingBox: { x: 0, y: 0, width: 4, height: 4 } }] : []; } } });
  }, Boolean(options.face));
  const usage: string[] = [];
  const cycle = { id: "draft", status: options.confirmed ? "confirmed" : "draft", conducted_from: "2026-12-02", conducted_to: "2026-12-05", person_in_charge: "평가담당갑", cycle_label: "합성 평가표", assessment_type: "initial" };
  const row = { id: "existing", fields: { hazard: "기존 위험" }, scale: {}, acceptable: "unknown", anchorRow: null, carriedFrom: options.carried ? "prior" : null };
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
    if (request.isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: proposalPage.html });
    const asset = proposalPage.assets.get(pathname);
    if (asset) return route.fulfill({ contentType: "text/javascript", body: Buffer.from(asset) });
    if (pathname.startsWith("/mediapipe/")) return route.fulfill({ path: resolve("public" + pathname) });
    if (pathname === "/fixture-session") return route.fulfill({ json: options.guest ? null : session });
    if (pathname === "/api/input-photos/hazard-analysis") {
      uploads.push(request.postDataBuffer()!);
      if (options.busyStatus) return route.fulfill({ status: options.busyStatus, json: { code: options.busyStatus === 503 ? "PHOTO_ANALYSIS_CONCURRENCY_LIMIT" : "RATE_LIMIT_EXCEEDED" } });
      if (options.limit) return route.fulfill({ status: 429, json: { code: options.limit, message: limitMessage } });
      if (options.excluded) return route.fulfill({ status: 502, json: { ok: false, code: "PHOTO_ANALYSIS_FAILED", message: "사진에서 확정할 후보 없음", analysis: { status: "failed", candidates: [] } } });
      return route.fulfill({ json: { ok: true, analysis: { status: "analyzed", candidates } } });
    }
    const key = pathname.split("/").at(-1)!;
    if (key === "context" && options.partial) return route.fulfill({ json: { organizations: [
      { id: "org", name: "기존회사", sites: request.method() === "POST" ? [{ id: "site", name: "현장" }] : [] }
    ] } });
    if (key === "usage") usage.push(request.postDataJSON().event);
    if (key === "existing" && request.method() === "PATCH") {
      const body = request.postDataJSON();
      writes.push(body);
      Object.assign(row.fields, body.fields);
      if (body.acceptable) row.acceptable = body.acceptable;
      return route.fulfill({ json: { assessment: row } });
    }
    if (key === "assessments" && request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      if (options.failFirst && writes.length === 1) return route.fulfill({ status: 500, json: { message: "저장 실패" } });
      return route.fulfill({ status: 201, json: { assessment: { id: String(writes.length), fields: body.fields, scale: {}, acceptable: "unknown" } } });
    }
    const data: Record<string, unknown> = {
      context: { organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }], canAnalyzePhotos: !options.denied },
      cycles: { cycles: options.fix ? [cycle] : [] }, assessments: { cycle, assessments: [row], bindings: [], scales: [] },
      scales: { builtins: [], registered: [] }, actions: { actions: [] }, decisions: { decisions: options.confirmed ? [{ id: "d", meeting_on: "2026-12-03", decision: "교체 결정", confirmed_by_name: "확인자을", status: "modified", basis: "합성 근거" }] : [] },
      records: { participation: [], sharing: [], tbmCards: [] }, quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] },
      "first-time-preview": { rows }, preview: { rows },
      "first-time": { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: rows.length, needsCheck: rows.length, excluded: 0 }
    };
    return route.fulfill({ json: data[key] ?? {} });
  });
  await page.goto("http://127.0.0.1/tools/risk-ledger?restaurant#workspace-resume");
  if (options.start) return { writes, usage, uploads };
  if (options.fix) {
    await page.getByTestId("cycle-select").locator("option[value=draft]").waitFor({ state: "attached" });
    if (!await page.getByTestId("cycle-select").isVisible()) await page.getByText("저장한 평가표 열기", { exact: true }).click();
    await page.getByTestId("cycle-select").selectOption("draft");
    await page.getByRole("button", { name: /^고치기 /u }).click();
  } else {
    await page.getByText("처음 만들어요", { exact: true }).first().click();
    if (!options.guest) await button("건너뛰기").click();
    await button("한식 음식점").click();
    await button("다음").click();
    await page.getByText("위험 7개를 담았어요").waitFor();
  }
  return { writes, usage, uploads };
}

async function choose(count = 1) {
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await page.locator('input[type="file"]:visible').setInputFiles(Array.from({ length: count }, (_, i) => ({
    name: `scene-${i}.png`, mimeType: "image/png", buffer: Buffer.from(png, "base64")
  })));
}

describe("document photo attachments", () => {
  let commandPage: TestPage;
  beforeAll(async () => { commandPage = await buildPage("command-photo-page"); }, 120000);

  async function openComposer() {
    const uploads: string[] = [];
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url());
      if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: commandPage.html });
      const asset = commandPage.assets.get(pathname);
      if (asset && !pathname.includes("photo-face-worker")) return route.fulfill({ contentType: "text/javascript", body: Buffer.from(asset) });
      if (pathname === "/api/input-photos/hazard-analysis") {
        uploads.push(pathname);
        const candidates = ["추락", "협착"].map(label => ({
          label, detail: "현장 확인", sourcePhotoNames: ["site.jpg"],
          harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: "2026-12-18",
            evidence: [{ sourceId: "ref", sourceType: "safeclaw-db", title: "작업대 점검" }],
            confirmedControls: [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] },
          userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true }
        }));
        return route.fulfill({ json: { ok: true, analysis: { status: "analyzed", summary: "사진 A 요약", candidates } } });
      }
      if (pathname === "/api/export/pdf") return route.fulfill({ json: { admission: { ready: true } } });
      return route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({
        access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} }
      }));
      Object.defineProperty(window, "FaceDetector", { configurable: true, value: class {
        async detect() { return [{ boundingBox: { x: 4, y: 4, width: 10, height: 10 } }]; }
      } });
    });
    await page.goto("http://127.0.0.1/workspace");
    const input = page.locator('input[type="file"][multiple]').first();
    await input.waitFor({ state: "attached", timeout: 5000 });
    const buffer = Buffer.from(await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]), "base64");
    const photo = { name: "site.png", mimeType: "image/png", buffer };
    return { input, photo, uploads };
  }

  const broken = { name: "bad.heic", mimeType: "image/heic", buffer: Buffer.from("bad") };
  it.each(["cancel", "decode"])("preserves analysis and both decisions on %s", async reason => {
    const { input, photo, uploads } = await openComposer();
    await input.setInputFiles(photo);
    const panel = page.locator(".input-photo-hazard-panel");
    await panel.getByRole("button", { name: "추가", exact: true }).first().click({ timeout: 5000 });
    await panel.getByRole("button", { name: "무시" }).last().click();
    if (reason === "cancel") {
      await page.evaluate(() => { Object.defineProperty(window, "FaceDetector", { value: undefined }); });
      const dialog = page.waitForEvent("dialog");
      const picked = input.setInputFiles(photo);
      await (await dialog).dismiss();
      await picked;
    } else await input.setInputFiles(broken);
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('input[type="file"][multiple]')?.disabled);
    expect(await panel.innerText()).toContain("사진 A 요약");
    expect(await panel.getByText("추가됨").count()).toBe(1);
    expect(await panel.getByText(/협착/).count()).toBe(0);
    expect(await panel.locator("img").count()).toBe(1);
    expect(uploads).toHaveLength(1);
  });

  it("shows a visible preparation alert at 390px without an upload", async () => {
    const { input, uploads } = await openComposer();
    await input.setInputFiles(broken);
    const error = page.getByRole("alert").filter({ hasText: "사진을 읽거나 JPEG로 변환하지 못했어요" });
    await error.waitFor({ timeout: 4000 });
    const box = await error.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    expect(uploads).toHaveLength(0);
  });
});

describe("photo proposals", { timeout: 30000 }, () => {
  it("sends the mosaicked thumbnail JPEG alone, stripping the source bytes", async () => {
    const { uploads } = await open();
    await page.evaluate(() => {
      Object.defineProperty(window, "FaceDetector", { value: class {
        async detect() {
          return [{ boundingBox: { x: 30, y: 30, width: 40, height: 40 } }];
        }
      } });
    });
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 100;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 100, 100);
      ctx.fillStyle = "#000";
      for (let x = 0; x < 100; x += 2) ctx.fillRect(x, 0, 1, 100);
      return canvas.toDataURL().split(",")[1];
    });
    const source = Buffer.from(png, "base64");
    await page.locator('input[type="file"]:visible').setInputFiles({ name: "site.png", mimeType: "image/png", buffer: source });
    await card().getByText("얼굴 1곳을 흐렸어요", { exact: true }).waitFor();
    const preview = await card().locator("img").evaluate(async image => {
      const blob = await (await fetch((image as HTMLImageElement).src)).blob();
      const bitmap = await createImageBitmap(blob);
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const pixel = (x: number) => ctx.getImageData(x, 50, 1, 1).data[0];
      return { bytes: Array.from(new Uint8Array(await blob.arrayBuffer())), type: blob.type,
        center: [pixel(50), pixel(51)], edge: [pixel(0), pixel(1)] };
    });
    expect(preview.type).toBe("image/jpeg");
    expect(preview.center.every(value => value > 100 && value < 155)).toBe(true);
    expect(preview.edge[1] - preview.edge[0]).toBeGreaterThan(200);
    expect(uploads).toHaveLength(1);
    expect(uploads[0].includes(source)).toBe(false);
    expect(uploads[0].includes(Buffer.from(preview.bytes))).toBe(true);
    expect(uploads[0].toString("latin1").match(/filename="/g)).toHaveLength(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  it("strips JPEG metadata even when there are no detections", async () => {
    const { uploads } = await open();
    const jpeg = Buffer.from(await page.evaluate(() => document.createElement("canvas")
      .toDataURL("image/jpeg").split(",")[1]), "base64");
    const exif = Buffer.from("Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0site-location-marker", "binary");
    const source = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([255, 225, 0, exif.length + 2]), exif, jpeg.subarray(2)]);
    await page.locator('input[type="file"]:visible').setInputFiles({ name: "site.jpg", mimeType: "image/jpeg", buffer: source });
    await card().waitFor();
    expect(uploads).toHaveLength(1);
    expect(uploads[0].includes("site-location-marker")).toBe(false);
    expect(uploads[0].includes("image/jpeg")).toBe(true);
    expect(await card().getByText(/곳을 흐렸어요/).count()).toBe(0);
  });

  it("requires fresh consent on detection failure and never falls back to the PNG", async () => {
    const { uploads } = await open();
    await page.evaluate(() => {
      Object.defineProperty(window, "FaceDetector", { value: class {
        async detect() { throw new Error("Unavailable"); }
      } });
    });
    await page.route("**/mediapipe/**", route => route.abort());
    for (const allow of [false, true]) {
      const dialog = page.waitForEvent("dialog");
      const picked = choose();
      const prompt = await dialog;
      expect(uploads).toHaveLength(0);
      expect(prompt.message()).toBe("얼굴 흐림을 할 수 없어요. 사람 얼굴이 없는 사진이면 그대로 보낼 수 있어요");
      if (allow) await prompt.accept();
      else await prompt.dismiss();
      await picked;
      if (!allow) {
        await page.getByText("사진을 준비하고 있습니다.").waitFor({ state: "hidden" });
        expect(uploads).toHaveLength(0);
      }
    }
    await card().waitFor();
    expect(uploads).toHaveLength(1);
    expect(uploads[0].includes("image/jpeg")).toBe(true);
    expect(uploads[0].includes("image/png")).toBe(false);
    expect(await card().getByText(/곳을 흐렸어요/).count()).toBe(0);
  });

  it("detects a public-domain synthetic face using only local MediaPipe assets", async () => {
    const { uploads } = await open();
    await page.evaluate(() => {
      document.addEventListener("change", () => performance.mark("selection"), true);
      const original = window.fetch.bind(window);
      window.fetch = (url, init) => {
        if (url === "/api/input-photos/hazard-analysis") performance.measure("prepare", "selection");
        return original(url, init);
      };
    });
    const assets: string[] = [];
    await page.route("**/mediapipe/**", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://127.0.0.1") return route.abort();
      assets.push(url.pathname);
      return route.fulfill({ path: resolve("public" + url.pathname) });
    });
    const input = page.locator('input[type="file"]:visible');
    for (const phase of ["cold", "warm"]) {
      const sent = page.waitForRequest("**/api/input-photos/hazard-analysis");
      await input.setInputFiles(resolve("tests/fixtures/stylegan2-face.jpg"));
      await sent;
      const duration = await page.evaluate(() => performance.getEntriesByName("prepare").at(-1)?.duration);
      console.info("Photo preparation to request", phase, duration, "ms");
      await card().getByText(/얼굴 [1-9]\d*곳을 흐렸어요/).waitFor();
    }
    expect(uploads).toHaveLength(2);
    expect(assets.filter(path => path.endsWith(".wasm"))).toHaveLength(1);
    expect(assets.filter(path => path.endsWith(".tflite"))).toHaveLength(1);
  });

  it.each([{ guest: true }, { denied: true }])("hides the photo entry for %o", async options => {
    await open(options);
    const flow = page.getByTestId("risk-first-time");
    expect(await flow.getByText("사진으로 위험 더하기").count()).toBe(0);
    expect(await flow.locator('input[type="file"]').count()).toBe(0);
  });

  it("shows the proposed hazards, their evidence and ten local thumbnails without horizontal overflow", async () => {
    await open({ face: true });
    await choose(10);
    await card().getByText("사진에서 찾은 위험 · 3개").waitFor();
    await card().locator("img").nth(9).waitFor();
    expect(await card().getByText(/^제안/).count()).toBe(3);
    expect(await page.getByText("위험 10개를 담았어요").count()).toBe(1);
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
    // 느린 검사 기계에서는 사진을 다시 준비하는 데 1초를 넘긴다
    await expect.poll(() => card().locator("img").count(), { timeout: 10_000 }).toBe(1);
    expect(await page.evaluate(async src => fetch(src).then(() => true, () => false), url!)).toBe(false);
  });

  it("writes only kept candidates to the new cycle with photo provenance", async () => {
    const { writes, usage } = await open();
    await choose();
    await card().getByRole("button", { name: "빼기", exact: true }).nth(1).click();
    await button("평가표 만들기").click();
    await page.getByText(/평가표를 만들었어요 · 위험 9개/).waitFor();
    expect(writes).toEqual(["추락", "넘어짐"].map(label => ({
      organizationId: "org", siteId: "site", cycleId: "draft",
      defaultAssignment: true,
      fields: { hazard: label + " · 현장 확인", identificationMethod: "사진 분석 후보", controlMeasure: "난간 점검", owner: "", due: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u) }
    })));
    await expect.poll(() => usage.filter(name => name.startsWith("photo_"))).toEqual(["photo_suggest_view", "photo_suggest_add", "photo_suggest_add"]);
  });

  it("continues after a failed write, skips unconfirmed evidence and reports both counts", async () => {
    const { writes, usage } = await open({ failFirst: true, blocked: true });
    await choose();
    await card().waitFor();
    await button("평가표 만들기").click();
    const done = page.getByText(/평가표를 만들었어요 · 위험 8개/);
    await done.waitFor();
    expect(await done.textContent()).toMatch(/위험 1개를 넣지 못했어요.*위험 1개는 제외/);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ fields: { hazard: "넘어짐 · 현장 확인" } });
    await expect.poll(() => usage.filter(name => name === "photo_suggest_add")).toHaveLength(1);
  });

  it("restores the original count on removal and enables creation for photo-only selections", async () => {
    await open();
    await choose();
    await card().getByText("모두 빼기").click();
    expect(await page.getByText("위험 7개를 담았어요").count()).toBe(1);
    await removeEveryRow(page);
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

  it("says nothing was found, not to retry, when every candidate was excluded", async () => {
    await open({ fix: true, excluded: true });
    await choose();
    await page.getByText("사진에서 위험요인 후보를 찾지 못했습니다. 위험한 곳이 잘 보이게 다시 찍어 보세요.", { exact: true }).waitFor();
    expect(await page.getByText("사진을 분석하지 못했습니다. 다시 시도해 주세요.").count()).toBe(0);
  });

  it.each(["PHOTO_DAILY_LIMIT", "PHOTO_MONTHLY_BUDGET"])("shows the server message for %s", async limit => {
    await open({ limit });
    await choose();
    await page.getByText(limitMessage, { exact: true }).waitFor();
    expect(await card().count()).toBe(0);
  });
});

it.each([429, 503])("22 shows a retry notice for HTTP %i", async busyStatus => {
  await open({ busyStatus, face: true });
  await choose();
  await page.getByText(/분석하지 못했습니다|지금 이용자가 많아요/).first().waitFor();
  expect(await page.getByText("지금 이용자가 많아요. 잠시 뒤 다시 시도해 주세요.", { exact: true }).count()).toBe(1);
}, 30000);

it("06 C2 reuses the submit UUID after a lost response and guards same-tick clicks", async () => {
  await open();
  const ids: string[] = [];
  await page.route("**/ledger/first-time", route => {
    ids.push(route.request().postDataJSON().requestId);
    return ids.length === 1 ? route.fulfill({ status: 502, json: { message: "응답 중단" } }) : route.fallback();
  });
  await button("평가표 만들기").evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  await expect.poll(() => ids.length).toBeGreaterThan(0);
  await page.getByText(/응답 중단|초안을 만들었어요|위험 7개/).first().waitFor();
  expect(ids[0]).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  await page.getByText("응답 중단").waitFor();
  expect(ids).toHaveLength(1);
  await button("평가표 만들기").click();
  await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
  expect(ids).toEqual([ids[0], ids[0]]);
}, 30000);

it("16 preserves the read error and allows reopening the created cycle", async () => {
  await open();
  let reads = 0;
  const cycle = { id: "draft", cycle_label: "합성 평가표", status: "draft", assessment_type: "initial" };
  await page.route("**/ledger/cycles?*", route => route.fulfill({ json: { cycles: [cycle] } }));
  await page.route("**/ledger/assessments?*", route => ++reads === 1
    ? route.fulfill({ status: 500, json: { message: "행 재조회 오류" } }) : route.fallback());
  await button("평가표 만들기").click();
  await expect.poll(() => reads).toBe(1);
  await page.getByText("행 재조회 오류", { exact: true }).waitFor();
  await button("평가표 열기").click();
  await expect.poll(() => reads).toBe(2);
}, 30000);

const navigate = (step: RegExp) => page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: step }).click();

it.each([390, 640, 641])("04 15 shows one acceptance input and retains the row draft at %ipx", async width => {
  await page.setViewportSize({ width, height: 844 });
  const { writes } = await open({ fix: true });
  const editor = page.locator("#risk-edit-existing");
  await editor.locator("summary").first().click();
  const owner = editor.getByRole("textbox", { name: /담당자/ });
  await owner.fill("미저장 담당");
  const select = page.getByRole("combobox", { name: /허용 가능 여부/ });
  expect(await select.count()).toBe(1);
  await select.selectOption("conditional");
  await page.getByRole("textbox", { name: "허용 조건" }).fill("잠금 확인 후");
  await button("조건 저장").click();
  await expect.poll(() => writes.length).toBe(1);
  await page.getByText("처리 중입니다…").waitFor({ state: "hidden" });
  expect(writes[0]).toMatchObject({ acceptable: "conditional", fields: { acceptanceCondition: "잠금 확인 후" } });
  expect(await editor.locator("input[aria-label$=담당자]").inputValue()).toBe("미저장 담당");
  await select.selectOption("unacceptable");
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toMatchObject({ acceptable: "unacceptable", fields: { acceptanceCondition: "" } });
}, 30000);

it("10 displays confirmed dates, owner and decisions without write controls", async () => {
  await open({ fix: true, confirmed: true });
  const record = page.getByTestId("risk-confirm-record");
  expect(await record.isVisible()).toBe(true);
  for (const [name, value] of [["실시 시작일", "2026-12-02"], ["실시 끝날", "2026-12-05"], ["평가 담당자", "평가담당갑"]]) {
    const input = record.getByLabel(name);
    expect(await input.inputValue()).toBe(value);
    expect(await input.isEditable()).toBe(false);
  }
  const decisions = page.getByTestId("risk-decision");
  expect(await decisions.innerText()).toMatch(/수정 채택.*2026-12-03.*교체 결정.*확인자을.*합성 근거/);
  expect(await decisions.locator("input,select,button").count()).toBe(0);
  expect(await record.locator("button").count()).toBe(0);
}, 30000);

it.each([true, false])("C4 expands saved cycles only when present (%s)", async fix => {
  await open({ fix, start: true });
  const picker = page.getByTestId("cycle-select");
  await picker.waitFor({ state: "attached" });
  if (fix) await picker.locator("option[value=draft]").waitFor({ state: "attached" });
  expect(await picker.isVisible()).toBe(fix);
});

it.each([false, true])("13 keeps a separate upload except for explicit carry (%s)", async carried => {
  await open({ fix: true, carried });
  const requests: string[] = [];
  await page.route("**/ledger/{cycles,uploads}", route => {
    requests.push(route.request().url().split("/").at(-1)!);
    return route.fulfill({ status: 503, json: { message: "stop at first write" } });
  });
  await navigate(/^시작하기/);
  await page.getByText("쓰던 서식이 있어요", { exact: true }).click();
  await page.getByTestId("start-upload").setInputFiles({ name: "test.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("xlsx") });
  await expect.poll(() => requests.length).toBe(1);
  expect(requests).toEqual([carried ? "uploads" : "cycles"]);
}, 30000);

it.each([0, 1])("N1 checks 50 MiB plus %i bytes before cycle creation", async extra => {
  await open({ start: true });
  const writes: string[] = [];
  await page.route("**/ledger/cycles", route => {
    writes.push(route.request().method());
    return route.fulfill({ status: 500, json: {} });
  });
  await page.getByText("쓰던 서식이 있어요", { exact: true }).click();
  await page.getByTestId("start-upload").evaluate((input, size) => {
    const file = new File(["abc"], "big.xlsx");
    Object.defineProperty(file, "size", { value: size });
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, 50 * 1024 * 1024 + extra);
  await page.getByRole("status").filter({ hasText: /50MB|서식을 읽지 못했습니다/ }).first().waitFor();
  expect(writes).toEqual(extra ? [] : ["POST"]);
  if (extra) expect(await page.getByRole("status").filter({ hasText: /50MB/ }).count()).toBe(1);
}, 30000);

it("C2 guards a row save before the next render", async () => {
  const { writes } = await open({ fix: true });
  const editor = page.locator("#risk-edit-existing");
  await editor.locator("summary").first().click();
  await editor.getByRole("textbox", { name: /담당자/ }).fill("합성 담당");
  await editor.getByRole("button", { name: /저장$/ }).evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  await page.getByText(/위험성을 저장했습니다/).waitFor();
  expect(writes).toHaveLength(1);
}, 30000);

it("C3 shows the saved company after resuming an incomplete setup", async () => {
  await open({ start: true, partial: true });
  const name = page.locator("input[name=companyName]");
  expect(await name.inputValue()).toBe("기존회사");
  await page.locator("input[name=siteName]").fill("현장");
  await name.evaluate(input => (input as HTMLInputElement).form?.requestSubmit());
  await page.getByTestId("risk-start").waitFor();
  expect(await page.getByText(/기존회사/).filter({ visible: true }).count()).toBeGreaterThan(0);
}, 30000);

it("C2 ignores same-tick confirmation clicks", async () => {
  await open({ fix: true });
  let calls = 0;
  await page.route("**/ledger/confirm", route => {
    calls++;
    return route.fulfill({ json: { cycle: { id: "draft", status: "confirmed" }, issued: 1 } });
  });
  await navigate(/^확정·내려받기/);
  if (!await page.getByLabel(/완료일/).isVisible()) await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
  await page.getByLabel(/수립 완료일/).fill("2026-12-21");
  await page.getByLabel("확정한 사람").fill("확인자");
  await button("평가 확정하기").evaluate(el => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  // The notice and the finish panel can both show this line for a moment.
  await page.getByText("평가를 확정했어요.").first().waitFor();
  expect(calls).toBe(1);
}, 30000);

it("11 invalidates the old workbook after adding and deleting participation", async () => {
  await open({ fix: true });
  let recorded = false;
  await page.route("**/ledger/standard-exports", route => route.fulfill({ json: { artifact: { edition: "기본" },
    download: { url: "http://127.0.0.1/test.xlsx", expiresInSeconds: 600 } } }));
  await page.route("**/test.xlsx", route => route.fulfill({ headers: { "Content-Disposition": "attachment; filename=test.xlsx" }, body: "fixture" }));
  await page.route("**/ledger/participation**", route => {
    recorded = route.request().method() === "POST";
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/ledger/records?*", route => route.fulfill({ json: {
    participation: recorded ? [{ id: "p", stage: "risk_determination", method: "interview", participant_roles: "반장", held_at: "2026-12-21", participant_count: 1 }] : [], sharing: [], tbmCards: []
  } }));
  await navigate(/^확정·내려받기/);
  const retry = page.getByRole("link", { name: "엑셀 다시 받기" });
  const download = async () => {
    await Promise.all([page.waitForEvent("download"), button("엑셀 받기").click()]);
    await retry.waitFor();
  };
  await download();
  await page.getByText("근로자 참여 기록하기", { exact: true }).click();
  await page.getByRole("spinbutton", { name: "참석 인원", exact: true }).fill("1");
  await button("참여 기록 추가").click();
  await button("지우기").waitFor();
  expect.soft(await retry.count()).toBe(0);
  await download();
  await button("지우기").click();
  await button("지우기 확인").click();
  await expect.poll(() => recorded).toBe(false);
  await page.getByText("처리하고 있어요…").waitFor({ state: "hidden" });
  expect(await retry.count()).toBe(0);

  const methods: string[] = [];
  await page.route("**/ledger/sharing", route => {
    methods.push(route.request().postDataJSON().method);
    return route.fulfill({ json: { ok: true } });
  });
  for (const education of [false, true]) {
    await download();
    await page.getByText(education ? "교육 기록하기" : "결과 공유 기록하기", { exact: true }).click();
    const save = button(education ? "교육 기록 저장" : "공유 기록 저장");
    const form = page.locator("form").filter({ has: save });
    await form.getByLabel(education ? "교육한 시점" : "공유 시점").selectOption("before");
    if (education) await form.getByLabel("교육자 역할").fill("반장");
    await form.getByLabel("대상(직무·부서)").fill("생산팀");
    await form.getByLabel("대상 인원").fill("3");
    await save.click();
    await expect.poll(() => retry.count()).toBe(0);
  }
  expect(methods).toEqual(["posting", "safety_education"]);
}, 45000);

it("14 retries the only failed photo without completing an empty cycle", async () => {
  const { writes } = await open({ face: true, failFirst: true });
  let creates = 0;
  await page.route("**/ledger/first-time", route => {
    creates++;
    return route.fulfill({ json: { cycleId: "one", cycleLabel: "사진 회차", rowCount: 0, needsCheck: 0, excluded: 7 } });
  });
  await page.route("**/ledger/assessments?**", route => {
    expect(new URL(route.request().url()).searchParams.get("cycleId")).toBe("one");
    return route.fulfill({ json: {
      cycle: { id: "one", cycle_label: "사진 회차", status: "draft", assessment_type: "initial" },
      assessments: [{ id: "photo", fields: (writes.at(-1) as { fields: Record<string, string> }).fields, scale: {}, acceptable: "unknown" }], bindings: [], scales: []
    } });
  });
  await choose();
  const remove = card().getByRole("button", { name: "빼기", exact: true });
  await remove.nth(2).click();
  await remove.nth(1).click();
    await removeEveryRow(page);
  await page.getByText("위험 1개를 담았어요", { exact: true }).waitFor();
  await button("평가표 만들기").click();
  await page.getByText(/사진에서 찾은 위험 1개를 넣지 못했어요/).waitFor();
  expect(await page.getByTestId("first-time-done").count()).toBe(0);
  await button("평가표 만들기").click();
  await page.getByText(/평가표를 만들었어요 · 위험 1개/).waitFor();
  expect(creates).toBe(1);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[1]).toMatchObject({ cycleId: "one" });
}, 35000);

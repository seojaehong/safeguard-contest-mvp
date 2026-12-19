import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "vite";
import { connectLocalNextBrowserHarness } from "./helpers/isolated-next-browser-harness";

const evidence = resolve("evaluation/workspace-tbm");
const photo = {
  id: "photo", label: "상자 낙하", detail: "상단 상자가 돌출되어 있어요.",
  harness: { authority: "safeclaw-db-mcp", status: "confirmed", confirmedAt: "2026-12-05",
    evidence: [{ sourceId: "e", sourceType: "mcp", title: "적재 점검", excerpt: "고정" }],
    confirmedControls: [{ text: "상자 고정", evidenceSourceIds: ["e"] }] },
  userDecision: { status: "pending", requiresHarnessConfirmation: true, allowed: ["accepted"] }
};

describe("workspace TBM in Chromium", () => {
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;
  let offlinePage: string | undefined;
  beforeAll(async () => {
    const localOrigin = process.env.WORKSPACE_TBM_TEST_ORIGIN;
    if (localOrigin) {
      mkdirSync(evidence, { recursive: true });
      harness = await connectLocalNextBrowserHarness(localOrigin);
      return;
    }
    const result = await build({
      configFile: false, envDir: false, publicDir: false, logLevel: "error",
      oxc: { jsx: { runtime: "automatic", development: false } },
      resolve: { alias: { "@": resolve(".") } },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://tbm-fixture.localhost"),
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture-anon")
      },
      build: { write: false, lib: { entry: resolve("tests/helpers/workspace-tbm-page.ts"), name: "DailyTbm", formats: ["iife"] } }
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    const chunk = "output" in bundle && bundle.output.find(file => file.type === "chunk");
    if (!chunk) throw new Error("Offline daily workspace build did not produce a browser bundle");
    offlinePage = `<!doctype html><meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true};</script><script>${chunk.code.replace(/<\/script/gi, "<\\/script")}</script>`;
    harness = await connectLocalNextBrowserHarness("http://127.0.0.1");
  }, 160_000);
  afterAll(async () => { await harness?.stop(); }, 45_000);

  it.each(["guest", "empty", "saved"])("uses only selected hazards in the %s session", async mode => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", error => console.error(error.message));
    page.setDefaultTimeout(10_000);
    const requests: string[] = [];
    if (mode !== "guest") {
      await page.addInitScript(() => {
        Object.defineProperty(window, "FaceDetector", { value: class {
          async detect() { return [{ boundingBox: { x: 4, y: 4, width: 16, height: 16 } }]; }
        } });
        const user = { id: "worker", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
        const jwt = [btoa('{"alg":"HS256"}'), btoa(JSON.stringify({ sub: user.id, exp: 4102444800 })), "fixture"].join(".");
        localStorage.setItem("sb-tbm-fixture-auth-token", JSON.stringify({
          user, access_token: jwt, refresh_token: "fixture", expires_at: 4102444800, expires_in: 3600, token_type: "bearer"
        }));
      });
    }
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== harness.baseUrl) return route.abort();
      if (offlinePage && url.pathname === "/workspace") return route.fulfill({ contentType: "text/html", body: offlinePage });
      if (offlinePage && !url.pathname.startsWith("/api/")) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      requests.push(url.pathname);
      const ledger = "/api/risk-v0/ledger/";
      if (url.pathname === ledger + "context") return route.fulfill({ json: { organizations: [{ id: "org", name: "물류센터", sites: [{ id: "site", name: "입고장" }] }] } });
      if (url.pathname === ledger + "cycles") return route.fulfill({ json: { cycles: mode === "saved" ? [{ id: "c", cycle_label: "12월 점검" }] : [] } });
      if (url.pathname === ledger + "assessments") {
        expect(Object.fromEntries(url.searchParams)).toEqual({ organizationId: "org", siteId: "site", cycleId: "c" });
        expect(route.request().headers().authorization).toMatch(/^Bearer /);
        return route.fulfill({ json: { assessments: [{ id: "r", fields: { hazard: "보행자 충돌", controlMeasure: "통로 분리" } },
          { id: "r2", fields: { hazard: "다른 작업" } }] } });
      }
      if (url.pathname === "/api/input-photos/hazard-analysis") return route.fulfill({
        json: { ok: true, analysis: { status: "analyzed", providerMode: "mock", candidates: [photo] } }
      });
      return route.abort();
    });
    try {
      const cyclesLoaded = mode === "guest" ? Promise.resolve() : page.waitForResponse(res => res.url().includes("/ledger/cycles"));
      await page.goto(harness.baseUrl + "/workspace");
      await cyclesLoaded;
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await page.getByLabel("오늘 작업", { exact: true }).fill("입고장에서 지게차로 자재 옮기기");
      if (mode === "saved") {
        const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
        await page.getByLabel("오늘 사진 (선택)").setInputFiles({
          name: "입고장.png", mimeType: "image/png",
          buffer: Buffer.from(png, "base64")
        });
        await page.getByText("얼굴 1곳을 흐렸어요").waitFor();
        await page.getByAltText("현장 사진 1").waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
      await page.getByRole("button", { name: "위험요인 확인", exact: true }).last().click();
      const picker = page.getByRole("button", { name: "위험성평가에서 불러오기" });
      if (mode !== "saved") {
        expect(await picker.count()).toBe(0);
        if (mode === "guest") expect(requests.filter(p => p.includes("/ledger/"))).toEqual([]);
        return;
      }
      await picker.click();
      await page.getByLabel("위험성평가 회차").selectOption("c");
      const list = page.getByRole("list", { name: "오늘 위험요인" });
      await list.getByRole("checkbox", { name: /보행자 충돌/ }).check();
      await list.getByRole("checkbox", { name: /상자 낙하/ }).check();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (!offlinePage) await page.screenshot({ path: resolve(evidence, "workspace-390.png"), fullPage: true, animations: "disabled" });
      await page.getByRole("button", { name: /TBM 만들기/ }).click();
      await page.setViewportSize({ width: 1366, height: 900 });
      for (const title of ["TBM 브리핑", "TBM 기록"]) {
        const body = await page.getByLabel(title, { exact: true }).inputValue();
        expect(body).toContain("통로 분리");
        expect(body).toContain("상자 고정");
        expect(body).not.toContain("다른 작업");
      }
      expect(requests.filter(path => path.startsWith("/api/ask"))).toEqual([]);
      if (!offlinePage) await page.screenshot({ path: resolve(evidence, "workspace-1366.png"), fullPage: true, animations: "disabled" });
      const record = page.getByLabel("TBM 기록", { exact: true });
      await record.fill((await record.inputValue()) + "\n참석자 확인 메모");
      const download = await page.getByRole("link", { name: "TBM 기록 내려받기" }).getAttribute("href");
      expect(decodeURIComponent(download ?? "")).toContain("참석자 확인 메모");
      await page.evaluate(() => Object.defineProperty(navigator, "share", { value: async (payload: ShareData) => {
        document.body.dataset.sharedText = payload.text;
      } }));
      await page.getByRole("button", { name: "TBM 공유" }).click();
      const shared = await page.locator("body").getAttribute("data-shared-text");
      expect(shared).toContain("통로 분리");
      expect(shared).toContain("참석자 확인 메모");
    } finally { await page.close(); }
  }, 60_000);
});

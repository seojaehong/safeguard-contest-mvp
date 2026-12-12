import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { expect } from "vitest";
import { fixtures } from "./batch-snapshot";

export async function mobileDraft() {
  const origin = "http://127.0.0.1";
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, lib: { entry: resolve("tests/acceptance/helpers/batch-guest-page.tsx"), name: "Guest", formats: ["iife"] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw Error("Missing browser bundle");
  const js = bundle.output.find(item => item.type === "chunk");
  const css = bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
  if (!js || css?.type !== "asset") throw Error("Missing guest script or compiled CSS modules");
  const preview = readFileSync(fixtures + "/korean-seven.preview.json");
  const draft: { rows: Array<{ hazard: string }> } = JSON.parse(readFileSync(fixtures + "/korean-seven.draft.json", "utf8"));
  const long = "뜨거운 세척수를 옮기는 중 동료가 작업 동선을 지나가면 물이 튀어 얼굴이나 손에 화상을 입을 수 있고, 바닥에 고인 물을 피하려다가 균형을 잃고 넘어져 다른 작업자와 부딪힐 위험이 있다.";
  draft.rows[0].hazard = long;
  expect([...long].length).toBeGreaterThanOrEqual(80);
  expect(draft.rows.length).toBeGreaterThanOrEqual(6);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      switch (url.pathname) {
        case "/": return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/globals.css"><link rel="stylesheet" href="/modules.css"><body><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></body></html>' });
        case "/globals.css": return route.fulfill({ path: resolve("app/globals.css"), contentType: "text/css" });
        case "/modules.css": return route.fulfill({ body: Buffer.from(css.source), contentType: "text/css" });
        case "/app.js": return route.fulfill({ contentType: "application/javascript", body: js.code });
        case "/api/risk-v0/usage": return route.fulfill({ json: { ok: true } });
        case "/api/risk-v0/first-time-guest/preview": return route.fulfill({ contentType: "application/json", body: preview });
        case "/api/risk-v0/first-time-guest/draft": return route.fulfill({ json: draft });
        default:
          if (/^\/fonts\/[\w-]+\.ttf$/.test(url.pathname) || url.pathname === "/brand/ClawMark.svg") {
            return route.fulfill({ path: resolve("public" + url.pathname) });
          }
          return route.abort();
      }
    });
    await page.goto(origin + "/#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    await page.getByRole("button", { name: "한식 음식점" }).click();
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByRole("button", { name: "평가표 초안 보기" }).click();
    await page.getByText(long, { exact: true }).waitFor();
    const hazards = [...new Set(draft.rows.map(row => row.hazard))].slice(0, 6);
    expect(hazards).toHaveLength(6);
    for (const hazard of hazards) expect(await page.getByText(hazard, { exact: true }).first().isVisible()).toBe(true);
    const dimensions = await page.getByRole("heading", { name: "평가표 초안", exact: true }).evaluate(async heading => {
      await document.fonts.ready;
      const area = heading.parentElement!;
      const doc = document.documentElement;
      return { viewport: [innerWidth, innerHeight],
        area: [area.scrollWidth, area.clientWidth], document: [doc.scrollWidth, doc.clientWidth] };
    });
    console.info("390px", { ...dimensions, sampleRows: draft.rows.length, hazardCharacters: [...long].length });
    expect(dimensions.viewport).toEqual([390, 844]);
    for (const [scroll, client] of [dimensions.area, dimensions.document]) {
      expect(client).toBeGreaterThan(0);
      expect(scroll).toBeLessThanOrEqual(client);
    }
  } finally {
    await browser.close();
  }
}

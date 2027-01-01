import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { preprocessCSS, resolveConfig } from "vite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import HomePage from "@/app/page";
import brand from "@/components/BrandPage.module.css";
import shell from "@/components/LaunchShell.module.css";
import { button, memberBundle } from "./helpers/launch-ux-d-page";

const origin = "http://127.0.0.1";
const startPath = "/tools/risk-ledger";
const notice = "저장은 로그인 뒤 · 올린 엑셀 원본은 바뀌지 않아요";
let browser: Browser;
let assets: Awaited<ReturnType<typeof memberBundle>>;
let home: string;
let homeCss: string;

async function homeModuleCss(file: string, classes: Readonly<Record<string, string>>) {
  // Reuse the exact class names Vitest supplied to HomePage, including its file hashes.
  const config = await resolveConfig({
    configFile: false, envDir: false,
    css: { modules: { generateScopedName: name => classes[name] } },
  }, "build");
  const path = resolve("components", file);
  return (await preprocessCSS(await readFile(path, "utf8"), path, config)).code;
}

beforeAll(async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_ALL_INDUSTRIES", "true");
  home = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
  homeCss = (await Promise.all([
    readFile("app/globals.css", "utf8"),
    homeModuleCss("BrandPage.module.css", brand),
    homeModuleCss("LaunchShell.module.css", shell),
  ])).join("\n");
  assets = await memberBundle();
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await browser?.close();
});

async function openHome(page: Page) {
  const head = (css: string) => `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${css}"><body>`;
  // The existing workspace harness selects its anonymous session with #guest.
  const guest = '<div id="root"></div><script>history.replaceState(null,"","#guest");window.process={env:{},browser:true}</script><script src="/app.js"></script>';
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/": return route.fulfill({ contentType: "text/html", body: head("/home.css") + home + "</body></html>" });
      case startPath: return route.fulfill({ contentType: "text/html", body: head("/app.css") + guest + "</body></html>" });
      case "/home.css": return route.fulfill({ contentType: "text/css", body: homeCss });
      case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
      case "/app.js": return route.fulfill({ contentType: "application/javascript", body: assets.js });
      case "/api/risk-v0/usage": return route.fulfill({ json: { ok: true } });
      case "/login": return route.fulfill({ contentType: "text/html", body: "<title>로그인</title>" });
    }
    if (/^\/fonts\/[\w-]+\.ttf$/.test(url.pathname) || url.pathname === "/brand/ClawMark.svg") {
      return route.fulfill({ path: resolve("public" + url.pathname) });
    }
    return route.abort();
  });
  await page.goto(origin + "/");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

it.each([1280, 390])("U2 %ipx 첫 시작 버튼 바로 아래 작은 안내가 겹침 없이 한두 줄이고 두 시작 경로가 유지된다", async width => {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  page.setDefaultTimeout(5000);
  try {
    await openHome(page);
    expect(await page.locator("body").innerText()).not.toMatch(/5\s*분/u);
    const main = page.getByRole("main");
    const start = main.getByRole("link", { name: "위험성평가표 시작하기", exact: true }).first();
    expect(await start.getAttribute("href")).toBe(startPath);
    const action = await start.evaluate(el => {
      const { left, right, bottom, height } = el.getBoundingClientRect();
      return { left, right, bottom, height, font: parseFloat(getComputedStyle(el).fontSize) };
    });
    const note = await main.getByText(notice, { exact: true }).filter({ visible: true }).evaluateAll(([el]) => {
      if (!el) return null;
      // Measure the actual text fragments, including lines split across inline elements.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const fragments: DOMRect[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        fragments.push(...[...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0));
      }
      const style = getComputedStyle(el);
      return {
        lines: new Set(fragments.map(rect => Math.round(rect.top))).size,
        left: Math.min(...fragments.map(rect => rect.left)),
        right: Math.max(...fragments.map(rect => rect.right)),
        top: Math.min(...fragments.map(rect => rect.top)),
        bottom: Math.max(...fragments.map(rect => rect.bottom)),
        clipped: el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
        font: parseFloat(style.fontSize), opacity: Number(style.opacity),
      };
    });

    await start.click();
    await button(page, /^처음 만들어요/).click();
    await page.getByRole("searchbox", { name: "업종 검색" }).fill("한식");
    const result = button(page, /^한식당(?:\s|$)/u);
    await result.waitFor();
    expect((await result.innerText()).split("\n")[0]).toBe("한식당");
    expect(await result.isEnabled()).toBe(true);
    await button(page, "이전").click();
    await button(page, /^쓰던 서식이 있어요/).click();
    await page.waitForURL(origin + "/login?next=" + startPath);

    expect(note, notice).not.toBeNull();
    if (!note) throw new Error("Missing start notice");
    expect([1, 2]).toContain(note.lines);
    expect(note.opacity).toBeGreaterThan(0);
    expect(note.font).toBeLessThan(action.font);
    expect(note.clipped).toBe(false);
    expect(note.top).toBeGreaterThanOrEqual(action.bottom);
    expect(note.top - action.bottom).toBeLessThanOrEqual(action.height / 2);
    expect(note.bottom).toBeLessThanOrEqual(844);
    expect(note.left).toBeGreaterThanOrEqual(0);
    expect(note.right).toBeLessThanOrEqual(width);
    expect(note.left).toBeLessThan(action.right);
    expect(note.right).toBeGreaterThan(action.left);
  } finally {
    await page.context().close();
  }
}, 20_000);

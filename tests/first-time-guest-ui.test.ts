import { resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { expect, it } from "vitest";

it("비회원이 처음 만들어요를 누르면 플래그에 따라 로그인 안내 또는 초안을 본다", async () => {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, lib: { entry: resolve("tests/helpers/first-time-guest-page.ts"), name: "Guest", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing workspace bundle");
  const js = bundle.output.find(item => item.type === "chunk");
  if (!js) throw new Error("Missing workspace script");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests: string[] = [];
    const origin = "http://127.0.0.1";
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
        '<meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
      if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js.code });
      if (!url.pathname.startsWith("/api/")) return route.abort();
      requests.push(url.pathname);
      if (url.pathname === "/api/risk-v0/first-time-guest/preview") return route.fulfill({ json: {
        rows: [{ key: "cooking:C-X", job: "조리", group: "C-X", question: "화상 위험이 있나요?" }], hasEarlierCycles: false
      } });
      if (url.pathname === "/api/risk-v0/first-time-guest/draft") return route.fulfill({ json: {
        rows: [{ job: "조리", hazard: "화상", controlMeasure: "장갑", needsCheck: false }], rowCount: 1, needsCheck: 0
      } });
      return route.abort();
    });
    await page.goto(origin + "/?flag=off");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    expect(await page.getByRole("status").filter({ hasText: "로그인하면" }).isVisible()).toBe(true);
    expect(requests).toEqual(["/api/risk-v0/usage"]);
    requests.length = 0;
    await page.goto(origin + "/?flag=on#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    expect(await page.getByRole("heading", { name: "어떤 음식점인가요?" }).isVisible()).toBe(true);
    expect(await page.getByText(/사업자등록번호/).count()).toBe(0);
    await page.getByRole("button", { name: "한식 음식점" }).click();
    await page.getByRole("button", { name: "다음" }).click();
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: "다음" }).click();
    await page.getByRole("button", { name: "있어요", exact: true }).click();
    await page.getByRole("button", { name: "평가표 초안 보기" }).click();
    await page.getByRole("table", { name: "평가표 초안" }).waitFor();
    expect(await page.getByRole("columnheader").allTextContents()).toEqual(["일", "위험", "대책", "현장 확인"]);
    expect(await page.getByText("저장하고 엑셀로 받으려면 로그인하세요. 로그인하면 처음부터 다시 답해요.").isVisible()).toBe(true);
    expect(await page.getByRole("link", { name: "로그인", exact: true }).getAttribute("href")).toBe("/login?next=/tools/risk-ledger");
    expect(requests).toEqual(["/api/risk-v0/usage", "/api/risk-v0/first-time-guest/preview", "/api/risk-v0/first-time-guest/draft"]);
  } finally {
    await browser.close();
  }
}, 120_000);

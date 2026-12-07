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
    const events: string[] = [];
    const origin = "http://127.0.0.1";
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
        '<meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
      if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js.code });
      if (!url.pathname.startsWith("/api/")) return route.abort();
      requests.push(url.pathname);
      if (url.pathname === "/api/risk-v0/usage") {
        events.push(route.request().postDataJSON().event);
        return route.fulfill({ json: { ok: true } });
      }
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
    events.length = 0;
    await page.goto(origin + "/?flag=on#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    expect(await page.getByRole("heading", { name: "어떤 음식점인가요?" }).isVisible()).toBe(true);
    expect(await page.getByText(/사업자등록번호/).count()).toBe(0);
    const sample = page.getByTestId("risk-sample-trial");
    expect(await sample.count()).toBe(1);
    expect(await sample.isHidden()).toBe(true);
    await page.getByRole("button", { name: "이전" }).click();
    expect(await sample.isVisible()).toBe(true);
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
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

    expect(events).toEqual(["landing_view"]);
    await page.goto(origin + "/?industries=1#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    const jobs = Array.from({ length: 41 }, (_, i) => ({ id: `T${String(i).padStart(5, "0")}`, label: `일 ${i + 1}` }));
    await page.route("**/first-time-guest/jobs", route => route.fulfill({ json: { jobs } }));
    await page.getByRole("button", { name: "건물 관리" }).click();
    const checkboxes = page.getByRole("checkbox");
    for (let i = 0; i < 40; i++) await checkboxes.nth(i).check();
    await checkboxes.nth(40).click();
    expect(await checkboxes.nth(40).isChecked()).toBe(false);
    expect(await page.getByText("비회원은 일을 40개까지 고를 수 있어요. 로그인하면 전부 볼 수 있어요.").isVisible()).toBe(true);
    await checkboxes.nth(0).uncheck();
    await checkboxes.nth(40).check();
    await page.route("**/first-time-guest/preview", route => route.fulfill({ status: 502, contentType: "text/html", body: "<p>Bad Gateway</p>" }));
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByText("잠시 뒤에 다시 시도해 주세요", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
}, 120_000);

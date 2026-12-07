import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";
import { rolldown } from "rolldown";
import { readSnapshot } from "../../scripts/first-time-repro-all.mjs";

const out = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(out, "../..");
const origin = "http://127.0.0.1";
const snapshot = await readSnapshot(process.argv[2]);
const server = await rolldown({
  input: "guest-handler", platform: "node", resolve: { alias: { "@": root } },
  plugins: [{ name: "guest-handler", resolveId(id) { if (id === "guest-handler") return "\0guest-handler"; },
    load(id) { if (id === "\0guest-handler") return 'export {handleGuestFirstTime} from "@/lib/risk-v0/first-time/guest"; export {krasIndustryDefinition} from "@/lib/risk-v0/first-time/industries";'; } }]
});
const { output: [handler] } = await server.generate({ format: "esm" });
await server.close();
const { handleGuestFirstTime, krasIndustryDefinition } = await import("data:text/javascript;base64," + Buffer.from(handler.code).toString("base64"));
const hazards = { ...snapshot.reader, firstTimeIndustry: async id => krasIndustryDefinition(id, snapshot.industries, snapshot.processes) };

const bundle = await build({ configFile: false, envDir: false, publicDir: false, logLevel: "error",
  resolve: { alias: { "@": root } }, oxc: { jsx: { runtime: "automatic", development: false } },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: { write: false, lib: { entry: path.join(root, "tests/helpers/first-time-industry-page.ts"), name: "Flow", formats: ["iife"] } }
});
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output;
const script = assets.find(item => item.type === "chunk").code;
const css = assets.find(item => item.fileName.endsWith(".css")).source;
const html = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>';
const browser = await chromium.launch({ args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: "ko-KR", serviceWorkers: "block" });
  const errors = [];
  const calls = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) throw Error("External request: " + url.origin);
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
    if (/^\/(fonts|brand)\/[\w.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(root, "public", url.pathname) });
    if (url.pathname === "/api/risk-v0/usage") return route.fulfill({ json: { ok: true } });
    if (!url.pathname.startsWith("/api/risk-v0/first-time-guest/")) return route.abort();
    const action = url.pathname.split("/").at(-1);
    const body = route.request().postDataJSON();
    const result = await handleGuestFirstTime({ method: "POST", action, body, clientKey: "local-capture" },
      { enabled: true, allIndustries: true, hazards });
    assert.equal(result.status, 200, JSON.stringify(result.body).slice(0, 300));
    calls.push({ action, business: body.answers?.business ?? body.business, jobs: body.answers?.jobs,
      options: result.body.jobs, rows: result.body.rows?.length });
    return route.fulfill({ status: result.status, json: result.body });
  });
  const button = name => page.getByRole("button", { name, exact: typeof name === "string" });
  async function selectIndustry(name) {
    await page.goto(origin + "/#guest");
    await page.reload();
    await button(/^처음 만들어요/).click();
    await page.getByRole("searchbox", { name: "업종 검색" }).fill(name);
    await button(new RegExp(name)).click();
  }
  async function capture(file, anchor, extra) {
    await anchor.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await anchor.evaluate(el => window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - 85, behavior: "instant" }));
    const width = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth,
      fits: document.documentElement.scrollWidth <= innerWidth }));
    assert.equal(width.innerWidth, 390);
    assert.equal(width.fits, true);
    await page.screenshot({ path: path.join(out, file), animations: "disabled" });
    console.log(JSON.stringify({ file, ...extra, ...width }));
  }
  const heading = name => page.getByRole("heading", { name });
  await selectIndustry("금융업");
  await heading(/위험 .*개를 제안했어요/).waitFor();
  assert.deepEqual(calls.map(call => call.action), ["jobs", "preview"]);
  await capture("proposal-01-390.png", heading(/위험 .*개를 제안했어요/), { industry: "00001", jobs: calls.at(-1).jobs.length, rows: calls.at(-1).rows });

  await selectIndustry("구역화물운수업");
  await page.getByRole("textbox", { name: "일 이름" }).waitFor();
  assert.deepEqual(calls.at(-1).options.map(job => job.id), ["unlisted"]);
  await capture("proposal-02-390.png", heading("어떤 일을 하나요?"), { industry: "50106", jobs: calls.at(-1).options, directInputVisible: true });

  await selectIndustry("음식및숙박업");
  await heading("어떤 일을 하나요?").waitFor();
  const checked = await page.getByRole("checkbox", { checked: true }).count();
  assert.equal(checked, 40);
  const expected = calls.at(-1).options.slice(0, 40).map(job => job.id);
  await capture("proposal-03-390.png", page.getByRole("status").filter({ hasText: "40개" }), { industry: "91002", options: calls.at(-1).options.length, checked });
  await button("다음").click();
  await heading(/위험 .*개를 제안했어요/).waitFor();
  assert.deepEqual(calls.at(-1).jobs, expected);
  await capture("proposal-04-390.png", heading(/위험 .*개를 제안했어요/), { industry: "91002", jobs: expected.length, rows: calls.at(-1).rows });
  await button("평가표 초안 보기").click();
  const table = page.getByRole("table", { name: "평가표 초안" });
  await table.waitFor();
  assert.deepEqual(calls.at(-1).jobs, expected);
  const count = await table.locator("tbody tr").count();
  assert.equal(count, calls.at(-1).rows);
  await capture("proposal-05-390.png", heading("평가표 초안"), { industry: "91002", jobs: expected.length, draftRows: count });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

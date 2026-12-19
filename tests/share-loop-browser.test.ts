import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { button, memberBundle, openCycle, scope } from "./acceptance/helpers/launch-ux-d-page";

const token = "a".repeat(64);
const link = { id: "link", token, status: "active", timing: "after", expiresAt: "2026-12-20T09:00:00Z" };
const ack = { id: "ack", linkId: link.id, displayName: "김하늘", hazardNote: "냉장고 앞 바닥이 미끄러워요", ackedAt: "2026-12-13T03:21:00Z" };
let browser: Browser;
let owner: Awaited<ReturnType<typeof memberBundle>>;
let worker: string;

beforeAll(async () => {
  browser = await chromium.launch();
  owner = await memberBundle();
  const output = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, lib: { entry: resolve("tests/helpers/share-loop-worker.ts"), name: "WorkerTest", formats: ["iife"] } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!("output" in bundle)) throw new Error("Missing recipient bundle");
  const js = bundle.output.find(x => x.type === "chunk");
  const css = bundle.output.find(x => x.type === "asset" && x.fileName.endsWith(".css"));
  if (!js || !css || css.type !== "asset") throw new Error("Missing recipient assets");
  worker = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${Buffer.from(css.source)}</style><div id="root"></div><script>${js.code.replaceAll("</script>", "<\\/script>")}</script></html>`;
}, 90000);
afterAll(async () => { await browser?.close(); }, 180000);

async function capture(page: Page, name: string, width: number) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (name !== "worker") {
    await page.getByRole("region", { name: "근로자와 공유" }).evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if (process.env.SHARE_SCREENSHOTS === "1") await page.screenshot({ path: `evaluation/share-loop/${name}-${width}.png` });
}

for (const width of [390, 1280]) {
  it(`owner consent, copy, acknowledgements and nomination at ${width}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, permissions: ["clipboard-write", "clipboard-read"] });
    page.setDefaultTimeout(5000);
    let agreed = false;
    let nominated = false;
    try {
      const posts = await openCycle(page, owner, { connectLedger: async p => {
        await p.route("**/api/processing-agreement", r => {
          expect(r.request().postDataJSON()).toMatchObject({ organizationId: scope.organizationId, signerRole: "대표자" });
          agreed = true;
          return r.fulfill({ json: { ok: true, version: "2026-12-24", agreed } });
        });
        await p.route("**/ledger/share-*", r => {
          const req = r.request();
          const path = new URL(req.url()).pathname.split("/").pop();
          if (req.method() === "GET") return r.fulfill({ json: { links: agreed ? [link] : [], acks: [ack], opinions: [ack] } });
          if (path === "share-candidates") {
            expect(req.postDataJSON()).toEqual({ ...scope, ackId: ack.id });
            nominated = true;
            return r.fulfill({ json: { candidate: true } });
          }
          expect(req.postDataJSON()).toEqual({ ...scope, timing: "after" });
          return agreed ? r.fulfill({ json: { link } }) : r.fulfill({ status: 409, json: { code: "processing_agreement_required" } });
        });
      } });
      await button(page, "근로자에게 보내기").click();
      await button(page, "실시 후 결과").click();
      await page.getByRole("radio", { name: "대표자입니다" }).waitFor();
      await capture(page, "consent", width);
      await page.getByRole("radio", { name: "대표자입니다" }).check();
      await page.getByRole("checkbox", { name: /처리위탁/ }).check();
      await button(page, "동의하고 계속").click();
      await button(page, "링크 복사").click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("http://127.0.0.1/share/risk#" + token);
      await page.getByText(/링크를 복사했어요/).waitFor();
      await capture(page, "owner", width);
      await button(page, "확인한 사람").click();
      await page.getByText(ack.displayName, { exact: true }).waitFor();
      await capture(page, "acknowledged", width);
      await button(page, "근로자 의견").click();
      await page.getByText(ack.hazardNote).waitFor();
      await capture(page, "opinions", width);
      await button(page, "위험요인으로 추가").click();
      await page.getByText("다음 회차 후보", { exact: true }).waitFor();
      expect(nominated).toBe(true);
      expect(posts("assessments")).toHaveLength(0);
    } finally { await page.context().close(); }
  }, 30000);

  it(`worker reads, replies and reopens at ${width}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(5000);
    let posted: unknown;
    try {
      await page.route("**/*", r => {
        const req = r.request();
        const path = new URL(req.url()).pathname;
        if (path === "/share/risk") return r.fulfill({ contentType: "text/html", body: worker });
        if (/^\/fonts\/[\w-]+\.ttf$/.test(path)) return r.fulfill({ path: resolve("public" + path) });
        if (path !== "/api/risk-v0/share") return r.abort();
        expect(req.headers()["x-share-token"]).toBe(token);
        if (req.method() === "POST") {
          posted = req.postDataJSON();
          return r.fulfill({ status: 201, json: { ok: true } });
        }
        return r.fulfill({ json: { content: { timing: "after", siteName: "합성 현장", cycleLabel: "겨울 정기평가", items: [
          { hazard: "선반 낙하", riskLevel: "높음", controls: "선반 고정 장치 설치", result: "2026-12-12" },
          { hazard: "통로 미끄러짐", riskLevel: "보통", controls: "미끄럼 방지 매트 설치", result: "진행 중" },
        ] } } });
      });
      await page.goto("http://127.0.0.1/share/risk#" + token);
      await page.getByText("선반 낙하").waitFor();
      await capture(page, "worker", width);
      await page.getByLabel("이름").fill(ack.displayName);
      await page.getByLabel(/이것도 위험해요/).fill(ack.hazardNote);
      await page.getByRole("checkbox").check();
      await button(page, "확인했어요").click();
      await page.getByText("확인됐어요").waitFor();
      expect(posted).toEqual({ displayName: ack.displayName, hazardNote: ack.hazardNote, newOrChanged: true });
      await page.reload();
      await page.getByText("확인됐어요").waitFor();
      expect(await page.locator("body").innerText()).not.toContain(ack.displayName);
    } finally { await page.context().close(); }
  }, 30000);
}

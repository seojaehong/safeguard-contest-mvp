import { resolve } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberBundle, openCycle } from "./acceptance/helpers/launch-ux-d-page";

// 261223 드랍 뒤 — 시작 카드의 큰 글씨를 「하려던 일」로. 가는 곳은 그대로다.
// 「처음 만들어요」「쓰던 서식이 있어요」는 상황 꼬리표로 남겨 이름이 그 말로 시작하게 둔다(기존 수락 시험이 그 이름으로 찾는다).
const origin = "http://127.0.0.1";
const cards = [
  { kicker: "처음 만들어요", title: "우리 업종 위험 바로 보기" },
  { kicker: "쓰던 서식이 있어요", title: "내 엑셀 점검받기" },
] as const;

describe("시작 카드는 하려던 일을 큰 글씨로 적는다", { timeout: 60_000 }, () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);

  async function openGuest(page: Page) {
    const html = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>';
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      switch (url.pathname) {
        case "/": return route.fulfill({ contentType: "text/html", body: html });
        case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
        case "/app.js": return route.fulfill({ contentType: "application/javascript", body: assets.js });
        case "/api/risk-v0/usage": return route.fulfill({ json: { ok: true } });
        case "/login": return route.fulfill({ contentType: "text/html", body: "<title>로그인</title>" });
      }
      if (/^\/fonts\/[\w-]+\.ttf$/.test(url.pathname) || url.pathname === "/brand/ClawMark.svg") return route.fulfill({ path: resolve("public" + url.pathname) });
      return route.abort();
    });
    await page.goto(origin + "/#guest");
    await page.getByRole("heading", { name: "어떻게 시작할까요?" }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
  }

  async function expectTaskWording(card: Locator, { kicker, title }: (typeof cards)[number]) {
    const heading = card.locator("strong");
    expect(await heading.innerText()).toBe(title);
    const label = card.getByText(kicker, { exact: true });
    const [big, small] = await Promise.all([heading, label].map(el => el.evaluate(node => {
      const { top, bottom } = node.getBoundingClientRect();
      return { top, bottom, font: parseFloat(getComputedStyle(node).fontSize) };
    })));
    expect(big.font).toBeGreaterThan(small.font);
    expect(small.bottom).toBeLessThanOrEqual(big.top);
    // 도움말은 계속 버튼 설명으로 읽힌다
    const help = await card.evaluate(el => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? el.querySelector("small")?.textContent ?? "");
    expect(help.trim()).not.toBe("");
  }

  it.each([1280, 390])("비회원 %ipx — 이름·큰 글씨·가는 곳", async width => {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(10_000);
    try {
      await openGuest(page);
      const start = page.locator("#risk-step-start");
      const [create, upload] = cards.map(card => start.getByRole("button", { name: `${card.kicker} ${card.title}`, exact: true }));
      await expectTaskWording(create, cards[0]);
      await expectTaskWording(upload, cards[1]);
      expect(await start.getByRole("button").filter({ hasText: /처음 만들어요|쓰던 서식이 있어요/ }).count()).toBe(2);
      expect(await upload.evaluate(el => document.getElementById(el.getAttribute("aria-describedby")!)!.textContent)).toContain("로그인");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await create.click();
      await page.getByRole("searchbox", { name: "업종 검색" }).waitFor();
      await page.getByRole("button", { name: "이전", exact: true }).click();
      await upload.click();
      await page.waitForURL(origin + "/login?next=/tools/risk-ledger");
    } finally {
      await page.close();
    }
  });

  it.each([1280, 390])("회원 %ipx — 이름·큰 글씨·가는 곳", async width => {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(10_000);
    try {
      await openCycle(page, assets);
      await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: /^시작하기/ }).click();
      const start = page.getByTestId("risk-start");
      const [create, upload] = cards.map(card => start.getByRole("button", { name: new RegExp(`^${card.kicker} ${card.title}`) }));
      await expectTaskWording(create, cards[0]);
      await expectTaskWording(upload, cards[1]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      await upload.click();
      expect(await upload.getAttribute("aria-pressed")).toBe("true");
      await start.getByTestId("risk-upload").waitFor();
      // 업종 고르기는 시작 카드 자리를 통째로 바꾼다
      await create.click();
      await page.getByRole("searchbox", { name: "업종 검색" }).waitFor();
    } finally {
      await page.close();
    }
  });
});

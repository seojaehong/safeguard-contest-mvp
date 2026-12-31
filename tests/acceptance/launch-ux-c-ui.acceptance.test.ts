import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberBundle } from "./helpers/launch-ux-d-page";

const newCard = /처음\s*만들/u;
const existingCard = /(?:쓰던|갖고\s*있는|가지고\s*있는|기존)\s*서식/u;

describe("C1 비로그인 위험성평가표 시작 화면", () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 120_000);
  afterAll(async () => { await browser?.close(); }, 60_000);

  async function asGuest(check: (page: Page, start: Locator) => Promise<void>) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      await page.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://127.0.0.1") return route.abort();
        if (url.pathname === "/tools/risk-ledger") return route.fulfill({ contentType: "text/html",
          body: '<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
        if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: assets.css });
        if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: assets.js });
        if (url.pathname.endsWith("/usage")) return route.fulfill({ json: {} });
        if (url.pathname.startsWith("/api/risk-v0/ledger/")) return route.fulfill({ status: 401,
          json: { code: "UNAUTHORIZED", message: "로그인이 필요해요." } });
        return route.abort();
      });
      await page.goto("http://127.0.0.1/tools/risk-ledger#guest");
      const start = page.locator("#risk-step-start");
      await start.waitFor();
      await check(page, start);
    } finally {
      await context.close();
    }
  }

  it("C1-1 안내 카드의 로그인 링크가 문장 끝에 붙지 않는다", async () => {
    await asGuest(async (_page, start) => {
      const cta = start.getByRole("link", { name: "로그인", exact: true });
      if (!(await cta.isVisible())) {
        await start.getByRole("button", { name: newCard }).click();
      }
      await cta.waitFor();
      expect(await cta.getAttribute("href")).toBe("/login?next=/tools/risk-ledger");

      // Compare rendered text lines, allowing a paragraph, grid, flex or line break.
      const placement = await cta.evaluate(link => {
        const linkRect = link.getBoundingClientRect();
        const root = link.closest("#risk-step-start");
        for (let box = link.parentElement; box; box = box.parentElement) {
          const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
          const lines: DOMRect[] = [];
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            if (link.contains(text) || !text.textContent?.trim()) continue;
            if (!(text.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
            const range = document.createRange();
            range.selectNodeContents(text);
            lines.push(...Array.from(range.getClientRects()).filter(r => r.width && r.height));
          }
          const last = lines.at(-1);
          if (last) {
            return {
              hasGuide: true,
              sameLine: last.top < linkRect.bottom && linkRect.top < last.bottom,
            };
          }
          if (box === root) break;
        }
        return { hasGuide: false, sameLine: false };
      });
      expect(placement).toEqual({ hasGuide: true, sameLine: false });
    });
  }, 120_000);

  it("C1-2 두 시작 카드 모두 보이는 선택 문구로 버튼을 찾을 수 있다", async () => {
    await asGuest(async (_page, start) => {
      for (const family of [newCard, existingCard]) {
        const button = start.getByRole("button", { name: family });
        await button.waitFor();
        const title = button.getByText(family).first();
        const visible = (await (await title.count() ? title : button).innerText())
          .trim().split(/\n/u)[0].trim().replace(/\s+/gu, " ");
        expect(visible).toMatch(family);
        const escaped = visible.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
        expect(await start.getByRole("button", { name: new RegExp(escaped, "u") }).count())
          .toBe(1);
      }
    });
  }, 120_000);

  it("C1-3 견본 상자가 해요체로 체험과 저장·집계 범위를 설명한다", async () => {
    await asGuest(async (_page, start) => {
      const sample = start.getByTestId("risk-sample-trial");
      await sample.waitFor();
      const text = (await sample.innerText()).replace(/\s+/gu, " ");
      expect(text).not.toMatch(/보십시오|니다(?=$|[\s.!?…()[\]·])/u);
      expect(text).toMatch(/로그인\s*(?:없이|하지\s*않아도|안\s*해도)|비로그인/u);
      expect(text).toMatch(/(?:견본|샘플|예시)\s*(?:서식|파일)/u);
      expect(text).toMatch(/먼저|미리/u);
      expect(text).toMatch(/(?:올린|올려\s*준|업로드한|올리신)\s*(?:서식|파일)/u);
      expect(text).toContain("결과");
      expect(text).toMatch(/저장(?:을)?\s*(?:하지\s*않|안\s*해)|저장되지\s*않|저장하지\s*않|남기지\s*않/u);
      expect(text).toMatch(/(?:이용|사용|체험)\s*(?:한\s*)?(?:횟수|건수|수)\s*만/u);
      expect(text).toMatch(/세요|세어|셉|세고|세요|집계|기록|계산|카운트|세어요|세고\s*있/u);
    });
  }, 120_000);

  it("C1-4 선택 전 메뉴가 없고 처음 만들어요는 고르기부터 세 단계다", async () => {
    await asGuest(async (page, start) => {
      const menu = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
      await start.getByRole("button", { name: newCard }).waitFor();
      expect(await menu.count()).toBe(0);
      const hint = page.getByText(/서식을\s*먼저\s*올려\s*주세요/u);
      for (const element of await hint.all()) {
        if (!(await element.isVisible())) continue;
        // Playwright also considers a clipped screen-reader-only box visible.
        const visuallyHidden = await element.evaluate(node => {
          for (let el: Element | null = node; el; el = el.parentElement) {
            const css = getComputedStyle(el);
            if (Number(css.opacity) === 0) return true;
            if (/^inset\(50%/u.test(css.clipPath)) return true;
            if (/^rect\(0(?:px)?,?\s*0(?:px)?,?\s*0(?:px)?,?\s*0(?:px)?\)$/u.test(css.clip)) {
              return true;
            }
          }
          return false;
        });
        expect(visuallyHidden, "빈 단계 메뉴에 업로드 안내가 보임").toBe(true);
      }

      await start.getByRole("button", { name: newCard }).click();
      await menu.waitFor();
      await page.getByRole("searchbox", { name: "업종 검색" }).waitFor();
      expect(await page.getByText(/준비\s*1\s*\/\s*2/).count()).toBe(0);
      expect(await menu.count()).toBe(1);
      expect(await menu.getByRole("button").count()).toBe(3);
      for (const [i, title] of ["고르기", "정하기", "받기"].entries()) {
        const step = menu.getByRole("button", { name: new RegExp("^" + title) });
        expect(await step.and(menu.getByRole("button").nth(i)).count()).toBe(1);
        expect((await step.getAttribute("aria-current")) === "step").toBe(i === 0);
      }
      expect(await menu.getByRole("button", { name: /평가표 확인/ }).count()).toBe(0);
    });
  }, 120_000);
});

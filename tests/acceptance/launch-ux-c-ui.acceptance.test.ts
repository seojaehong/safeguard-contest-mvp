import { createServer, type Server } from "node:http";
import next from "next";
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectLocalNextBrowserHarness } from "../helpers/isolated-next-browser-harness";

const newCard = /처음\s*만들/u;
const existingCard = /(?:쓰던|갖고\s*있는|가지고\s*있는|기존)\s*서식/u;

describe("C1 비로그인 위험성평가표 시작 화면", () => {
  let app: ReturnType<typeof next> | undefined;
  let server: Server | undefined;
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;

  beforeAll(async () => {
    // 운영과 같은 켜짐 상태(페이지·비회원 체험·전 업종). 하네스 보정(Claude, 261211).
    process.env.SAFECLAW_RISK_LEDGER_ENABLED = "true";
    process.env.SAFECLAW_FIRST_TIME_GUEST = "true";
    process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES = "true";
    app = next({ dev: true, hostname: "127.0.0.1" });
    await app.prepare();
    server = createServer(app.getRequestHandler());
    const localServer = server;
    await new Promise<void>((resolve, reject) => {
      localServer.once("error", reject);
      localServer.listen(0, "127.0.0.1", resolve);
    });
    const address = localServer.address();
    if (!address || typeof address === "string") throw new Error("Missing local HTTP port");
    harness = await connectLocalNextBrowserHarness(`http://127.0.0.1:${address.port}`);
  }, 120_000);

  afterAll(async () => {
    try {
      await harness?.stop();
    } finally {
      try {
        if (server?.listening) {
          const localServer = server;
          await new Promise<void>((resolve, reject) => {
            localServer.close(error => error ? reject(error) : resolve());
            localServer.closeAllConnections();
          });
        }
      } finally {
        await app?.close();
      }
    }
  }, 30_000);

  async function asGuest(check: (page: Page, start: Locator) => Promise<void>) {
    const context = await harness.browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(harness.baseUrl).origin) return route.abort();
        if (url.pathname.endsWith("/usage")) return route.fulfill({ json: {} });
        if (url.pathname.startsWith("/api/risk-v0/ledger/")) {
          return route.fulfill({
            status: 401,
            json: { code: "UNAUTHORIZED", message: "로그인이 필요해요." },
          });
        }
        return route.continue();
      });
      await page.goto(`${harness.baseUrl}/tools/risk-ledger`, {
        waitUntil: "domcontentloaded",
        timeout: 90_000,
      });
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
      expect(await cta.evaluate(link =>
        link.classList.length > 0 || link.getAttribute("data-testid") === "login-cta",
      )).toBe(true);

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

  it("C1-4 빈 시작 화면에서 안내는 보이지 않고 평가표 확인은 잠겨 있다", async () => {
    await asGuest(async (page, start) => {
      const menu = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
      const review = menu.getByRole("button", { name: /평가표\s*확인/u });
      await review.waitFor();

      const hint = menu.getByText(/서식을\s*먼저\s*올려\s*주세요/u);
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

      const before = page.url();
      expect(await review.isDisabled()).toBe(true);
      await review.evaluate(button => (button as HTMLElement).click());
      expect(page.url()).toBe(before);
      expect(await start.isVisible()).toBe(true);
      expect(await menu.getByRole("button", { name: /시작하기/u })
        .getAttribute("aria-current")).toBe("step");
    });
  }, 120_000);
});

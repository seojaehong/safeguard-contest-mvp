import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUTH_TRANSACTION_STORAGE_KEY } from "@/lib/auth-callback";

const origin = "http://127.0.0.1";
const key = "safeclaw:last-login-method";
const methods = [
  ["kakao", "카카오로 계속하기"],
  ["google", "구글로 계속하기"],
  ["email", "인증번호 받기"],
] as const;

describe("로그인 방법 선택", { timeout: 60_000 }, () => {
  let browser: Browser;
  let page: Page;
  let script: string;
  let styles: string;

  beforeAll(async () => {
    const result = await build({
      envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } },
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      },
      build: { write: false, lib: { entry: resolve("tests/helpers/login-page.ts"), name: "Login", formats: ["iife"] } },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Missing login bundle");
    const js = bundle.output.find(item => item.type === "chunk");
    const css = bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!js || css?.type !== "asset") throw new Error("Missing login assets");
    script = js.code;
    styles = String(css.source);
    browser = await chromium.launch();
  }, 60_000);

  afterAll(async () => { await browser?.close(); }, 120_000);
  afterEach(async () => { await page?.close(); }, 30_000);
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
    page.setDefaultTimeout(20_000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      switch (url.pathname) {
        case "/login": return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
            styles + '</style><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/login.js"></script></html>',
        });
        case "/login.js": return route.fulfill({ contentType: "application/javascript", body: script });
        case "/brand/Wordmark.svg": return route.fulfill({ path: resolve("public/brand/Wordmark.svg") });
        case "/api/operator-session":
        case "/auth/v1/authorize": return route.fulfill({ status: 204 });
        case "/auth/v1/otp": return route.fulfill({ json: {} });
        default: return route.abort();
      }
    });
    await page.goto(origin + "/login");
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await page.getByText("최근 사용").count()).toBe(0);
  }, 30_000);

  it.each(methods)("%s 버튼을 누르면 방법만 기억하고 다시 열면 해당 버튼만 강조한다", async (method, label) => {
    const email = "fixture@example.test";
    await page.getByLabel("이메일", { exact: true }).fill(email);
    const request = page.waitForRequest(req => new URL(req.url()).pathname ===
      (method === "email" ? "/auth/v1/otp" : "/auth/v1/authorize"));
    await page.getByRole("button", { name: label, exact: true }).click();
    const sent = await request;
    if (method === "email") {
      await page.locator("#admin-email-code").waitFor();
      expect(await page.locator("#admin-email-code").getAttribute("autocomplete")).toBe("one-time-code");
    } else {
      expect(new URL(sent.url()).searchParams.get("provider")).toBe(method);
    }
    const entries = await page.evaluate(() => Object.entries(localStorage));
    expect(JSON.stringify(entries)).not.toContain(email);
    expect(entries.filter(([name]) => !name.startsWith(AUTH_TRANSACTION_STORAGE_KEY + ":"))).toEqual([[key, method]]);
    await page.reload();
    await page.getByRole("heading", { name: "다시 오셨네요" }).waitFor();
    const recent = page.locator("button[data-recent]");
    expect(await recent.count()).toBe(1);
    expect(await recent.innerText()).toContain(label);
    expect(await page.getByText("최근 사용").count()).toBe(1);
    expect(await recent.getByText("최근 사용").isVisible()).toBe(true);
    expect(await recent.evaluate(button => getComputedStyle(button).borderTopWidth)).toBe("2px");
  });

  it("모르는 값은 무시하고 가입 안내에서 약관과 처리방침을 연결한다", async () => {
    await page.evaluate(name => localStorage.setItem(name, "unknown"), key);
    await page.reload();
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await page.getByText("최근 사용").count()).toBe(0);
    const notice = page.locator(".safeclaw-login-terms");
    expect(await notice.textContent()).toBe("가입하면 이용약관이 적용되고, 개인정보는 개인정보 처리방침에 따라 처리됩니다.");
    expect(await notice.getByRole("link", { name: "이용약관" }).getAttribute("href")).toBe("/terms");
    expect(await notice.getByRole("link", { name: "개인정보 처리방침" }).getAttribute("href")).toBe("/privacy");
  });

  it.each(["light", "dark"] as const)("390px %s 화면에서 버튼이 48px 이상이고 가로로 넘치지 않는다", async colorScheme => {
    await page.emulateMedia({ colorScheme });
    for (const [method] of methods) {
      await page.evaluate(([name, value]) => localStorage.setItem(name, value), [key, method]);
      await page.reload();
      await page.getByText("최근 사용").waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      const boxes = await page.locator(".safeclaw-login-form button").evaluateAll(buttons =>
        buttons.map(button => {
          const { width, height, left, right } = button.getBoundingClientRect();
          return { width, height, left, right };
        }));
      expect(boxes).toHaveLength(3);
      expect(boxes[0]).toMatchObject({ width: boxes[1].width, height: boxes[1].height });
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(48);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(390);
      }
    }
  });
});

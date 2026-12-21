import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AUTH_TRANSACTION_STORAGE_KEY, type LoginMethod } from "@/lib/auth-callback";

const origin = "http://127.0.0.1";
const key = "safeclaw:last-login-method";
const email = "fixture@example.test";
const user = { id: "fixture", is_anonymous: false };
const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
const session = {
  access_token: "e30." + payload + ".Zml4dHVyZQ",
  refresh_token: "fixture", expires_in: 3600, token_type: "bearer", user,
};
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
        case "/auth/callback":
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
        case "/auth/v1/token":
        case "/auth/v1/verify": return route.fulfill({ json: session });
        case "/auth/v1/user": return route.fulfill({ json: user });
        case "/tools/risk-ledger": return route.fulfill({ contentType: "text/html", body: "Signed in" });
        default: return route.abort();
      }
    });
    await page.goto(origin + "/login");
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await page.getByText("최근 사용").count()).toBe(0);
  }, 30_000);

  it("네이버 버튼은 검수용 주소로 들어온 때만 보이고 custom:naver 로 시작한다", async () => {
    const naver = page.getByRole("button", { name: "네이버로 계속하기", exact: true });
    expect(await naver.count()).toBe(0);
    await page.goto(origin + "/login?naver=1");
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await naver.count()).toBe(0);

    await page.goto(origin + "/login?naver=review");
    await naver.waitFor();
    expect(await page.locator(".safeclaw-login-social button").allInnerTexts())
      .toEqual(["카카오로 계속하기", "네이버로 계속하기", "구글로 계속하기"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const request = page.waitForRequest(req => new URL(req.url()).pathname === "/auth/v1/authorize");
    await naver.click();
    expect(new URL((await request).url()).searchParams.get("provider")).toBe("custom:naver");
  });

  it("Claude 버튼은 검수용 주소로 들어온 때만 보이고 custom:claude 로 시작한다", async () => {
    await page.goto(origin + "/login");
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    const claude = page.getByRole("button", { name: "Continue with Claude", exact: true });
    expect(await claude.count()).toBe(0);
    await page.goto(origin + "/login?claude=1");
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await claude.count()).toBe(0);

    await page.goto(origin + "/login?claude=review");
    await claude.waitFor();
    expect(await page.locator(".safeclaw-login-social button").allInnerTexts())
      .toEqual(["카카오로 계속하기", "구글로 계속하기", "Continue with Claude"]);
    expect(await claude.locator("svg").getAttribute("aria-hidden")).toBe("true");
    expect(await claude.evaluate(el => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const request = page.waitForRequest(req => new URL(req.url()).pathname === "/auth/v1/authorize");
    await claude.click();
    expect(new URL((await request).url()).searchParams.get("provider")).toBe("custom:claude");
  });

  async function startLogin([method, label]: readonly [LoginMethod, string]) {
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
      expect(await page.locator("button." + method).innerText()).toContain("연결 중");
    }
    const callback = new URL(sent.url()).searchParams.get("redirect_to");
    if (!callback) throw new Error("Missing callback");
    expect(new URL(callback).searchParams.get("auth_tx")).toBeTruthy();
    return callback;
  }

  async function submitCode() {
    await page.locator("#admin-email-code").fill("123456");
    await page.getByRole("button", { name: "확인하고 로그인" }).click();
  }

  async function expectRecent(label: string) {
    await page.getByRole("heading", { name: "다시 오셨네요" }).waitFor();
    const recent = page.locator("button[data-recent]");
    expect(await recent.count()).toBe(1);
    expect(await recent.innerText()).toContain(label);
    expect(await page.getByText("최근 사용").count()).toBe(1);
    expect(await recent.getByText("최근 사용").isVisible()).toBe(true);
    expect(await recent.evaluate(button => getComputedStyle(button).borderTopWidth)).toBe("2px");
  }

  it.each(methods)("%s 인증을 시작해도 배지는 없고 성공한 뒤에만 해당 버튼을 강조한다", async (method, label) => {
    const callback = await startLogin([method, label]);
    const entries = await page.evaluate(() => Object.entries(localStorage));
    expect(JSON.stringify(entries)).not.toContain(email);
    expect(entries.filter(([name]) => !name.startsWith(AUTH_TRANSACTION_STORAGE_KEY + ":"))).toEqual([]);
    expect(await page.getByText("최근 사용").count()).toBe(0);
    if (method === "email") await submitCode();
    else if (method === "google") await page.goto(callback + "&code=fixture");
    else await page.goto(callback + "#access_token=" + session.access_token + "&refresh_token=fixture");
    await page.waitForURL(origin + "/tools/risk-ledger");
    const saved = await page.evaluate(() => {
      localStorage.removeItem("sb-127-auth-token");
      return Object.entries(localStorage);
    });
    expect(saved).toEqual([[key, method]]);
    await page.goto(origin + "/login");
    await expectRecent(label);
  });

  it("이메일 예비 링크로 로그인하면 나중에 시작한 소셜 로그인과 구분한다", async () => {
    const emailLink = await startLogin(methods[2]);
    await page.reload();
    await startLogin(methods[1]);
    expect(await page.evaluate(name => localStorage.getItem(name), key)).toBeNull();
    await page.goto(emailLink + "#access_token=" + session.access_token + "&refresh_token=fixture");
    await page.waitForURL(origin + "/tools/risk-ledger");
    expect(await page.evaluate(name => localStorage.getItem(name), key)).toBe("email");
  });

  it.each(["cancel", "exchange"] as const)("소셜 로그인 중단(%s) 시 기존 배지를 유지한다", async reason => {
    await page.evaluate(name => localStorage.setItem(name, "kakao"), key);
    await page.reload();
    await expectRecent(methods[0][1]);
    const callback = await startLogin(methods[1]);
    await expectRecent(methods[0][1]);
    await page.route("**/auth/v1/token**", route => route.fulfill({ status: 400, json: { message: "failed" } }));
    await page.goto(callback + (reason === "cancel" ? "&error=access_denied" : "&code=fixture"));
    await page.getByText(reason === "cancel" ? /중간에 끊겼어요/ : /소셜 로그인을 마치지 못했어요/).waitFor();
    expect(await page.evaluate(() => Object.entries(localStorage))).toEqual([[key, "kakao"]]);
    await page.goto(origin + "/login");
    await expectRecent(methods[0][1]);
  });

  it.each(["send", "verify", "change"] as const)("이메일 로그인 중단(%s) 시 최근 사용을 기록하지 않는다", async reason => {
    if (reason === "send") {
      await page.route("**/auth/v1/otp**", route => route.fulfill({ status: 400, json: { message: "failed" } }));
      await page.getByLabel("이메일", { exact: true }).fill(email);
      await page.getByRole("button", { name: "인증번호 받기" }).click();
      await page.getByText(/보내지 못했어요/).waitFor();
    } else {
      await startLogin(methods[2]);
      if (reason === "verify") {
        await page.route("**/auth/v1/verify**", route => route.fulfill({ status: 400, json: { message: "failed" } }));
        await submitCode();
        await page.getByText(/인증번호가 맞지 않거나/).waitFor();
      } else {
        await page.getByRole("button", { name: "이메일 바꾸기" }).click();
      }
    }
    expect(await page.evaluate(name => localStorage.getItem(name), key)).toBeNull();
    await page.reload();
    await page.getByRole("heading", { name: "SafeClaw 시작하기" }).waitFor();
    expect(await page.getByText("최근 사용").count()).toBe(0);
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

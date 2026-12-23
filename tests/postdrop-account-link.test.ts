import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canUnlinkProvider, linkFailureMessage } from "@/components/AccountPanel";
import { consumeAuthTransaction, linkErrorPath, transactionKey } from "@/lib/auth-callback";

// 261223 드랍 뒤 — 내 계정에서 다른 로그인 방법을 직접 연결·해제한다.
// 스위치는 globalThis 값으로 바꿔 끼워 한 번 만든 묶음으로 켠 때·끈 때를 모두 본다.
const origin = "http://127.0.0.1";
const sessionKey = "sb-127-auth-token";
const support = "jaehong@safeclaw.kr";

type Identity = { identity_id: string; id: string; user_id: string; provider: string; identity_data: Record<string, never>; last_sign_in_at: string; updated_at: string };
const identity = (provider: string): Identity => ({
  identity_id: "identity-" + provider, id: provider, user_id: "member", provider, identity_data: {},
  last_sign_in_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z",
});
const member = (providers: string[]) => ({
  id: "member", aud: "authenticated", email: "member@example.test", user_metadata: {},
  app_metadata: { provider: providers[0] }, identities: providers.map(identity),
});
const jwt = "e30." + Buffer.from(JSON.stringify({ exp: 4102444800, sub: "member" })).toString("base64url") + ".Zml4dHVyZQ";

describe("연결·해제 판단", () => {
  const on = { naver: true, claude: true };
  const off = { naver: false, claude: false };
  const ids = (...providers: string[]) => providers.map(provider => ({ provider }));

  it("끊고 나서도 로그인 화면에서 고를 수 있는 방법이 남을 때만 끊을 수 있다", () => {
    expect(canUnlinkProvider(ids("kakao"), "kakao", off)).toBe(false);
    expect(canUnlinkProvider(ids("kakao", "google"), "kakao", off)).toBe(true);
    expect(canUnlinkProvider(ids("kakao", "email"), "kakao", off)).toBe(true);
    // 네이버 버튼이 꺼져 있으면 네이버만 남겨서는 다시 들어올 수 없다
    expect(canUnlinkProvider(ids("kakao", "custom:naver"), "kakao", off)).toBe(false);
    expect(canUnlinkProvider(ids("kakao", "custom:naver"), "kakao", on)).toBe(true);
    expect(canUnlinkProvider(ids("kakao", "custom:naver"), "custom:naver", off)).toBe(true);
    expect(canUnlinkProvider(ids("google", "custom:claude"), "google", off)).toBe(false);
    expect(canUnlinkProvider(ids("google", "custom:claude"), "google", on)).toBe(true);
  });

  it("실패 이유를 쉬운 말로 알린다", () => {
    expect(linkFailureMessage("identity_already_exists", "네이버")).toBe(
      `이 네이버 계정은 이미 다른 SafeClaw 계정에서 쓰고 있어요. 두 계정을 하나로 합치려면 ${support} 로 알려 주세요.`);
    expect(linkFailureMessage("manual_linking_disabled", "카카오")).toContain("지금은 로그인 방법을 연결할 수 없어요.");
    expect(linkFailureMessage("single_identity_not_deletable", "카카오")).toBe("하나뿐인 로그인 방법이라 끊을 수 없어요.");
    expect(linkFailureMessage("email_conflict_identity_not_deletable", "구글")).toContain("이메일이 다른 계정과 겹쳐서");
    expect(linkFailureMessage(null, "구글")).toBe("구글 연결을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    for (const code of ["identity_already_exists", "manual_linking_disabled", "single_identity_not_deletable", "x"]) {
      expect(linkFailureMessage(code, "카카오")).not.toMatch(/identity|linking|422|오류 코드/i);
    }
  });

  it("연결하려던 것인지 기억했다가 실패하면 내 계정으로 돌려보낼 주소를 만든다", () => {
    const store = new Map([[transactionKey("S"), JSON.stringify({ state: "S", createdAt: 1000, method: "naver", link: true })]]);
    const storage = { getItem: (key: string) => store.get(key) ?? null, removeItem: (key: string) => { store.delete(key); } };
    expect(consumeAuthTransaction(storage, "S", 2000)).toEqual({ state: "S", createdAt: 1000, method: "naver", link: true });

    expect(linkErrorPath("naver", "?error=server_error&error_code=identity_already_exists&error_description=x", ""))
      .toBe("/account?link=naver&link_error=identity_already_exists");
    // 오류 코드 없이 숫자와 설명만 주는 서버도 있다
    expect(linkErrorPath("kakao", "?error=server_error&error_code=422&error_description=Identity+is+already+linked+to+another+user", ""))
      .toBe("/account?link=kakao&link_error=identity_already_exists");
    expect(linkErrorPath("google", "", "#error=access_denied&error_description=user+denied"))
      .toBe("/account?link=google&link_error=failed");
    // 주소에 실린 값을 그대로 넘기지 않는다
    expect(linkErrorPath(undefined, "?error_code=%3Cscript%3E", "")).toBe("/account?link_error=failed");
  });
});

describe("내 계정 — 다른 로그인 방법 연결", { timeout: 60_000 }, () => {
  let browser: Browser;
  let page: Page;
  let script: string;
  let styles: string;
  let errors: string[];
  let state: {
    session: string[];
    server: string[];
    authorize: { status: number; json: unknown };
    requests: { method: string; path: string; search: URLSearchParams; auth: string | undefined }[];
    dialogs: string[];
  };

  beforeAll(async () => {
    const result = await build({
      envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } },
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
        "process.env.NEXT_PUBLIC_NAVER_LOGIN_ENABLED": "globalThis.__NAVER_LOGIN",
        "process.env.NEXT_PUBLIC_CLAUDE_LOGIN_ENABLED": "globalThis.__CLAUDE_LOGIN",
      },
      build: { write: false, lib: { entry: resolve("tests/helpers/account-link-page.ts"), name: "AccountLink", formats: ["iife"] } },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Missing account bundle");
    const js = bundle.output.find(item => item.type === "chunk");
    const css = bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!js || css?.type !== "asset") throw new Error("Missing account assets");
    script = js.code;
    styles = String(css.source);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 120_000);
  afterEach(async () => {
    await page?.close();
    expect(errors).toEqual([]);
  }, 30_000);

  beforeEach(async () => {
    state = { session: ["kakao"], server: ["kakao"], authorize: { status: 200, json: { url: origin + "/provider" } }, requests: [], dialogs: [] };
    errors = [];
    page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
    page.setDefaultTimeout(10_000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("dialog", dialog => { state.dialogs.push(dialog.message()); void dialog.accept(); });
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const html = (body: string) => route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' + body + "</html>" });
      switch (url.pathname) {
        case "/account":
        case "/auth/callback": return html("<style>" + styles + '</style><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>');
        case "/app.js": return route.fulfill({ contentType: "application/javascript", body: script });
        case "/provider": return html("<title>provider</title>");
        case "/brand/Wordmark.svg": return route.fulfill({ path: resolve("public/brand/Wordmark.svg") });
        case "/api/operator-session": return route.fulfill({ status: 204 });
        case "/api/risk-v0/ledger/context": return route.fulfill({ json: { organizations: [{ id: "org", name: "합성 조직", sites: [{ id: "site", name: "합성 현장" }] }] } });
      }
      if (!url.pathname.startsWith("/auth/v1/")) return route.abort();
      state.requests.push({ method: request.method(), path: url.pathname.slice("/auth/v1".length), search: url.searchParams, auth: request.headers().authorization });
      if (url.pathname === "/auth/v1/user") return route.fulfill({ json: member(state.server) });
      if (url.pathname === "/auth/v1/user/identities/authorize") return route.fulfill(state.authorize);
      if (url.pathname.startsWith("/auth/v1/user/identities/") && request.method() === "DELETE") {
        state.server = state.server.filter(provider => "identity-" + provider !== url.pathname.split("/").at(-1));
        return route.fulfill({ json: {} });
      }
      if (url.pathname === "/auth/v1/token") return route.fulfill({ json: { access_token: jwt, refresh_token: "next", expires_in: 3600, token_type: "bearer", user: member(state.server) } });
      return route.abort();
    });
  }, 30_000);

  async function open(path = "/account", { naver = false, claude = false } = {}) {
    await page.addInitScript(({ key, session, naver, claude }) => {
      if (!sessionStorage.getItem("seeded")) localStorage.setItem(key, JSON.stringify(session));
      sessionStorage.setItem("seeded", "1");
      Object.assign(globalThis, { __NAVER_LOGIN: naver ? "true" : undefined, __CLAUDE_LOGIN: claude ? "true" : undefined });
    }, { key: sessionKey, session: { access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800, token_type: "bearer", user: member(state.session) }, naver, claude });
    await page.goto(origin + path);
    await page.getByRole("heading", { name: "다른 로그인 방법 연결", exact: true }).waitFor();
  }
  const section = () => page.getByRole("region", { name: "다른 로그인 방법 연결" });
  const rows = () => section().getByRole("listitem").evaluateAll(items => items.map(item => (item as HTMLElement).innerText.replace(/\s+/g, " ").trim()));
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const sent = (method: string, path: RegExp) => state.requests.filter(item => item.method === method && path.test(item.path));

  it("하나뿐인 방법은 끊을 수 없다고 알리고, 스위치가 꺼진 방법은 보이지 않는다", async () => {
    await open();
    expect(await rows()).toEqual([
      "카카오 연결됨 하나뿐인 로그인 방법이라 끊을 수 없어요",
      "구글 연결하기",
    ]);
    expect(await section().getByRole("button").count()).toBe(1);
    expect(await fits()).toBe(true);
    // 화면을 열 때 지금 서버 목록을 한 번 받아 온다
    expect(state.requests.map(item => item.method + " " + item.path)).toEqual(["GET /user"]);
  });

  it("스위치를 켜면 로그인 화면과 같은 순서로 네 가지가 보이고, 연결은 수파베이스 계정 연결로 시작한다", async () => {
    await open("/account", { naver: true, claude: true });
    expect((await rows()).map(row => row.split(" ")[0])).toEqual(["카카오", "네이버", "구글", "Claude"]);
    expect(await fits()).toBe(true);

    await section().getByRole("button", { name: "네이버 연결하기", exact: true }).click();
    await page.waitForURL(origin + "/provider");
    const [authorize] = sent("GET", /^\/user\/identities\/authorize$/);
    expect(authorize.auth).toBe("Bearer synthetic-token");
    expect(authorize.search.get("provider")).toBe("custom:naver");
    const back = new URL(authorize.search.get("redirect_to")!);
    expect(back.origin + back.pathname).toBe(origin + "/auth/callback");
    expect(back.searchParams.get("next")).toBe("/account?linked=naver");
    const pending = await page.evaluate(key => localStorage.getItem(key), transactionKey(back.searchParams.get("auth_tx")!));
    expect(JSON.parse(pending!)).toMatchObject({ method: "naver", link: true });
    // 로그인이 아니라 연결이다 — 새 로그인은 시작하지 않는다
    expect(sent("GET", /^\/authorize$/)).toEqual([]);
  });

  it("수동 연결 설정이 꺼져 있으면 화면을 떠나지 않고 알린다", async () => {
    state.authorize = { status: 404, json: { code: 404, error_code: "manual_linking_disabled", msg: "Manual linking is disabled" } };
    await open();
    const google = section().getByRole("button", { name: "구글 연결하기", exact: true });
    await google.click();
    const alert = section().getByRole("alert");
    await alert.waitFor();
    expect(await alert.innerText()).toBe(`지금은 로그인 방법을 연결할 수 없어요. ${support} 로 알려 주시면 확인할게요.`);
    expect(page.url()).toBe(origin + "/account");
    expect(await google.isEnabled()).toBe(true);
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("safeclaw.auth.callback.transaction")))).toEqual([]);
    expect(await fits()).toBe(true);
  });

  it("둘 이상 연결돼 있으면 물어본 뒤 끊고, 남은 하나는 끊을 수 없게 된다", async () => {
    state.session = state.server = ["kakao", "google"];
    await open();
    expect(await rows()).toEqual(["카카오 연결됨 연결 끊기", "구글 연결됨 연결 끊기"]);
    await section().getByRole("button", { name: "구글 연결 끊기", exact: true }).click();
    const status = section().getByRole("status");
    await status.waitFor();
    expect(await status.innerText()).toBe("구글 연결을 끊었어요.");
    expect(state.dialogs).toEqual(["구글 연결을 끊을까요?\n끊으면 구글로는 이 계정에 들어올 수 없어요."]);
    expect(sent("DELETE", /./).map(item => item.path)).toEqual(["/user/identities/identity-google"]);
    expect(await rows()).toEqual([
      "카카오 연결됨 하나뿐인 로그인 방법이라 끊을 수 없어요",
      "구글 연결하기",
    ]);
  });

  it("해제가 거절되면 로그인 방법을 끊지 못했다고 알리고 연결을 유지한다", async () => {
    state.session = state.server = ["kakao", "google"];
    await page.route("**/auth/v1/user/identities/identity-google", route => route.fulfill({
      status: 404, json: { code: 404, error_code: "manual_linking_disabled", msg: "Manual linking is disabled" },
    }));
    await open();
    const unlink = section().getByRole("button", { name: "구글 연결 끊기" });
    await unlink.click();
    expect(await section().getByRole("alert").innerText()).toContain("로그인 방법을 끊지 못했어요.");
    expect(await unlink.isEnabled()).toBe(true);
    expect(await rows()).toContain("구글 연결됨 연결 끊기");
  });

  it("해제 직전 재조회 중에는 같은 순간에 누른 다른 해제와 연결도 막는다", async () => {
    state.server = ["kakao", "google", "custom:naver"];
    await open("/account", { claude: true });
    await expect.poll(rows).toContain("구글 연결됨 연결 끊기");
    state.server = ["kakao", "custom:naver"];
    const gate = Promise.withResolvers<void>();
    await page.route("**/auth/v1/user", async route => {
      await gate.promise;
      await route.fallback();
    });
    const check = page.waitForRequest("**/auth/v1/user");
    try {
      await section().getByRole("button").evaluateAll(buttons => {
        for (const button of buttons) (button as HTMLButtonElement).click();
      });
      await check;
      expect(state.dialogs).toHaveLength(1);
      expect(await section().locator("button:disabled").count()).toBe(4);
    } finally {
      gate.resolve();
    }
    expect(await section().getByRole("alert").innerText()).toContain("네이버 로그인은 지금 쓸 수 없어서");
    expect(sent("GET", /^\/user$/)).toHaveLength(2);
    expect(sent("DELETE", /./)).toEqual([]);
    expect(sent("GET", /authorize/)).toEqual([]);
    expect(await section().getByRole("button", { name: "구글 연결하기" }).isEnabled()).toBe(true);
  });

  it("서버에서 해제하는 동안 모든 연결과 해제 버튼을 비활성화한다", async () => {
    state.server = ["kakao", "google"];
    await open("/account", { naver: true });
    await expect.poll(rows).toContain("구글 연결됨 연결 끊기");
    const gate = Promise.withResolvers<void>();
    await page.route("**/auth/v1/user/identities/identity-google", async route => {
      await gate.promise;
      await route.fallback();
    });
    const deleting = page.waitForRequest("**/auth/v1/user/identities/identity-google");
    try {
      await section().getByRole("button", { name: "구글 연결 끊기" }).click();
      await deleting;
      expect(await section().locator("button:disabled").count()).toBe(3);
    } finally {
      gate.resolve();
    }
    expect(await section().getByRole("status").innerText()).toBe("구글 연결을 끊었어요.");
    expect(await section().locator("button:disabled").count()).toBe(0);
    expect(sent("DELETE", /./)).toHaveLength(1);
  });

  it("화면에 남아 있던 옛 목록이 아니라 지금 서버 목록으로 판단한다", async () => {
    state.session = state.server = ["kakao", "google"];
    await open();
    await expect.poll(() => state.requests.length).toBe(1);
    // 그 사이 다른 기기에서 카카오를 끊었다
    state.server = ["google"];
    await section().getByRole("button", { name: "구글 연결 끊기", exact: true }).click();
    const alert = section().getByRole("alert");
    await alert.waitFor();
    expect(await alert.innerText()).toBe("하나뿐인 로그인 방법이라 끊을 수 없어요.");
    expect(sent("DELETE", /./)).toEqual([]);
    expect(await rows()).toEqual([
      "카카오 연결하기",
      "구글 연결됨 하나뿐인 로그인 방법이라 끊을 수 없어요",
    ]);
  });

  it("같은 회원의 인증이 갱신되면 로그인 방법과 연결 목록이 함께 바뀐다", async () => {
    state.server = ["kakao", "google"];
    await open();
    await expect.poll(rows).toContain("구글 연결됨 연결 끊기");
    const method = page.locator('dt:text-is("로그인 방법") + dd');
    expect(await method.innerText()).toBe("카카오");

    state.server = ["google"];
    await page.evaluate(({ key, user }) => {
      const channel = new BroadcastChannel(key);
      const session = JSON.parse(localStorage.getItem(key)!);
      channel.postMessage({ event: "SIGNED_IN", session: { ...session, user } });
      channel.close();
    }, { key: sessionKey, user: member(state.server) });
    await expect.poll(() => method.innerText()).toBe("구글");
    expect(await rows()).toEqual(["카카오 연결하기", "구글 연결됨 하나뿐인 로그인 방법이라 끊을 수 없어요"]);
  });

  it("브라우저에 남은 옛 계정 정보보다 서버 목록을 따른다", async () => {
    state.session = ["kakao"];
    state.server = ["kakao", "google"];
    await open();
    await expect.poll(rows).toEqual(["카카오 연결됨 연결 끊기", "구글 연결됨 연결 끊기"]);
  });

  it("버튼이 꺼진 네이버만 남기는 해제는 막고, 이미 연결된 네이버는 보여 준다", async () => {
    state.session = state.server = ["kakao", "custom:naver"];
    await open();
    expect(await rows()).toEqual([
      "카카오 연결됨 네이버 로그인은 지금 쓸 수 없어서 이 연결은 끊을 수 없어요",
      "네이버 연결됨 연결 끊기",
      "구글 연결하기",
    ]);
    expect(await fits()).toBe(true);
  });

  it("이미 다른 계정에서 쓰는 수단이면 돌아온 화면에서 쉬운 말로 알린다", async () => {
    await open("/account?link=naver&link_error=identity_already_exists");
    const alert = section().getByRole("alert");
    await alert.waitFor();
    expect(await alert.innerText()).toBe(`이 네이버 계정은 이미 다른 SafeClaw 계정에서 쓰고 있어요. 두 계정을 하나로 합치려면 ${support} 로 알려 주세요.`);
    expect(page.url()).toBe(origin + "/account");
    expect(await fits()).toBe(true);
  });

  it.each(["서버 오류", "예외"])("서버 조회가 %s로 실패하면 캐시에 있어도 성공을 알리지 않는다", async failure => {
    state.session = ["kakao", "google"];
    const logs: string[] = [];
    page.on("console", message => {
      if (message.type() === "error") logs.push(message.text());
    });
    if (failure === "서버 오류") {
      await page.route("**/auth/v1/user", route => route.fulfill({
        status: 503, json: { msg: "member@example.test synthetic-token" },
      }));
    } else {
      await page.addInitScript(() => Object.assign(globalThis, { __THROW_IDENTITY_LOOKUP: true }));
    }
    await open("/account?linked=google");
    await expect.poll(() => section().getByRole("alert").allTextContents()).toEqual([
      "연결 결과를 확인하지 못했어요. 새로고침해 주세요.",
    ]);
    expect(await section().getByRole("status").count()).toBe(0);
    expect(logs).toContain("Could not refresh linked sign-in methods");
    expect(logs.join(" ")).not.toMatch(/member@example\.test|synthetic-token/);
  });

  it("서버 목록에 연결한 방법이 없으면 조회를 마친 뒤에도 성공을 알리지 않는다", async () => {
    state.session = ["kakao", "google"];
    await open("/account?linked=google");
    await expect.poll(rows).toContain("구글 연결하기");
    expect(await section().getByRole("alert").innerText()).toContain("연결 결과를 확인하지 못했어요");
    expect(await section().getByRole("status").count()).toBe(0);
    expect(page.url()).toBe(origin + "/account");
  });

  describe("콜백", () => {
    async function pend(link: boolean) {
      await page.addInitScript(({ key, value }) => {
        if (!sessionStorage.getItem("pended")) localStorage.setItem(key, value);
        sessionStorage.setItem("pended", "1");
      }, { key: transactionKey("S"), value: JSON.stringify({ state: "S", createdAt: Date.now(), method: "kakao", ...(link ? { link: true } : {}) }) });
    }
    const callback = "/auth/callback?next=" + encodeURIComponent("/account?linked=kakao") + "&auth_tx=S";

    it("연결이 끝나면 내 계정으로 돌아와 연결됐다고 알리고, 최근 로그인 방법은 바꾸지 않는다", async () => {
      state.server = ["google", "kakao"];
      await pend(true);
      await page.goto(origin + callback + "#access_token=" + jwt + "&refresh_token=fixture&token_type=bearer&expires_in=3600");
      await page.waitForURL(origin + "/account");
      const status = section().getByRole("status");
      await status.waitFor();
      expect(await status.innerText()).toBe("카카오 로그인을 연결했어요. 이제 카카오로 들어와도 같은 계정이에요.");
      expect(await rows()).toEqual(["카카오 연결됨 연결 끊기", "구글 연결됨 연결 끊기"]);
      expect(await page.evaluate(() => localStorage.getItem("safeclaw:last-login-method"))).toBeNull();
    });

    it("이미 다른 계정에서 쓰는 수단이라 실패하면 로그인 오류 화면이 아니라 내 계정에서 알린다", async () => {
      await pend(true);
      await page.addInitScript(({ key, session }) => { localStorage.setItem(key, JSON.stringify(session)); },
        { key: sessionKey, session: { access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800, token_type: "bearer", user: member(["google"]) } });
      await page.goto(origin + callback + "&error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked+to+another+user");
      await page.waitForURL(origin + "/account");
      const alert = section().getByRole("alert");
      await alert.waitFor();
      expect(await alert.innerText()).toContain("이 카카오 계정은 이미 다른 SafeClaw 계정에서 쓰고 있어요.");
    });

    it.each(["코드 교환 실패", "세션 저장 실패", "세션 정보 누락"])("연결 중 %s도 내 계정에서 알린다", async failure => {
      state.server = ["google"];
      await pend(true);
      const logs: string[] = [];
      page.on("console", message => {
        if (message.type() === "error") logs.push(message.text());
      });
      const error = { status: 400, json: { msg: "member@example.test synthetic-token" } };
      let suffix = "";
      if (failure === "코드 교환 실패") {
        await page.route("**/auth/v1/token*", route => route.fulfill(error));
        suffix = "&code=fixture";
      } else if (failure === "세션 저장 실패") {
        await page.route("**/auth/v1/user", route => route.fulfill(error), { times: 1 });
        suffix = "#access_token=" + jwt + "&refresh_token=fixture&token_type=bearer&expires_in=3600";
      }
      state.session = ["google"];
      await open(callback + suffix);
      expect(page.url()).toBe(origin + "/account");
      expect(await section().getByRole("alert").innerText()).toContain("카카오 연결을 마치지 못했어요");
      expect(await section().getByRole("status").count()).toBe(0);
      expect(logs.join(" ")).not.toMatch(/member@example\.test|synthetic-token/);
      expect(await page.evaluate(() => localStorage.getItem("safeclaw:last-login-method"))).toBeNull();
    });

    it("일반 로그인에서 세션 정보가 없으면 로그인 확인 화면을 유지한다", async () => {
      await pend(false);
      await page.goto(origin + callback);
      await page.getByText(/로그인 링크가 만료되었거나 세션 정보가 없습니다/).waitFor();
      expect(new URL(page.url()).pathname).toBe("/auth/callback");
    });

    it("로그인하다 난 오류는 지금처럼 로그인 확인 화면에서 알린다", async () => {
      await pend(false);
      await page.goto(origin + callback + "&error=server_error&error_code=bad_oauth_state");
      await page.getByText("로그인 시간이 지났거나 중간에 끊겼어요. 다시 로그인해 주세요.").waitFor();
      expect(new URL(page.url()).pathname).toBe("/auth/callback");
    });
  });
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  AUTH_TRANSACTION_STORAGE_KEY,
  buildAuthCallbackUrl,
  consumeAuthTransaction,
  createAuthTransaction,
  parseAuthHashSession,
  resolveSafeNextPath
} from "@/lib/auth-callback";

function collectTypeScriptFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry): string[] => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectTypeScriptFiles(entryPath);
    return /\.tsx?$/u.test(entry.name) ? [entryPath] : [];
  });
}

describe("parseAuthHashSession", () => {
  it("extracts access and refresh tokens from a Supabase magic-link hash", () => {
    expect(parseAuthHashSession("#access_token=access-demo&refresh_token=refresh-demo&token_type=bearer")).toEqual({
      accessToken: "access-demo",
      refreshToken: "refresh-demo"
    });
  });

  it("accepts hashes without the leading #", () => {
    expect(parseAuthHashSession("access_token=access-demo&refresh_token=refresh-demo")).toEqual({
      accessToken: "access-demo",
      refreshToken: "refresh-demo"
    });
  });

  it("ignores incomplete callback hashes", () => {
    expect(parseAuthHashSession("#access_token=access-demo")).toBeNull();
    expect(parseAuthHashSession("#refresh_token=refresh-demo")).toBeNull();
    expect(parseAuthHashSession("")).toBeNull();
  });

  it("rejects non-bearer token types", () => {
    expect(parseAuthHashSession("#access_token=access-demo&refresh_token=refresh-demo&token_type=mac")).toBeNull();
  });
});

describe("resolveSafeNextPath", () => {
  it("allows relative app paths", () => {
    expect(resolveSafeNextPath("/settings/ai-connect")).toBe("/settings/ai-connect");
    expect(resolveSafeNextPath("/workspace?scenario=ansan")).toBe("/workspace?scenario=ansan");
  });

  it("rejects external or malformed next values", () => {
    // 261201 — 기본 이동 = 런칭 첫 화면(위험성평가표)
    expect(resolveSafeNextPath("https://evil.example")).toBe("/tools/risk-ledger");
    expect(resolveSafeNextPath("//evil.example")).toBe("/tools/risk-ledger");
    expect(resolveSafeNextPath("/workspace\r\nSet-Cookie: bad")).toBe("/tools/risk-ledger");
    expect(resolveSafeNextPath(undefined)).toBe("/tools/risk-ledger");
  });
});

describe("buildAuthCallbackUrl", () => {
  it("builds the shared callback URL for email and OAuth login", () => {
    expect(buildAuthCallbackUrl("https://www.safeclaw.kr", "/settings/ai-connect")).toBe(
      "https://www.safeclaw.kr/auth/callback?next=%2Fsettings%2Fai-connect"
    );
  });

  it("binds the callback URL to the locally initiated auth transaction", () => {
    expect(buildAuthCallbackUrl("https://www.safeclaw.kr", "/workspace", "tx-demo")).toBe(
      "https://www.safeclaw.kr/auth/callback?next=%2Fworkspace&auth_tx=tx-demo"
    );
  });

  it("falls back to the launch home for unsafe next values", () => {
    expect(buildAuthCallbackUrl("https://www.safeclaw.kr", "https://evil.example")).toBe(
      "https://www.safeclaw.kr/auth/callback?next=%2Ftools%2Frisk-ledger"
    );
  });
});

describe("auth callback transaction", () => {
  it("accepts a matching fresh transaction exactly once", () => {
    const transaction = createAuthTransaction(1_000, "tx-demo");
    const values = new Map([[AUTH_TRANSACTION_STORAGE_KEY, JSON.stringify(transaction)]]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => { values.delete(key); }
    };

    expect(consumeAuthTransaction(storage, "tx-demo", 2_000)).toStrictEqual(transaction);
    expect(consumeAuthTransaction(storage, "tx-demo", 2_000)).toBeNull();
  });

  it("rejects missing, mismatched, malformed, or expired transactions", () => {
    const check = (stored: string | null, received: string | null, now: number) => {
      const values = new Map<string, string>();
      if (stored !== null) values.set(AUTH_TRANSACTION_STORAGE_KEY, stored);
      return consumeAuthTransaction({
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => { values.delete(key); }
      }, received, now);
    };

    const transaction = createAuthTransaction(1_000, "tx-demo");
    expect(check(null, "tx-demo", 2_000)).toBeNull();
    expect(check(JSON.stringify(transaction), "other", 2_000)).toBeNull();
    expect(check("not-json", "tx-demo", 2_000)).toBeNull();
    expect(check(JSON.stringify(transaction), "tx-demo", 1_000 + 15 * 60_000 + 1)).toBeNull();
    expect(check(JSON.stringify({ ...transaction, method: "unknown" }), "tx-demo", 2_000)).toStrictEqual(transaction);
  });

  it("wires transaction validation before callback tokens and disables automatic URL session detection", () => {
    const root = process.cwd();
    const callbackSource = fs.readFileSync(path.join(root, "components", "AuthCallbackClient.tsx"), "utf8");
    const loginSource = fs.readFileSync(path.join(root, "components", "AdminLoginPanel.tsx"), "utf8");
    const browserClientSource = fs.readFileSync(path.join(root, "lib", "supabase-browser-client.ts"), "utf8");

    expect(browserClientSource).toContain("detectSessionInUrl: false");
    expect(callbackSource).toContain("consumeAuthTransaction(");
    expect(callbackSource.indexOf("consumeAuthTransaction(")).toBeLessThan(
      callbackSource.indexOf("parseAuthHashSession(window.location.hash)")
    );
    expect(loginSource.match(/createAuthTransaction\(\)/gu)).toHaveLength(2);
    expect(loginSource.match(/buildAuthCallbackUrl\(window\.location\.origin, nextPath, transaction\.state\)/gu)).toHaveLength(2);
  });

  it("routes every browser Supabase client through the URL-session-safe factory", () => {
    const root = process.cwd();
    const browserFiles = [
      ...collectTypeScriptFiles(path.join(root, "app")),
      ...collectTypeScriptFiles(path.join(root, "components"))
    ];
    const clientSurfaces = browserFiles.filter((filePath) => (
      /createSafeClawBrowserSupabaseClient|getBrowserSupabaseClient.*public-home-account/.test(fs.readFileSync(filePath, "utf8"))
    ));

    // 12번째: components/VideoHazardCheck.tsx (동영상 위험 점검 v0, 2026-10-25)
    // 13번째: components/RiskLedgerWorkspace.tsx (위험성평가 원장, 2026-11-23)
    // 14번째: components/DailyTbmWorkspace.tsx (오늘 작업 전 점검 TBM, 2026-12-06)
    // 261214 PR-A: shared launch client now lives in lib.
    // 261223: components/AccountPanel.tsx (내 계정 — 다른 로그인 방법 연결)
    expect(clientSurfaces).toHaveLength(14);
    expect(fs.readFileSync(path.join(root, "lib/public-home-account.ts"), "utf8")).toContain("createSafeClawBrowserSupabaseClient(url, key)");
    expect(fs.readFileSync(path.join(root, "lib/risk-v0/ledger-client.ts"), "utf8")).toContain("getBrowserSupabaseClient()");
    for (const filePath of browserFiles) {
      const relativePath = path.relative(root, filePath);
      const source = fs.readFileSync(filePath, "utf8");
      expect(source, relativePath).not.toMatch(/\bcreateClient\s*\(/u);
    }
  });

  it("clears persisted user content on explicit and auth-event logout paths", () => {
    const root = process.cwd();
    const loginSource = fs.readFileSync(path.join(root, "components", "AdminLoginPanel.tsx"), "utf8");
    const workspaceSource = fs.readFileSync(path.join(root, "components", "FieldOperationsWorkspace.tsx"), "utf8");

    const account = fs.readFileSync(path.join(root, "lib/public-home-account.ts"), "utf8");
    expect(loginSource).toContain("<SignOutButton />");
    expect(fs.readFileSync(path.join(root, "components", "PublicHomeAccountLink.tsx"), "utf8")).toContain("await signOutAccount()");
    expect(account).toContain('event === "SIGNED_OUT"');
    expect(account.match(/clearAccountData\(\);/gu)?.length).toBeGreaterThanOrEqual(3);
    for (const source of [workspaceSource]) {
      expect(source).toContain('event === "SIGNED_OUT"');
      expect(source.match(/clearStoredSafeClawUserContent\(window\.localStorage\)/gu)?.length).toBeGreaterThanOrEqual(2);
    }
    expect(workspaceSource.match(/window\.location\.assign\("\/login"\)/gu)).toHaveLength(2);
  });
});

it.each(["/%09/example.invalid", "/%00a", "/%1Fa", "/%7Fa", "/%5Cexample.invalid"])("rejects control characters and backslashes in next %s", encoded => {
  expect(resolveSafeNextPath(new URLSearchParams("next=" + encoded).get("next"), "/")).toBe("/");
});

it("consumes concurrent login states independently, once, in either order", () => {
  for (const order of [["a", "b"], ["b", "a"]]) {
    const pending = (state: string) => ({ ...createAuthTransaction(100, state), method: state === "a" ? "google" : "kakao" });
    const values = new Map(order.map(state => [AUTH_TRANSACTION_STORAGE_KEY + ":" + state, JSON.stringify(pending(state))]));
    const storage = { getItem: (key: string) => values.get(key) ?? null, removeItem: (key: string) => { values.delete(key); } };
    expect(consumeAuthTransaction(storage, "unknown", 200)).toBeNull();
    for (const state of order) {
      expect(consumeAuthTransaction(storage, state, 200)).toStrictEqual(pending(state));
      expect(consumeAuthTransaction(storage, state, 200)).toBeNull();
    }
    expect(values.size).toBe(0);
  }
});

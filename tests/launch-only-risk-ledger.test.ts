import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import HomePage, { generateMetadata } from "@/app/page";
import sitemap from "@/app/sitemap";
import { RiskLedgerGuide } from "@/components/RiskLedgerGuide";
import { RISK_LEDGER_FAQ } from "@/lib/risk-ledger-faq";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { resolveSafeNextPath } from "@/lib/auth-callback";
import { getModuleNavModel } from "@/lib/module-navigation";
import { subscribeToPublicHomeAccount } from "@/lib/public-home-account";

const auth = vi.hoisted(() => {
  type Listener = (event: string, session: { user: { is_anonymous: boolean } } | null) => void;
  const onAuthStateChange = vi.fn((_listener: Listener) => ({
    data: { subscription: { unsubscribe: vi.fn() } }
  }));
  return { onAuthStateChange, create: vi.fn(() => ({ auth: { onAuthStateChange } })) };
});
vi.mock("@/lib/supabase-browser-client", () => ({ createSafeClawBrowserSupabaseClient: auth.create }));

// 261201 재홍님 결정 — 런칭 화면(위험성평가표)만 남긴다. 예전 화면은 메뉴에서만 숨기고 주소는 살려 둔다.
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

describe("런칭 화면만 남기기", () => {
  it("런칭 첫 화면은 위험성평가표다", () => {
    expect(LAUNCH_HOME).toBe("/tools/risk-ledger");
  });

  it("왼쪽 메뉴에는 위험성평가 하나만 보인다 — 예전 화면에서 열어도 같다", () => {
    for (const href of ["/tools/risk-ledger", "/workspace", "/settings/ai-connect", "/ontology"]) {
      const model = getModuleNavModel(href);
      expect(model.primaryItems.map((item) => item.href)).toEqual([LAUNCH_HOME]);
    }
    expect(getModuleNavModel("/tools/risk-ledger").primaryItems[0].isActive).toBe(true);
    expect(getModuleNavModel("/tools/risk-ledger").secondaryItems).toEqual([]);
  });

  it("로그인 뒤 기본 이동은 위험성평가표다(다른 화면에서 온 경우는 그 화면으로)", () => {
    expect(resolveSafeNextPath(undefined)).toBe(LAUNCH_HOME);
    expect(resolveSafeNextPath("https://evil.example")).toBe(LAUNCH_HOME);
    expect(resolveSafeNextPath("/archive")).toBe("/archive");
    expect(read("components/AdminLoginPanel.tsx")).not.toMatch(/useState\("\/workspace"\)/u);
  });

  // 261213 PR #200: 루트 = 공개 랜딩
  describe("공개 랜딩", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("회원·익명·로그아웃을 구분하고 다시 구독할 때 클라이언트만 재사용한다", () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test");
      const changed = vi.fn();
      const unmount = subscribeToPublicHomeAccount(changed);
      const [notify] = auth.onAuthStateChange.mock.calls[0];
      const member = { user: { is_anonymous: false } };
      notify("INITIAL_SESSION", member);
      notify("SIGNED_IN", { user: { is_anonymous: true } });
      notify("SIGNED_IN", member);
      notify("SIGNED_OUT", null);
      expect(changed.mock.calls).toEqual([[member.user], [null], [member.user], [null]]);
      unmount?.();
      const remountCleanup = subscribeToPublicHomeAccount(changed);
      expect(auth.create).toHaveBeenCalledTimes(1);
      expect(auth.onAuthStateChange).toHaveBeenCalledTimes(2);
      const [first, second] = auth.onAuthStateChange.mock.results;
      expect(first.value.data.subscription.unsubscribe).toHaveBeenCalledTimes(1);
      expect(second.value.data.subscription.unsubscribe).not.toHaveBeenCalled();
      remountCleanup?.();
      expect(second.value.data.subscription.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["true", LAUNCH_HOME, "/login"],
      ["false", "/?composer=1", "/login?next=%2F%3Fcomposer%3D1"]
    ])("플래그 %s에서 상단·본문·하단 링크를 모두 연결한다", async (flag, href, login) => {
      vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", flag);
      const html = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
      expect(html).toContain('class="public-home"');
      // 제목은 줄 끝에서 낱말이 갈라지지 않게 줄바꿈 없는 공백을 섞어 쓴다. 문구만 견준다.
      expect(html.replaceAll("\u00a0", " ")).toContain(flag === "true" ? "쓰던 평가표 그대로, 확인할 칸부터 짚어 드립니다" : "작업 내용을 적고 안전 문서를 만드세요");
      expect(html).not.toMatch(/빠진|빠짐|교체 필요|내 평가표 열기/);
      expect(html).toContain(`href="${login}">로그인</a>`);
      const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>위험성평가표( 시작하기)?<\/a>/g)];
      expect(links.map(match => match[1])).toEqual(flag === "true" ? [href, href, href, href] : [href, href, href]);
      expect(links.filter(match => match[2])).toHaveLength(flag === "true" ? 2 : 1);
      const composer = { searchParams: Promise.resolve({ composer: "1" }) };
      const landing = await generateMetadata({ searchParams: Promise.resolve({}) });
      expect(landing.alternates?.canonical).toBe("/");
      expect(landing.robots).toEqual({ index: true, follow: true });
      expect(await generateMetadata(composer)).toEqual(flag === "false" ? {} : landing);
      if (flag === "false") {
        expect(html).not.toContain(LAUNCH_HOME);
        const page = await HomePage(composer);
        const fallback = renderToStaticMarkup(page);
        expect(fallback).not.toContain("application/ld+json");
        expect(fallback).toContain('class="safeclaw-landing"');
        expect(fallback).toContain('action="/workspace"');
      }
    });

    it("공통 여섯 문항을 표시하고 FAQPage는 평가표에만 둔다", async () => {
      vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
      const home = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
      const guide = renderToStaticMarkup(createElement(RiskLedgerGuide));
      expect(RISK_LEDGER_FAQ).toHaveLength(6);
      for (const html of [home, guide]) {
        const entries = [...html.matchAll(/<summary[^>]*>(.*?)<\/summary><p[^>]*>(.*?)<\/p>/g)];
        expect(entries.map(([, q, a]) => ({ q, a }))).toEqual(RISK_LEDGER_FAQ);
      }
      expect(home.match(/application\/ld\+json/g)).toHaveLength(1);
      expect(home).toContain('"@type":"WebSite"');
      expect(home).not.toMatch(/FAQPage|Organization/);
      expect(guide).toContain('"@type":"FAQPage"');
      expect(home).toContain('"url":"' + sitemap()[0].url + '"');
    });

    it.each([{ q: "작업 A&B" }, { scenario: "example" }, { q: "a", scenario: "b" }])(
      "검색어와 시나리오를 위험성평가로 전달한다 %o", async (params) => {
        vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
        const query = new URLSearchParams(Object.entries(params));
        await expect(HomePage({ searchParams: Promise.resolve(params) })).rejects.toMatchObject({
          // 261214 PR-A: 옛 화면 리다이렉트
          digest: expect.stringContaining(`;/tools/risk-ledger?${query};`)
        });
      }
    );
  });

  it("로그인·콜백 화면에 예전 화면 링크가 없다", () => {
    for (const file of ["app/login/page.tsx", "app/auth/callback/page.tsx", "components/AdminLoginPanel.tsx"]) {
      const src = read(file);
      for (const old of ["/workspace", "/archive", "/ops/api", "/settings/ai-connect"]) {
        expect(src, `${file} → ${old}`).not.toContain(`href="${old}"`);
      }
    }
  });

  it("사이트맵에는 숨긴 화면이 없다", () => {
    const sitemap = read("app/sitemap.ts");
    expect(sitemap).toContain('"/trust"');
    for (const old of ["/workspace", "/why", "/login", "/roadmap", "/ask", "/knowledge", "/tools/leave"]) {
      expect(sitemap).not.toContain(`"${old}"`);
    }
  });
});

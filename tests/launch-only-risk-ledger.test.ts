import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { LAUNCH_HOME } from "@/lib/launch-home";
import { resolveSafeNextPath } from "@/lib/auth-callback";
import { getModuleNavModel } from "@/lib/module-navigation";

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

  it("첫 화면(/)은 플래그가 켜져 있으면 위험성평가표로 보낸다", () => {
    const page = read("app/page.tsx");
    expect(page).toContain("riskLedgerEnabled(process.env)");
    expect(page).toContain("redirect(LAUNCH_HOME)");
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
    for (const old of ["/workspace", "/why", "/trust", "/roadmap", "/ask", "/knowledge", "/tools/leave"]) {
      expect(sitemap).not.toContain(`"${old}"`);
    }
  });
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 261201 재홍님 — 확정 시안(docs/risk-v0/design-decided-261201, 토스형 토큰)을 런칭 화면 전체(틀·로그인·고치기)로 넓힌다.
// 예전 화면은 주소가 살아 있으므로 예전 틀(SafeClawModuleShell)은 건드리지 않고, 런칭 화면만 새 틀(LaunchShell)을 쓴다.
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

describe("런칭 틀(LaunchShell)", () => {
  it("위험성평가표·로그인·로그인 처리 화면은 새 틀을 쓰고 예전 틀을 쓰지 않는다", () => {
    for (const file of ["app/tools/risk-ledger/page.tsx", "app/login/page.tsx", "app/auth/callback/page.tsx"]) {
      const src = read(file);
      expect(src, file).toContain("LaunchShell");
      expect(src, file).not.toContain("SafeClawModuleShell");
      expect(src, file).not.toContain("safeclaw/<em>os");
    }
  });

  it("새 틀은 확정 시안의 색을 쓰고, 낮·밤 전환과 내부 상태 표시가 없다", () => {
    const css = read("components/LaunchShell.module.css");
    const globalCss = read("app/globals.css");
    expect(globalCss).toContain("--sign-blue: #1d5aa6;");
    expect(globalCss).toContain("--desk: #eef0f2;");
    // 새 브랜드(270101)는 rebrand 를 켠 화면에서만 색을 바꾼다. 그 구역 밖의 색은 그대로여야 한다
    const brand = css.match(/^\.rebrand \{[^}]*\}/mu)?.[0] ?? "";
    expect(brand).toContain("--sign-blue: #006a8e;");
    expect(brand).toContain("--desk: #ffffff;");
    expect(css.replace(brand, "")).not.toMatch(/--(?:sign-blue|desk)\s*:/);
    for (const token of ["--sign-blue-hover: #103e80;", "--ink: #191f28;", "--sign-blue-soft: #e8f3ff;"]) {
      expect(css).toContain(token);
    }
    const tsx = read("components/LaunchShell.tsx");
    expect(tsx).not.toMatch(/Day|Night|moduleTheme|mappedTo|eyebrow/u);
    expect(tsx).toContain('href={assessmentHref}');
    expect(tsx).toContain('assessmentHref = LAUNCH_HOME');
  });

  it("로그인 화면에 「관리자」·「저장 모드」 같은 내부 말이 없고, 카카오·구글이 이메일보다 먼저 나온다", () => {
    for (const file of ["app/login/page.tsx", "components/AdminLoginPanel.tsx", "app/auth/callback/page.tsx"]) {
      expect(read(file), file).not.toMatch(/관리자|저장 모드|admin@safeclaw/u);
    }
    const panel = read("components/AdminLoginPanel.tsx");
    expect(panel).toMatch(/카카오로 계속하기[\s\S]*구글로 계속하기[\s\S]*>또는<[\s\S]*id="admin-email"[\s\S]*"인증번호 받기"/u);
  });
});

it("푸터 문의는 주소가 보이는 메일 링크이고 제목·안내가 채워져 있다", async () => {
  const { CONTACT_EMAIL, CONTACT_MAILTO } = await import("@/lib/contact");
  expect(read("components/LaunchShell.tsx")).toContain("<a href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>");
  const url = new URL(CONTACT_MAILTO);
  expect(url.protocol + url.pathname).toBe(`mailto:${CONTACT_EMAIL}`);
  expect(url.searchParams.get("subject")).toBe("[SafeClaw] 문의·의견");
  expect(url.searchParams.get("body")).toContain("문의 내용:");
});

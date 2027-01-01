import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import nextConfig from "@/next.config.mjs";
import About from "@/app/about/page";
import Home from "@/app/page";
import Tool from "@/app/tools/risk-ledger/page";
import { metadata } from "@/app/account/page";
import { requirePlatformOperator } from "@/lib/require-platform-operator";
import { ledgerWorkspaceWriter } from "@/lib/risk-v0/ledger-workspace";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { memoryLedger, fakeWorker } from "./helpers/risk-ledger-fakes";

const auth = new Headers({ authorization: "Bearer fixture" });
vi.mock("next/headers", () => ({ headers: async () => auth }));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("모든 앱 화면을 분류하고 옛 주소만 307로 돌린다", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  const kept = ["/", "/tools/leave", "/tools/leave/advanced", "/tools/leave/settlement", "/tools/risk-ledger", "/tools/factory-check", "/tools/cold-check", "/factory", "/privacy", "/terms", "/trust", "/account", "/login", "/about", "/auth/callback", "/share/:sessionId", "/ops/api", "/dryrun"];
  const pages = readdirSync("app", { recursive: true, encoding: "utf8" })
    .map(path => path.replaceAll("\\", "/")).filter(path => /(^|\/)page\.tsx$/.test(path))
    .map(path => "/" + path.replace(/\/?page\.tsx$/, "").replace(/\[(\w+)\]/g, ":$1"));
  const retired = pages.filter(path => !kept.includes(path));
  expect(pages.filter(path => kept.includes(path)).sort()).toEqual(kept.sort());
  expect(await nextConfig.rewrites()).toContainEqual({ source: "/ops", destination: "/ops/api" });
  const rules = await nextConfig.redirects();
  const { config } = await import("@/middleware");
  expect([...rules.filter(rule => rule.destination === "/tools/risk-ledger").map(rule => rule.source), ...[config.matcher].flat()].sort())
    .toEqual([...retired, "/advanced", "/system/settings", "/docs", "/docs/:id"].sort());
  expect(rules.every(rule => rule.permanent === false)).toBe(true);
  const robots = readFileSync("public/robots.txt", "utf8");
  expect(robots).not.toContain("/tools/leave");
  for (const route of [...retired, "/advanced", "/ops/", "/dryrun"]) expect(robots).toContain("Disallow: " + route.split("/:")[0]);
  expect(readFileSync("app/not-found.tsx", "utf8")).not.toContain('href="/search"');
  expect(metadata.robots).toEqual({ index: false, follow: false });
});

it("운영자 본인만 운영 화면 자료를 읽는다", async () => {
  for (const file of ["app/ops/api/page.tsx", "app/dryrun/page.tsx"]) {
    expect(readFileSync(file, "utf8")).toMatch(/export default async function [^{]+(?:\{[\s\S]*?)?\) \{\s+await requirePlatformOperator\(\);/);
  }
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "operator");
  let id = "member";
  vi.stubGlobal("fetch", async () => Response.json({ id, email: "fixture@example.test" }));
  await expect(requirePlatformOperator()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  id = "operator";
  await expect(requirePlatformOperator()).resolves.toBeUndefined();
});

it("공개 문구는 로그인 조건과 시행일을 명시하고 이월을 약속하지 않는다", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  const about = renderToStaticMarkup(About());
  expect(about.match(/노무사/g)).toHaveLength(1);
  expect(about).toContain("서재홍 노무사가 2012년부터");
  expect(readFileSync("AGENTS.md", "utf8")).toContain("소개 화면 운영자 경력 문장은 예외(261214 재홍님 지시)");
  expect(about).toContain("안전환경융합공학과 석사(2024년 2월)");
  expect(about).toContain('"@type":"Organization"');
  for (const text of [about, renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) })), renderToStaticMarkup(Tool()), readFileSync("public/llms.txt", "utf8")]) {
    expect(text).toContain("내 엑셀 점검·저장·내려받기는 로그인 후");
    expect(text.replace("서재홍 노무사가 2012년부터", "")).not.toContain("노무사");
    expect(text).not.toMatch(/빠진|다음\s*회차|적중률|확률/);
    // 첫 화면의 시행일 표는 두 날짜를 모두 보여야 하고, 표 밖의 과태료 문장은 문장마다 두 날짜를 말해야 한다.
    const dates = text.match(/<section[^>]*aria-label="위험성평가 과태료 시행일">[\s\S]*?<\/section>/)?.[0] ?? "";
    if (dates) expect(dates).toMatch(/50명 이상.*2027년 1월 1일.*50명 미만.*2028년 1월 1일/);
    for (const sentence of text.replace(dates, "").replace(/<\/?span[^>]*>/g, "").match(/과태료[^.<]*/g) ?? []) expect(sentence).toMatch(/50명 이상.*2027년 1월 1일.*50명 미만.*2028년 1월 1일/);
  }
});

it("별도 요청끼리 기본키가 겹쳐도 본인 조직과 사업장만 한 번 만들고 기존 소유자는 보존한다", async () => {
  const userId = randomUUID();
  const otherId = randomUUID();
  const otherOrg = { id: randomUUID(), name: "기존", owner_id: otherId };
  const otherSite = { id: randomUUID(), organization_id: otherOrg.id, name: "기존 현장" };
  const orgs = [otherOrg];
  const sites = [otherSite];
  const ledger = memoryLedger(orgs, sites);
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-test");
  let conflicts = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture");
    const row = JSON.parse(String(init.body));
    const table = new URL(url).pathname.endsWith("/organizations") ? orgs : sites;
    if (init.method === "PATCH") {
      const saved = sites.find(site => "eq." + site.id === new URL(url).searchParams.get("id"))!;
      saved.name = row.name;
      return Response.json({ id: saved.id });
    }
    if (table.some(item => item.id === row.id)) {
      conflicts++;
      return Response.json({ code: "23505", message: "duplicate" }, { status: 409 });
    }
    table.push(row);
    return new Response(null, { status: 201 });
  });
  const request = (user: string, method: string, body: object) => handleLedgerApi(createLedgerService({
    store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader,
    workspace: ledgerWorkspaceWriter(auth), newId: randomUUID
  }), user, { method, segments: ["context"], query: new URLSearchParams(), body });
  const input = { companyName: "합성", siteName: "본사", organizationId: otherOrg.id, siteId: otherSite.id, owner_id: otherId };
  expect((await request(userId, "POST", { ...input, siteName: " " })).status).toBe(400);
  const replies = await Promise.all([request(userId, "POST", input), request(userId, "POST", input)]);
  expect(replies[0].status).toBe(200);
  expect(replies[1]).toEqual(replies[0]);
  expect(conflicts).toBe(2);
  expect(orgs[1].owner_id).toBe(userId);
  expect(sites[1].organization_id).toBe(orgs[1].id);
  expect((await request(otherId, "POST", { ...input, companyName: otherOrg.name, siteName: otherSite.name })).body.organizations).toEqual([{ id: otherOrg.id, name: "기존", sites: [{ id: otherSite.id, name: "기존 현장" }] }]);
  expect((await request(userId, "PATCH", input)).status).toBe(404);
  expect((await request(userId, "PATCH", { ...input, siteId: sites[1].id, organizationId: orgs[1].id, siteName: "지점" })).status).toBe(404);
  expect(sites[1].name).toBe("본사");
  expect(sites[0].name).toBe("기존 현장");
  expect(orgs).toHaveLength(2);
  expect(sites).toHaveLength(2);

  const partial = { id: randomUUID(), name: "기존 회사", owner_id: randomUUID() };
  orgs.push(partial);
  const recovered = await request(partial.owner_id, "POST", { ...input, companyName: partial.name });
  expect(recovered.body.organizations).toEqual([{ id: partial.id, name: partial.name, sites: [{ id: sites[2].id, name: "본사" }] }]);
  expect(orgs).toHaveLength(3);
  expect(sites[2].organization_id).toBe(partial.id);
  expect(await request(partial.owner_id, "POST", { ...input, siteName: "다른 이름" })).toMatchObject({ status: 409, body: { code: "WORKSPACE_CHANGED" } });
  expect(sites).toHaveLength(3);
});

const source = (path: string) => readFileSync(path, "utf8");

it("keeps composer submissions and search reachable when ledger is off", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "false");
  expect((await nextConfig.redirects()).some(rule => rule.source === "/workspace")).toBe(false);
  await expect(Home({ searchParams: Promise.resolve({ q: "A&B" }) })).rejects.toMatchObject({
    digest: expect.stringContaining(";/workspace?q=A%26B;")
  });
  expect(source("components/PublicHomeAccountLink.tsx")).toContain("href={assessmentHref}");
});

it.each([
  ["false", "false", "견본은 로그인 없이"],
  ["false", "true", "견본은 로그인 없이"],
  ["true", "false", "견본과 음식점 제안본은 로그인 없이"],
  ["true", "true", "견본과 업종별 제안본은 로그인 없이"]
])("guest promise matches guest %s and industries %s", async (guest, all, promise) => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", guest);
  vi.stubEnv("SAFECLAW_FIRST_TIME_ALL_INDUSTRIES", all);
  for (const html of [renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) })), renderToStaticMarkup(About()), renderToStaticMarkup(Tool())]) {
    expect(html.includes(promise)).toBe(true);
    if (guest !== "true" || all !== "true") expect(html.includes("업종별 제안본은 로그인 없이")).toBe(false);
  }
  expect(source("public/llms.txt")).not.toMatch(/로그인 없이[^.]*제안본/);
});

it("uses the operator cookie only with a verified operator, never with an anonymous or ordinary session", async () => {
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "operator");
  let id = "operator";
  let anonymous = false;
  vi.stubGlobal("fetch", async () => Response.json({ id, is_anonymous: anonymous }));
  auth.delete("authorization");
  auth.set("cookie", "safeclaw-operator=fixture");
  try {
    await expect(requirePlatformOperator()).resolves.toBeUndefined();
    anonymous = true;
    await expect(requirePlatformOperator()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    anonymous = false;
    id = "member";
    await expect(requirePlatformOperator()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    auth.delete("cookie");
    id = "operator";
    await expect(requirePlatformOperator()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  } finally {
    auth.delete("cookie");
    auth.set("authorization", "Bearer fixture");
  }
});

it("separates public ledger, legacy reads and broker access", async () => {
  const { getWorkspaceUser } = await import("@/lib/supabase-admin");
  const { authenticateBrokerWorkspaceUser } = await import("@/lib/openclaw-broker-auth");
  const user = { id: "member", email: "member@example.test", is_anonymous: false };
  const client = { auth: { getUser: async () => ({ data: { user }, error: null }) } };
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", "");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "");
  expect(await getWorkspaceUser(client as never, auth, true)).toMatchObject({ id: user.id });
  expect(await getWorkspaceUser(client as never, auth)).toBeNull();
  await expect(authenticateBrokerWorkspaceUser(client, auth)).rejects.toMatchObject({ code: "SITE_FORBIDDEN" });
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", user.email);
  expect(await getWorkspaceUser(client as never, auth)).toMatchObject({ id: user.id });
  expect(await authenticateBrokerWorkspaceUser(client, auth)).toMatchObject({ id: user.id });
  user.is_anonymous = true;
  expect(await getWorkspaceUser(client as never, auth, true)).toBeNull();
  expect(await getWorkspaceUser(client as never, auth)).toBeNull();
  expect(await authenticateBrokerWorkspaceUser(client, auth)).toBeNull();
});

it("clears session and local ledger records without clearing unrelated preferences", async () => {
  const { clearStoredSafeClawUserContent } = await import("@/lib/current-workpack");
  const keys = ["safeclaw:finish:u:o:s:c", "safeclaw-risk-first-remaining:c", "safeclaw-risk-usage-session", "safeclaw:first-time-carry", "theme"];
  clearStoredSafeClawUserContent({ get length() { return keys.length; }, key: i => keys[i], removeItem: key => { if (keys.includes(key)) keys.splice(keys.indexOf(key), 1); } });
  expect(keys).toEqual(["theme"]);
});

it("reports partial creation and mismatched concurrent requests, and enforces the export length", async () => {
  const id = randomUUID();
  const orgs: { id: string; owner_id: string; name: string }[] = [];
  const sites: { id: string; organization_id: string; name: string }[] = [];
  const ledger = memoryLedger(orgs, sites);
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const workspace = {
    async createOrganization(owner_id: string, name: string) { orgs.push({ id: randomUUID(), owner_id, name }); },
    createSite: vi.fn(async (organization_id: string, name: string) => { sites.push({ id: randomUUID(), organization_id, name }); })
  };
  const svc = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader, workspace, newId: randomUUID });
  workspace.createSite.mockRejectedValueOnce(new Error("offline"));
  await expect(svc.startWorkspace(id, "First", "본사")).rejects.toThrow("offline");
  expect(sites).toHaveLength(0);
  await expect(svc.startWorkspace(id, "First", "가".repeat(61))).rejects.toMatchObject({ code: "BAD_INPUT" });
  const resumed = await svc.startWorkspace(id, "Second", "가".repeat(60));
  expect(resumed.organizations).toEqual([{ id: orgs[0].id, name: "First", sites: [{ id: sites[0].id, name: "가".repeat(60) }] }]);
  expect(sites[0].organization_id).toBe(orgs[0].id);
  await expect(svc.startWorkspace(id, "Second", "가".repeat(60))).rejects.toMatchObject({ code: "WORKSPACE_CHANGED" });
  await expect(svc.startWorkspace(id, "First", "공장")).rejects.toMatchObject({ code: "WORKSPACE_CHANGED" });
  expect(sites).toHaveLength(1);
});

it("keeps the original 60-character publication contract", () => {
  const service = source("lib/risk-v0/ledger-service.ts");
  expect(service.split('const site = (input.siteName ?? "").trim().slice(0, 60) || "사업장";')).toHaveLength(4);
  expect(service).toContain('const site = current.name.trim().slice(0, 60) || "사업장";');
});

it("keeps creation identifiers server keyed", () => {
  expect(source("lib/risk-v0/ledger-workspace.ts")).toContain("createHmac(");
});

it("offers recovery and respects anonymous sessions and return links", () => {
  expect(source("components/RiskLedgerWorkspace.tsx")).toContain("다시 시도");
  expect(source("components/AccountPanel.tsx")).toContain("다시 시도");
  expect(source("components/AdminLoginPanel.tsx")).toContain("is_anonymous");
  expect(source("components/AdminLoginPanel.tsx")).toContain("href={nextPath}");
  expect(source("components/AuthCallbackClient.tsx")).toContain("/login?next=");
});

it("updates public account disclosure and launch headings", () => {
  expect(source("app/privacy/page.tsx")).toMatch(/카카오·구글로 가입하면 그 계정의 식별자·이메일[\s\S]*로그인 인증번호 메일 발송\(이메일 인증번호로 로그인하는 경우\)/);
  expect(source("app/trust/page.tsx")).not.toMatch(/베타 참여|인터뷰|기상/);
  for (const file of ["app/privacy/page.tsx", "app/trust/page.tsx", "app/tools/risk-ledger/page.tsx", "components/AdminLoginPanel.tsx", "components/AuthCallbackClient.tsx"]) {
    expect(source(file)).not.toMatch(/title="[^"]+\."|<h1>[^<]+\.<\/h1>/);
  }
});

it("keeps public navigation and private indexing rules consistent", async () => {
  expect(source("public/llms.txt")).toContain("safeclaw.kr/trust");
  for (const path of ["/share/", "/account", "/auth/callback"]) expect(source("public/robots.txt")).toContain("Disallow: " + path);
  expect((await nextConfig.headers()).find(rule => rule.source === "/share/:path*")?.headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex, nofollow" });
  expect(source("app/share/[sessionId]/page.tsx")).not.toContain("/workspace");
  expect(source("app/layout.tsx")).not.toContain("안전 문서팩 생성");
  expect(source("app/not-found.tsx")).toContain("LaunchShell");
  expect(source("components/LaunchShell.tsx")).not.toContain("문서 작업공간");
});

it("protects guest work and labels the account controls", () => {
  expect(source("app/globals.css")).toContain("[data-guest-flow]");
  expect(source("components/PublicHomeAccountLink.tsx")).toContain("계정 메뉴");
  expect(source("components/AccountPanel.tsx")).toContain("aria-label");
  expect(source("components/LaunchShell.tsx")).toContain("skip-link");
  expect(source("app/about/page.tsx")).toContain('id="main"');
  expect(source("components/RiskLedgerWorkspace.module.css")).toMatch(/\.wrap\.setup button[^}]*justify-content: center/);
});

it("synchronizes ledger sessions and coordinates account redirects", () => {
  expect(source("components/RiskLedgerWorkspace.tsx")).toContain("subscribeToPublicHomeAccount");
  expect(source("components/AccountPanel.tsx")).toContain("isSigningOut");
  expect(source("lib/public-home-account.ts")).toContain("clearStoredSafeClawUserContent(window.sessionStorage)");
});

it("evaluates the workspace redirect at request time, even after a flag change", async () => {
  const { middleware, config } = await import("@/middleware");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest("https://fixture.invalid/workspace?q=A%26B");
  expect(config.matcher).toContain("/workspace");
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  const redirect = middleware(request);
  expect(redirect.status).toBe(307);
  expect(redirect.headers.get("location")).toBe("https://fixture.invalid/tools/risk-ledger?q=A%26B");
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "false");
  expect(middleware(request).headers.get("x-middleware-next")).toBe("1");
});

it("issues path-restricted operator cookies only for a verified operator and clears both on logout", async () => {
  const { POST, DELETE } = await import("@/app/api/operator-session/route");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "operator");
  let id = "member";
  vi.stubGlobal("fetch", async () => Response.json({ id }));
  const request = new Request("https://fixture.invalid/api/operator-session", { method: "POST", headers: auth });
  const member = await POST(request);
  expect(member.cookies.getAll().map(c => c.maxAge)).toEqual([0, 0]);
  id = "operator";
  const cookies = (await POST(request)).cookies.getAll();
  expect(cookies.map(c => c.path)).toEqual(["/ops", "/dryrun"]);
  for (const cookie of cookies) expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict", value: "fixture" });
  expect((await DELETE()).cookies.getAll().map(c => c.maxAge)).toEqual([0, 0]);
});

it("does not advertise proposals while the entire ledger is off", () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "false");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  expect(renderToStaticMarkup(About()).includes("제안본은 로그인 없이")).toBe(false);
});

it("denies public members on all five legacy endpoints before reading or writing workspace tables", async () => {
  const { NextRequest } = await import("next/server");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", "");
  vi.stubEnv("SAFECLAW_PLATFORM_OPERATOR_USER_IDS", "");
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requested.push(new URL(url).pathname);
    return Response.json({ id: "ledger-owner", email: "member@example.test", is_anonymous: false });
  });
  const routes = [
    ["mcp-tokens", (await import("@/app/api/mcp-tokens/route")).POST],
    ["workers", (await import("@/app/api/workers/route")).GET],
    ["workpacks", (await import("@/app/api/workpacks/route")).POST],
    ["education-records", (await import("@/app/api/education-records/route")).POST],
    ["briefing/settings", (await import("@/app/api/briefing/settings/route")).POST]
  ] as const;
  for (const [route, handle] of routes) {
    const method = route === "workers" ? "GET" : "POST";
    const response = await handle(new NextRequest("https://fixture.invalid/api/" + route, { method, headers: auth }));
    expect(response.status, route).toBe(401);
  }
  expect(requested).toEqual(routes.map(() => "/auth/v1/user"));
});

it("keeps the same default site for roster and briefing after a rejected rename", async () => {
  const { ensureWorkspaceContext, createSupabaseAdminClient } = await import("@/lib/supabase-admin");
  const owner = { id: randomUUID(), email: "owner@example.test" };
  const org = { id: randomUUID(), owner_id: owner.id, name: "회사" };
  const site = { id: randomUUID(), organization_id: org.id, name: "기본 현장" };
  const ledger = memoryLedger([org], [site]);
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", owner.email);
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url);
    if (path.pathname.endsWith("/organizations")) return Response.json([org]);
    if (init.method === "PATCH") {
      writes.push("rename");
      site.name = JSON.parse(String(init.body)).name;
      return Response.json(site);
    }
    if (init.method === "POST") {
      writes.push("duplicate");
      return Response.json({ id: randomUUID() });
    }
    return Response.json(path.searchParams.get("name") === "eq." + site.name ? [site] : []);
  });
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []),
    scopeReader: ledger.reader, workspace: ledgerWorkspaceWriter(auth), newId: randomUUID });
  const scope = { organizationId: org.id, siteId: site.id };
  const result = await handleLedgerApi(service, owner.id, { method: "PATCH", segments: ["context"],
    query: new URLSearchParams(), body: { ...scope, siteName: "인천 공장" } });
  const client = createSupabaseAdminClient()!;
  for (const input of [{ siteName: "기본 현장" }, {}]) {
    expect.soft(await ensureWorkspaceContext(client, owner, input)).toEqual(scope);
  }
  expect(writes).toEqual([]);
  expect(result.status).toBe(404);
});

it("keeps composer destinations available only while the ledger is off", async () => {
  const { config, middleware } = await import("@/middleware");
  const { NextRequest } = await import("next/server");
  for (const path of ["/documents", "/dispatch", "/tbm", "/evidence"]) {
    expect((await nextConfig.redirects()).some(rule => rule.source === path)).toBe(false);
    expect(config.matcher).toContain(path);
    const req = new NextRequest("https://fixture.invalid" + path);
    vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "false");
    expect(middleware(req).headers.get("x-middleware-next")).toBe("1");
    vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
    expect(middleware(req).status).toBe(307);
  }
});

it("does not request disabled ledger context or promise Excel in the OFF flow", async () => {
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "false");
  const account = (await import("@/app/account/page")).default();
  expect(account.props.children.props.ledgerEnabled).toBe(false);
  for (const page of [About(), await Home({ searchParams: Promise.resolve({}) })]) {
    expect(renderToStaticMarkup(page).includes("내 엑셀 점검·저장·내려받기는 로그인 후")).toBe(false);
  }
});

it("matches operator UUIDs regardless of case", async () => {
  const { isPlatformOperator } = await import("@/lib/supabase-admin");
  const id = randomUUID();
  expect(isPlatformOperator({ id, email: null }, { SAFECLAW_PLATFORM_OPERATOR_USER_IDS: id.toUpperCase() })).toBe(true);
});

it("propagates failed cookie deletion and clears before switching identities", async () => {
  const { syncOperatorSession } = await import("@/lib/public-home-account");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(init.method!);
    return new Response(null, { status: 204 });
  });
  await syncOperatorSession("first");
  await syncOperatorSession("second");
  expect.soft(calls.slice(-2)).toEqual(["DELETE", "POST"]);
  vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
  await expect(syncOperatorSession()).rejects.toThrow();
});

it("guides email users back to the original tab for their draft", () => {
  expect(source("components/AdminLoginPanel.tsx").includes("이 탭으로 돌아와")).toBe(true);
});

it.each([false, true])("returns the verified invitation on ledger context (%s)", async invited => {
  const { GET } = await import("@/app/api/risk-v0/ledger/[...action]/route");
  const { NextRequest } = await import("next/server");
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubEnv("SAFECLAW_ADMIN_INVITED_EMAILS", invited ? "member@example.test" : "");
  vi.stubGlobal("fetch", async (url: string) => Response.json(new URL(url).pathname === "/auth/v1/user"
    ? { id: "member", email: "member@example.test" } : []));
  const response = await GET(new NextRequest("https://fixture.invalid/api/risk-v0/ledger/context", { headers: auth }),
    { params: Promise.resolve({ action: ["context"] }) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ organizations: [], canAnalyzePhotos: invited });
});

it("clears operator cookies from the standalone field sign-out", () => {
  expect(source("components/FieldOperationsWorkspace.tsx").includes("syncOperatorSession()")).toBe(true);
});

it("describes the first step in the FAQ", async () => {
  const { RISK_LEDGER_FAQ } = await import("@/lib/risk-ledger-faq");
  expect(RISK_LEDGER_FAQ[2].a).toMatch(/처음 만들어요.*고르/);
});

// 갱신 261214 — 3차 검수(아스트라 P1·네온 P2): 운영자 쿠키 실패가 회원 로그인을 막지 않는다.
it("finishes member sign-in even when the operator cookie sync fails", () => {
  const callback = source("components/AuthCallbackClient.tsx");
  const finish = callback.slice(callback.indexOf("async function finishAndRedirect"), callback.indexOf("async function persistHashSession"));
  expect(finish).toMatch(/try\s*\{\s*await syncOperatorSession\(token\);\s*\}\s*catch/);
  expect(finish.indexOf("window.location.replace(safeNextPath)")).toBeGreaterThan(finish.indexOf("catch"));
});

// 갱신 261214 — 3차 검수(아스트라·네온 P2): 이미 폐기·만료된 세션의 로그아웃 재시도는 성공으로 본다.
it("treats an already revoked session as signed out on logout retry", () => {
  const account = source("lib/public-home-account.ts");
  expect(account).toMatch(/AuthSessionMissingError/);
  expect(account).toMatch(/\[401, 403, 404\]\.includes/);
});

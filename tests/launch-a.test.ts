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
  const kept = ["/", "/tools/risk-ledger", "/privacy", "/trust", "/account", "/login", "/about", "/auth/callback", "/share/:sessionId", "/ops/api", "/dryrun"];
  const pages = readdirSync("app", { recursive: true, encoding: "utf8" })
    .map(path => path.replaceAll("\\", "/")).filter(path => /(^|\/)page\.tsx$/.test(path))
    .map(path => "/" + path.replace(/\/?page\.tsx$/, "").replace(/\[(\w+)\]/g, ":$1"));
  const retired = pages.filter(path => !kept.includes(path));
  expect(pages.filter(path => kept.includes(path)).sort()).toEqual(kept.sort());
  const rules = await nextConfig.redirects();
  expect(rules.filter(rule => rule.destination === "/tools/risk-ledger").map(rule => rule.source).sort())
    .toEqual([...retired, "/advanced", "/system/settings", "/docs", "/docs/:id"].sort());
  expect(rules.every(rule => rule.permanent === false)).toBe(true);
  const robots = readFileSync("public/robots.txt", "utf8");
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
  expect(about).toContain("서재홍 노무사가");
  expect(about).toContain("안전환경융합공학과 석사(2024년 2월)");
  expect(about).toContain('"@type":"Organization"');
  for (const text of [about, renderToStaticMarkup(await Home({ searchParams: Promise.resolve({}) })), renderToStaticMarkup(Tool()), readFileSync("public/llms.txt", "utf8")]) {
    expect(text).toContain("내 엑셀 점검·저장·내려받기는 로그인 후");
    expect(text).not.toMatch(/빠진|다음\s*회차|적중률|확률/);
    for (const sentence of text.match(/과태료[^.<]*/g) ?? []) expect(sentence).toMatch(/50명 이상.*2027년 1월 1일.*50명 미만.*2028년 1월 1일/);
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
  expect((await request(otherId, "POST", input)).body.organizations).toEqual([{ id: otherOrg.id, name: "기존", sites: [{ id: otherSite.id, name: "기존 현장" }] }]);
  expect((await request(userId, "PATCH", input)).status).toBe(403);
  expect((await request(userId, "PATCH", { ...input, siteId: sites[1].id, organizationId: orgs[1].id, siteName: "지점" })).status).toBe(200);
  expect(sites[1].name).toBe("지점");
  expect(sites[0].name).toBe("기존 현장");
  expect(orgs).toHaveLength(2);
  expect(sites).toHaveLength(2);

  const partial = { id: randomUUID(), name: "기존 회사", owner_id: randomUUID() };
  orgs.push(partial);
  const recovered = await request(partial.owner_id, "POST", input);
  expect(recovered.body.organizations).toEqual([{ id: partial.id, name: partial.name, sites: [{ id: sites[2].id, name: "본사" }] }]);
  expect(orgs).toHaveLength(3);
  expect(sites[2].organization_id).toBe(partial.id);
  expect(await request(partial.owner_id, "POST", { ...input, siteName: "다른 이름" })).toEqual(recovered);
  expect(sites).toHaveLength(3);
});

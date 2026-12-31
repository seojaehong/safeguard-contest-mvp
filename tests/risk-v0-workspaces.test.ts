import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { ledgerWorkspaceWriter } from "@/lib/risk-v0/ledger-workspace";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function fixture() {
  const user = randomUUID();
  const org = { id: randomUUID(), owner_id: user, name: "기존" };
  const orgs = [org];
  const sites = [{ id: randomUUID(), organization_id: org.id, name: "본사" }];
  const ledger = memoryLedger(orgs, sites);
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-test");
  let failSite = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture");
    expect(init.method).toBe("POST");
    const row = JSON.parse(String(init.body));
    const table = new URL(url).pathname.endsWith("/organizations") ? orgs : sites;
    if (table === sites && failSite) return Response.json({ message: "offline" }, { status: 400 });
    if (table.some(item => item.id === row.id)) return Response.json({ code: "23505" }, { status: 409 });
    table.push(row);
    return new Response(null, { status: 201 });
  });
  const post = (body: object, id: string = user) => handleLedgerApi(createLedgerService({
    store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader,
    workspace: ledgerWorkspaceWriter(new Headers({ authorization: "Bearer fixture" })), newId: randomUUID
  }), id, { method: "POST", segments: ["workspaces"], query: new URLSearchParams(), body });
  return { post, orgs, sites, offline: (value: boolean) => { failSite = value; } };
}

it("같은 회원의 두 사업장에서 회차·행·기록·이월과 엑셀 이름을 구분해요", async () => {
  const owner = randomUUID();
  const organizationId = randomUUID();
  const a = { organizationId, siteId: randomUUID() };
  const b = { organizationId, siteId: randomUUID() };
  const ledger = memoryLedger([{ id: organizationId, name: "고객사", owner_id: owner }], [
    { id: a.siteId, name: "서울본사", organization_id: organizationId },
    { id: b.siteId, name: "인천공장", organization_id: organizationId }
  ]);
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []),
    scopeReader: ledger.reader, newId: randomUUID });
  const cycle = { cycleLabel: "정기평가", assessmentType: "regular" };
  const first = (await service.createCycle(owner, a, cycle)).cycle.id;
  const second = (await service.createCycle(owner, b, cycle)).cycle.id;
  await service.addAssessment(owner, a, { cycleId: first, fields: { hazard: "서울 위험" } });
  await service.addParticipation(owner, a, first, { stage: "hazard_identification", method: "site_walkthrough",
    heldAt: "2026-12-02", participantCount: 1, participantRoles: "작업자", workerRepParticipated: false, note: "서울 기록" });
  expect((await service.listCycles(owner, b)).cycles.map(item => item.id)).toEqual([second]);
  expect((await service.listAssessments(owner, b, second)).assessments).toEqual([]);
  expect((await service.listRecords(owner, b, second)).participation).toEqual([]);
  for (const request of [service.listAssessments(owner, b, first), service.listRecords(owner, b, first),
    service.createCycle(owner, b, { ...cycle, cycleLabel: "다음", previousCycleId: first }),
    service.carryOver(owner, b, { cycleId: second, fromCycleId: first })]) {
    await expect(request).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  await service.addAssessment(owner, b, { cycleId: second, fields: { hazard: "인천 위험" } });
  const { download } = await service.exportStandardWorkbook(owner, b, { cycleId: second, siteName: "서울본사" });
  const workbook = new TextDecoder().decode(mem.get(download.url));
  expect(workbook).toContain("인천공장");
  expect(workbook).toContain("인천 위험");
  expect(workbook).not.toContain("서울");
  expect(download.fileName).toContain("인천공장");
  expect(download.fileName).not.toContain("서울");
});

it("새 회사와 첫 사업장을 회원 권한으로 한 번만 추가하고 같은 회사에 다른 사업장도 열어요", async () => {
  const { post, orgs, sites } = fixture();
  const input = { requestId: randomUUID(), companyName: "새 회사", siteName: "본사" };
  const [first, retry] = await Promise.all([post(input), post(input)]);
  expect(first.status).toBe(200);
  expect(retry).toEqual(first);
  expect(orgs).toHaveLength(2);
  expect(sites).toHaveLength(2);
  const organizationId = orgs[1].id;
  expect(first.body).toMatchObject({ ok: true, created: { organizationId, siteId: sites[1].id } });
  const add = { requestId: randomUUID(), organizationId, siteName: "분점" };
  const second = await post(add);
  expect(second.status).toBe(200);
  expect(await post(add)).toEqual(second);
  expect(orgs).toHaveLength(2);
  expect(sites).toHaveLength(3);
  expect(second.body.organizations).toEqual(orgs.map(({ id, name }) => ({
    id, name, sites: sites.filter(site => site.organization_id === id).map(({ id, name }) => ({ id, name }))
  })));
});

it("회사만 남은 실패를 복구하고 요청의 이름이나 회사가 바뀌면 거절해요", async () => {
  const { post, orgs, sites, offline } = fixture();
  const input = { requestId: randomUUID(), companyName: "새 회사", siteName: "본사" };
  offline(true);
  expect((await post(input)).status).toBe(500);
  offline(false);
  expect(orgs).toHaveLength(2);
  const changed = { status: 409, body: { code: "WORKSPACE_CHANGED" } };
  expect(await post({ ...input, siteName: "지점" })).toMatchObject(changed);
  expect(await post({ ...input, companyName: "다른 회사" })).toMatchObject(changed);
  expect((await post(input)).status).toBe(200);
  expect(await post({ requestId: input.requestId, organizationId: orgs[1].id, siteName: "본사" })).toMatchObject(changed);
  const add = { requestId: randomUUID(), organizationId: orgs[0].id, siteName: "지점" };
  expect((await post(add)).status).toBe(200);
  expect(await post({ ...add, organizationId: orgs[1].id })).toMatchObject(changed);
  expect(await post({ ...add, siteName: "공장" })).toMatchObject(changed);
  expect(orgs).toHaveLength(2);
  expect(sites).toHaveLength(3);
});

it("회원마다 요청을 구분하고 소유권과 이름 중복을 쓰기 전에 확인해요", async () => {
  const { post, orgs, sites } = fixture();
  const input = { requestId: randomUUID(), companyName: "테스트", siteName: "본사" };
  const other = randomUUID();
  const add = { requestId: randomUUID(), organizationId: orgs[0].id, siteName: "분점" };
  expect([403, 404]).toContain((await post(add, other)).status);
  const duplicate = { status: 409, body: { code: "WORKSPACE_DUPLICATE", message: expect.stringMatching(/^같은 이름이 이미 있어요\./) } };
  expect(await post({ ...add, siteName: " 본사 " })).toMatchObject(duplicate);
  expect(await post({ ...input, companyName: "기존" })).toMatchObject(duplicate);
  expect(orgs).toHaveLength(1);
  expect(sites).toHaveLength(1);
  const mine = await post(input);
  const theirs = await post(input, other);
  expect([mine.status, theirs.status]).toEqual([200, 200]);
  expect(mine.body.created).not.toEqual(theirs.body.created);
  expect(theirs.body.organizations).toHaveLength(1);
});

it("동시에 같은 이름을 추가해도 한 번만 만들어요", async () => {
  const { post, orgs, sites } = fixture();
  const add = () => post({ requestId: randomUUID(), organizationId: orgs[0].id, siteName: "분점" });
  const responses = await Promise.all([add(), add()]);
  expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
  expect(sites).toHaveLength(2);
});

it("이름과 UUID를 검사하고 새 요청만 회원별 한 시간에 30건까지 받아요", async () => {
  const { post, orgs } = fixture();
  const input = { requestId: randomUUID(), companyName: "가".repeat(100), siteName: "나".repeat(60) };
  for (const bad of [{ siteName: " " }, { companyName: "" }, { companyName: input.companyName + "a" },
    { siteName: input.siteName + "a" }, { requestId: "bad" }, { organizationId: orgs[0].id }]) {
    expect(await post({ ...input, ...bad })).toMatchObject({ status: 400, body: { code: "BAD_INPUT" } });
  }
  expect((await post(input)).status).toBe(200);
  const add = (i: number) => post({ requestId: randomUUID(), organizationId: orgs[0].id, siteName: "공장" + i });
  for (let i = 1; i < 30; i++) expect((await add(i)).status).toBe(200);
  expect((await post(input)).status).toBe(200);
  expect(await add(30)).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
  expect((await post(input, randomUUID())).status).toBe(200);
  const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600001);
  try {
    expect((await add(31)).status).toBe(200);
  } finally {
    later.mockRestore();
  }
});

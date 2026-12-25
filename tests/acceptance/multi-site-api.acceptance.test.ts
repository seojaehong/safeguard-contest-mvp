import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import { ledgerWorkspaceWriter } from "@/lib/risk-v0/ledger-workspace";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";

const { client } = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: client }));

type Body = Record<string, unknown>;
type Company = { id: string; owner_id: string; name: string };
type Site = { id: string; organization_id: string; name: string };
type Scope = { organizationId: string; siteId: string };
const alpha = "서해기계";
const beta = "동해산업";
const west = "서부공장";
const east = "동부공장";
const fresh = (companyName = alpha, siteName = west) => ({ requestId: randomUUID(), companyName, siteName });
const branch = (organizationId: string, siteName = east) => ({ requestId: randomUUID(), organizationId, siteName });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  vi.stubEnv("SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture-anon");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-only");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  client.mockReset();
});

function fixture(seed = false, sameCompany = false) {
  const one = randomUUID(), two = randomUUID();
  const a = { organizationId: randomUUID(), siteId: randomUUID() };
  const b = { organizationId: sameCompany ? a.organizationId : randomUUID(), siteId: randomUUID() };
  const companies: Company[] = seed ? [{ id: a.organizationId, owner_id: one, name: alpha }] : [];
  if (seed && !sameCompany) companies.push({ id: b.organizationId, owner_id: one, name: beta });
  const sites: Site[] = seed ? [
    { id: a.siteId, organization_id: a.organizationId, name: west },
    { id: b.siteId, organization_id: b.organizationId, name: east },
  ] : [];
  const ledger = memoryLedger(companies, sites);
  const files = memoryRiskFileStore("http://127.0.0.1");
  const jobs: OfficeJobRequest[] = [];
  const worker = fakeWorker(files);
  const runJob: RunOfficeJob = async <T>(job: OfficeJobRequest) => {
    jobs.push(job);
    return worker<T>(job);
  };
  // Model only database constraints. Retry, ownership and name rules belong to the API.
  const writes: { table: string; authorization: string | null; key: string }[] = [];
  let failSite = false;
  client.mockImplementation((_url: string, key: string, options?: { global?: { headers?: HeadersInit } }) => ({
    from: (table: string) => ({
      async insert(row: Company | Site) {
        writes.push({ table, key, authorization: new Headers(options?.global?.headers).get("authorization") });
        if (table === "sites" && failSite) {
          failSite = false;
          return { error: { code: "XX000", message: "Injected site failure" } };
        }
        const target = table === "organizations" ? companies : sites;
        if (target.some(item => item.id === row.id)) return { error: { code: "23505" } };
        if (table === "organizations" && "owner_id" in row) companies.push({ ...row });
        else if (table === "sites" && "organization_id" in row) sites.push({ ...row });
        else throw new Error("Unexpected insert into " + table);
        return { error: null };
      },
    }),
  }));
  const store = {
    ...ledger.store,
    organizationsOwnedBy: async (owner: string) => companies.filter(o => o.owner_id === owner).map(o => ({ ...o })),
    sitesOf: async (ids: readonly string[]) => sites.filter(s => ids.includes(s.organization_id)).map(s => ({ ...s })),
  };
  function member(user: string) {
    const token = "Bearer fixture-" + user;
    const call = (method: string, path: string, body: Body = {}, query = new URLSearchParams()) => {
      const workspace = ledgerWorkspaceWriter(new Headers({ authorization: token }));
      const service = createLedgerService({ store, scopeReader: ledger.reader, files: files.store, runJob, newId: randomUUID, workspace });
      return handleLedgerApi(service, user, { method, segments: path.split("/"), query, body });
    };
    const get = (path: string, scope: Record<string, string> = {}) => call("GET", path, {}, new URLSearchParams(scope));
    const post = (path: string, body: Body) => call("POST", path, body);
    const add = (body: Body) => post("workspaces", body);
    async function context() {
      const res = await get("context");
      expect(res).toMatchObject({ status: 200, body: { ok: true, organizations: expect.any(Array) } });
      return res.body.organizations;
    }
    async function create(body: Body): Promise<Scope> {
      const res = await add(body);
      expect(res, JSON.stringify(res.body)).toMatchObject({ status: 200, body: { ok: true,
        created: { organizationId: expect.any(String), siteId: expect.any(String) } } });
      const created = res.body.created as Scope;
      const company = companies.find(o => o.id === created.organizationId);
      expect(company).toMatchObject({ owner_id: user, name: body.companyName ?? company?.name });
      if (body.organizationId) expect(created.organizationId).toBe(body.organizationId);
      expect(sites).toContainEqual(expect.objectContaining({ id: created.siteId, organization_id: created.organizationId, name: body.siteName }));
      expect(res.body.organizations).toEqual(await context());
      expect(res.body.organizations).toContainEqual(expect.objectContaining({
        id: created.organizationId, name: company?.name,
        sites: expect.arrayContaining([{ id: created.siteId, name: body.siteName }]),
      }));
      return created;
    }
    return { token, get, post, call, add, create, context };
  }
  const snapshot = () => structuredClone({ companies, sites });
  return { x: member(one), y: member(two), jobs, writes, snapshot, a, b, failNextSite: () => { failSite = true; } };
}

describe("POST workspaces", () => {
  it("S01 첫 사업장 요청은 requestId 없이 그대로 쓸 수 있다", async () => {
    const { x, snapshot } = fixture();
    const body = { companyName: alpha, siteName: west };
    const first = await x.post("context", body);
    expect(first).toMatchObject({ status: 200, body: { ok: true, organizations: [{ name: alpha, sites: [{ name: west }] }] } });
    expect(await x.post("context", body)).toEqual(first);
    expect(snapshot().sites).toHaveLength(1);
  });

  it("S02 두 회사와 세 사업장을 만들고 회원 토큰으로 쓴다", async () => {
    const { x, y, snapshot, writes } = fixture();
    const a = await x.create(fresh());
    const b = await x.create(fresh(beta, west));
    const c = await x.create(branch(a.organizationId));
    expect(a.organizationId).not.toBe(b.organizationId);
    expect(new Set([a.siteId, b.siteId, c.siteId]).size).toBe(3);
    expect(snapshot().companies).toHaveLength(2);
    expect(snapshot().sites).toHaveLength(3);
    expect(await x.context()).toHaveLength(2);
    expect(await y.context()).toEqual([]);
    expect(writes.map(w => w.table)).toEqual(expect.arrayContaining(["organizations", "sites"]));
    for (const write of writes) expect(write).toMatchObject({ key: "fixture-anon", authorization: x.token });
    expect(ledgerWorkspaceWriter(new Headers())).toBeUndefined();
  });

  it("S03 새 회사와 기존 회사 모두 같은 요청을 다시 보내도 하나만 남는다", async () => {
    const { x, snapshot } = fixture();
    const first = fresh();
    const a = await x.create(first);
    const second = branch(a.organizationId);
    const b = await x.create(second);
    const before = snapshot();
    expect(await x.create(first)).toEqual(a);
    expect(await x.create(second)).toEqual(b);
    expect(snapshot()).toEqual(before);
  });

  it("S04 회사만 저장된 실패 뒤 그 회사에서 이어 만든다", async () => {
    const { x, snapshot, failNextSite } = fixture();
    await x.create(fresh(beta, east));
    const request = fresh();
    failNextSite();
    const failed = await x.add(request);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    const partial = snapshot();
    expect(partial.companies).toHaveLength(2);
    expect(partial.sites).toHaveLength(1);
    const pending = partial.companies.find(c => c.name === alpha);
    expect(pending).toBeDefined();
    const recovered = await x.create(request);
    expect(recovered.organizationId).toBe(pending!.id);
    expect(snapshot().companies).toEqual(partial.companies);
    expect(snapshot().sites).toHaveLength(2);
    expect(await x.create(request)).toEqual(recovered);
  });

  it("S05 같은 요청의 회사명·사업장명·대상 회사를 바꾸면 충돌한다", async () => {
    const { x, snapshot } = fixture();
    const first = fresh();
    const a = await x.create(first);
    const b = await x.create(fresh(beta, "남부공장"));
    const second = branch(a.organizationId);
    await x.create(second);
    const before = snapshot();
    for (const changed of [
      { ...first, companyName: "다른이름" }, { ...first, siteName: "별관" },
      { ...second, siteName: "별관" }, { ...second, organizationId: b.organizationId },
    ]) {
      expect(await x.add(changed)).toMatchObject({ status: 409, body: { code: "WORKSPACE_CHANGED" } });
      expect(snapshot()).toEqual(before);
    }
  });

  it("S06 남의 회사에는 추가할 수 없다", async () => {
    const { x, y, snapshot } = fixture();
    const a = await x.create(fresh());
    await y.create(fresh(beta, east));
    const before = snapshot();
    expect([403, 404]).toContain((await y.add(branch(a.organizationId, "별관"))).status);
    expect(snapshot()).toEqual(before);
  });

  it("S07 회원이 다르면 같은 이름과 requestId도 독립적이다", async () => {
    const { x, y, writes } = fixture();
    const request = fresh();
    const a = await x.create(request);
    const count = writes.length;
    const b = await y.create(request);
    expect(a.organizationId).not.toBe(b.organizationId);
    expect(a.siteId).not.toBe(b.siteId);
    expect(writes.length).toBeGreaterThan(count);
    for (const write of writes.slice(count)) expect(write.authorization).toBe(y.token);
    expect(await x.create(request)).toEqual(a);
    expect(await y.create(request)).toEqual(b);
    expect(await x.context()).toHaveLength(1);
    expect(await y.context()).toHaveLength(1);
  });

  it("S08 회사 100자와 사업장 60자를 그대로 저장한다", async () => {
    const { x } = fixture();
    await x.create(fresh("기".repeat(100), "장".repeat(60)));
  });

  it.each([
    ["회사명 공백", { companyName: "   " }], ["사업장명 공백", { siteName: "  " }],
    ["회사명 101자", { companyName: "가".repeat(101) }], ["사업장명 61자", { siteName: "나".repeat(61) }],
    ["잘못된 UUID", { requestId: "abc" }], ["누락된 UUID", { requestId: undefined }],
  ] as const)("S09 %s은 저장하지 않는다", async (_, change) => {
    const { x, snapshot } = fixture();
    expect(await x.add({ ...fresh(), ...change })).toMatchObject({ status: 400, body: { code: "BAD_INPUT" } });
    expect(snapshot()).toEqual({ companies: [], sites: [] });
  });

  it("S10 다른 요청의 중복 회사명과 같은 회사 안의 중복 사업장명을 안내한다", async () => {
    const { x, snapshot } = fixture();
    const a = await x.create(fresh());
    const before = snapshot();
    for (const duplicate of [fresh(alpha, east), branch(a.organizationId, west)]) {
      expect(await x.add(duplicate)).toMatchObject({ status: 409, body: {
        code: "WORKSPACE_DUPLICATE", message: expect.stringMatching(/^같은 이름이 이미 있어요\./),
      } });
      expect(snapshot()).toEqual(before);
    }
  });

  it("S09b 기존 회사에 추가할 때도 이름과 번호를 검증한다", async () => {
    const { x, snapshot } = fixture();
    const { organizationId } = await x.create(fresh());
    const before = snapshot();
    for (const body of [branch(organizationId, ""), branch(organizationId, "나".repeat(61)),
      { ...branch(organizationId), requestId: "invalid" }]) {
      expect(await x.add(body)).toMatchObject({ status: 400, body: { code: "BAD_INPUT" } });
      expect(snapshot()).toEqual(before);
    }
    await x.create(branch(organizationId, "나".repeat(60)));
  });

  it("S11 한 시간 안의 30번째까지 허용하고 31번째를 막으며 다른 회원과 다음 시간은 허용한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { x, y, snapshot } = fixture();
    const a = await x.create(fresh());
    for (let i = 2; i <= 30; i++) await x.create(branch(a.organizationId, "공장" + i));
    const before = snapshot();
    expect(before.sites).toHaveLength(30);
    const next = branch(a.organizationId, "공장31");
    expect(await x.add(next)).toMatchObject({ status: 429, body: { code: "RATE_LIMITED" } });
    expect(snapshot()).toEqual(before);
    await y.create(fresh());
    vi.setSystemTime(Date.now() + 3_601_000);
    await x.create(branch(a.organizationId, "공장32"));
  });
});

type Member = ReturnType<typeof fixture>["x"];

async function cycle(member: Member, scope: Scope, cycleLabel: string, previousCycleId?: string) {
  const r = await member.post("cycles", { ...scope, cycleLabel, assessmentType: "regular", previousCycleId });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { ...scope, cycleId: (r.body.cycle as { id: string }).id };
}

async function populate(member: Member, scope: Scope, marker: string) {
  const current = await cycle(member, scope, marker + "정기평가");
  const fields = { hazard: marker + "낙하", process: "하역", owner: "반장", controlMeasure: "고정띠 확인" };
  const added = await member.post("assessments", { ...current, fields });
  expect(added.status).toBe(201);
  expect((await member.call("PATCH", "assessments/" + added.body.assessmentId,
    { ...current, fields, acceptable: "unacceptable" })).status).toBe(200);
  const record = await member.post("participation", { ...current, stage: "risk_determination", method: "interview",
    participantCount: 2, participantRoles: marker + "작업반", heldAt: "2026-12-10", note: marker + "면담" });
  expect(record.status, JSON.stringify(record.body)).toBe(201);
  const sharing = await member.post("sharing", { ...current, timing: "after", method: "posting",
    audience: marker + "현장팀", audienceCount: 2, sharedAt: "2026-12-11", evidenceRefs: [] });
  expect(sharing.status, JSON.stringify(sharing.body)).toBe(201);
  return current;
}

async function pair(sameCompany = false) {
  const f = fixture(true, sameCompany);
  const first = await populate(f.x, f.a, "구름");
  const second = await populate(f.x, f.b, "바다");
  return { ...f, first, second };
}

describe("같은 회원의 두 사업장", () => {
  it.each([true, false])("S12 회차·행·참여·공유 기록 격리 (같은 회사 %s)", async same => {
    const { x, a, b, first, second } = await pair(same);
    for (const [scope, current, other, mine, foreign] of [
      [a, first, second, "구름", "바다"], [b, second, first, "바다", "구름"],
    ] as const) {
      const cycles = await x.get("cycles", scope);
      expect(cycles).toMatchObject({ status: 200, body: { cycles: [{ id: current.cycleId, cycle_label: mine + "정기평가" }] } });
      expect(JSON.stringify(cycles.body)).not.toContain(foreign);
      const rows = await x.get("assessments", current);
      expect(rows).toMatchObject({ status: 200, body: { assessments: [{ fields: { hazard: mine + "낙하" } }] } });
      const records = await x.get("records", current);
      expect(records).toMatchObject({ status: 200, body: {
        participation: [{ note: mine + "면담" }], sharing: [{ audience: mine + "현장팀" }],
      } });
      expect(JSON.stringify([rows.body, records.body])).not.toContain(foreign);
      for (const path of ["assessments", "records"]) {
        const crossed = await x.get(path, { ...scope, cycleId: other.cycleId });
        expect([403, 404]).toContain(crossed.status);
        expect(JSON.stringify(crossed.body)).not.toContain(foreign);
      }
    }
  });

  it("S13 다른 사업장의 확정 회차는 연결하거나 이월하지 못하고 내 회차만 이월한다", async () => {
    const { x, b, first, second } = await pair(true);
    for (const scope of [first, second]) {
      const confirmed = await x.post("confirm", { ...scope, measuresCompletedOn: "2026-12-11",
        confirmedByName: "합성 확인자", overrideReason: "합성 시험 회차" });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    }
    const bad = await x.post("cycles", { ...b, cycleLabel: "잘못된 연결", assessmentType: "regular", previousCycleId: first.cycleId });
    expect([403, 404]).toContain(bad.status);
    expect((await x.get("cycles", b)).body.cycles).toHaveLength(1);
    const target = await cycle(x, b, "다음 평가", second.cycleId);
    const crossed = await x.post("carryover", { ...target, fromCycleId: first.cycleId });
    expect([403, 404]).toContain(crossed.status);
    expect((await x.get("assessments", target)).body.assessments).toEqual([]);
    expect(await x.post("carryover", target)).toMatchObject({ status: 201, body: { fromCycleId: second.cycleId, carried: 1 } });
    const copied = await x.get("assessments", target);
    expect(copied.body.assessments).toMatchObject([{ fields: { hazard: "바다낙하" } }]);
    expect(JSON.stringify(copied.body)).not.toContain("구름");
  });

  it("S14 기본 엑셀 표지와 서명 파일명은 현재 회차에 속하고 다른 사업장의 자료가 없다", async () => {
    const { x, jobs, first, second } = await pair();
    for (const [scope, siteName, otherSite, mine, other] of [
      [first, west, east, "구름", "바다"], [second, east, west, "바다", "구름"],
    ] as const) {
      const res = await x.post("standard-exports", { ...scope, siteName });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const job = jobs.at(-1);
      expect(job?.op).toBe("xlsx.make");
      const spec = job?.args?.spec as { sheets: unknown[] };
      expect(JSON.stringify(spec.sheets[0])).toContain(siteName);
      expect(JSON.stringify(spec)).toContain(mine + "낙하");
      const { fileName } = res.body.download as { fileName: string };
      expect(fileName).toContain(mine + "정기평가");
      expect(fileName).toMatch(/\.xlsx$/);
      for (const marker of [other, otherSite]) expect(JSON.stringify([spec, fileName])).not.toContain(marker);
    }
  });

  it("S15 다른 사업장의 회차로 엑셀을 만들 수 없다", async () => {
    const { x, b, first, jobs } = await pair();
    const res = await x.post("standard-exports", { ...b, cycleId: first.cycleId, siteName: east });
    expect([403, 404]).toContain(res.status);
    expect(res.body).not.toHaveProperty("download");
    expect(jobs.filter(job => job.op === "xlsx.make")).toHaveLength(0);
  });

  it("S16 B 회차에 남아 있는 A 이름으로 엑셀을 발행하지 않는다", async () => {
    const { x, second, jobs } = await pair();
    const res = await x.post("standard-exports", { ...second, siteName: west });
    if (res.status >= 400 && res.status < 500) {
      expect(res.body).not.toHaveProperty("download");
      expect(jobs.some(job => job.op === "xlsx.make")).toBe(false);
      return;
    }
    expect(res.status).toBe(201);
    const spec = jobs.find(job => job.op === "xlsx.make")?.args?.spec as { sheets: unknown[] };
    expect(JSON.stringify(spec.sheets[0])).toContain(east);
    const { fileName } = res.body.download as { fileName: string };
    expect(fileName).toContain("바다정기평가");
    expect(JSON.stringify([spec, fileName])).not.toMatch(/서부공장|구름/);
  });
});

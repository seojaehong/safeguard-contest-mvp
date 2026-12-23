import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createSupabaseAdminClient: vi.fn(),
  ensureWorkspaceContext: vi.fn(),
  getWorkspaceUser: vi.fn()
}));

vi.mock("@/lib/supabase-admin", () => ({
  createSupabaseAdminClient: mocks.createSupabaseAdminClient,
  ensureWorkspaceContext: mocks.ensureWorkspaceContext,
  getWorkspaceUser: mocks.getWorkspaceUser
}));

import { PROCESSING_AGREEMENT_VERSION } from "@/lib/processing-agreement";

type WorkerBinding = {
  external_key: string;
  site_id: string | null;
};

type QueryResult<T> = {
  data: T;
  error: { message: string } | null;
};

function workerRequest(): NextRequest {
  return new NextRequest("http://localhost/api/workers", {
    method: "POST",
    headers: {
      authorization: "Bearer test-token",
      "content-type": "application/json"
    },
    body: JSON.stringify({
      scenario: { companyName: "테스트 사업장", siteName: "서울 현장" },
      workers: [{ id: "worker-1", displayName: "작업자 1", role: "작업자" }]
    })
  });
}

function fakeClient(options: {
  agreed?: boolean;
  signedVersion?: string;
  ownerId?: string;
  agreementError?: boolean;
  list?: QueryResult<WorkerBinding[]>;
  lookup?: QueryResult<WorkerBinding[]>;
  upsert?: QueryResult<Array<{ id: string; external_key: string }>>;
} = {}) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let upserted: unknown = null;
  let agreed = options.agreed ?? true;
  let matchesVersion = false;
  const agreement = {
    select() { return agreement; },
    order() { return agreement; },
    eq(...args: unknown[]) { calls.push({ method: "agreement.eq", args }); return agreement; },
    in(key: string, versions: string[]) {
      calls.push({ method: "agreement.in", args: [key, versions] });
      matchesVersion = versions.includes(options.signedVersion ?? PROCESSING_AGREEMENT_VERSION);
      return agreement;
    },
    limit() { return agreement; },
    async maybeSingle() {
      return { data: agreed && matchesVersion ? { id: "signature", version: options.signedVersion ?? PROCESSING_AGREEMENT_VERSION } : null, error: options.agreementError ? { message: "offline" } : null };
    },
    async insert(row: unknown) {
      calls.push({ method: "agreement.insert", args: [row] });
      agreed = true;
      return { error: null };
    }
  };
  const organizations = {
    select() { return organizations; },
    eq() { return organizations; },
    order() { return organizations; },
    limit() { return organizations; },
    async maybeSingle() { return { data: { id: "org-1", owner_id: options.ownerId ?? "user-1" }, error: null }; }
  };

  const listQuery = {
    select(...args: unknown[]) { calls.push({ method: "select", args }); return listQuery; },
    eq(...args: unknown[]) { calls.push({ method: "eq", args }); return listQuery; },
    in: async (...args: unknown[]) => {
      calls.push({ method: "in", args });
      return options.lookup ?? { data: [], error: null };
    },
    order: async (...args: unknown[]) => {
      calls.push({ method: "order", args });
      return options.list ?? { data: [], error: null };
    }
  };

  return {
    client: {
      from(table: string) {
        if (table === "processing_agreements") return agreement;
        if (table === "organizations") return organizations;
        if (table !== "workers") throw new Error(`Unexpected table ${table}`);
        return {
          select: listQuery.select,
          upsert(payload: unknown, ...args: unknown[]) {
            upserted = payload;
            calls.push({ method: "upsert", args });
            return {
              select: async (...selectArgs: unknown[]) => {
                calls.push({ method: "upsert.select", args: selectArgs });
                return options.upsert ?? {
                  data: [{ id: "worker-db-1", external_key: "worker-1" }],
                  error: null
                };
              }
            };
          }
        };
      }
    },
    calls: () => calls,
    upserted: () => upserted
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getWorkspaceUser.mockResolvedValue({ id: "user-1", email: "owner@example.com" });
  mocks.ensureWorkspaceContext.mockResolvedValue({ organizationId: "org-1", siteId: "site-1" });
});

describe("worker route site boundary", () => {
  it("lets an uninvited ledger owner agree only for the selected owned organization", async () => {
    const fake = fakeClient({ agreed: false });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    mocks.getWorkspaceUser.mockImplementation(async (_client, _headers, allowMember) =>
      allowMember ? { id: "user-1", email: null } : null);
    const agreement = await import("@/app/api/processing-agreement/route");
    const url = "http://localhost/api/processing-agreement";
    const sign = (organizationId: string) => agreement.POST(new NextRequest(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ signerRole: "대표자", version: PROCESSING_AGREEMENT_VERSION, organizationId })
    }));
    expect((await agreement.GET(new NextRequest(url + "?organizationId=org-1"))).status).toBe(200);
    expect((await sign("org-2")).status).toBe(403);
    expect((await sign("org-1")).status).toBe(200);
    expect(fake.calls().filter(c => c.method === "agreement.insert")).toHaveLength(1);
    expect(mocks.ensureWorkspaceContext).not.toHaveBeenCalled();
  });

  function signRequest(signerRole = "대표자", version = PROCESSING_AGREEMENT_VERSION) {
    return new NextRequest("http://localhost/api/processing-agreement", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ signerRole, version })
    });
  }

  it("keeps the previously signed roster open in both the preflight and worker write", async () => {
    const fake = fakeClient({ signedVersion: "2026-12-24" });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const workers = await import("@/app/api/workers/route");
    const agreement = await import("@/app/api/processing-agreement/route");
    const status = await agreement.GET(new NextRequest("http://localhost/api/processing-agreement"));
    expect(fake.calls().filter(c => c.method === "agreement.in")).toHaveLength(1);
    // The roster stays open, but the reply says the revised annex is not signed yet.
    expect.soft(await status.json()).toEqual({ ok: true, agreed: true, version: PROCESSING_AGREEMENT_VERSION, signedVersion: "2026-12-24" });
    expect((await workers.POST(workerRequest())).status).toBe(200);
    expect(fake.upserted()).not.toBeNull();
    expect(fake.calls().some(c => c.method === "agreement.insert")).toBe(false);
  });

  it("blocks worker writes until the owner signs for this organization and version", async () => {
    const fake = fakeClient({ agreed: false });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const workers = await import("@/app/api/workers/route");
    const agreement = await import("@/app/api/processing-agreement/route");
    const status = () => agreement.GET(new NextRequest("http://localhost/api/processing-agreement"));
    expect(await (await status()).json()).toEqual({ ok: true, agreed: false, version: PROCESSING_AGREEMENT_VERSION, signedVersion: null });
    const blocked = await workers.POST(workerRequest());
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ code: "processing_agreement_required" });
    expect(fake.upserted()).toBeNull();
    expect(fake.calls().slice(-2)).toEqual([
      { method: "agreement.eq", args: ["organization_id", "org-1"] },
      { method: "agreement.in", args: ["version", [PROCESSING_AGREEMENT_VERSION, "2026-12-24"]] }
    ]);
    expect((await agreement.POST(signRequest("위탁계약 권한을 받은 사람"))).status).toBe(200);
    expect(fake.calls()).toContainEqual({ method: "agreement.insert", args: [{
      organization_id: "org-1", user_id: "user-1", version: PROCESSING_AGREEMENT_VERSION, signer_role: "위탁계약 권한을 받은 사람"
    }] });
    expect(await (await status()).json()).toMatchObject({ agreed: true, signedVersion: PROCESSING_AGREEMENT_VERSION });
    expect((await workers.POST(workerRequest())).status).toBe(200);
    expect(fake.upserted()).not.toBeNull();
  });

  it("refuses a non-owner even when the workspace context resolves", async () => {
    const fake = fakeClient({ ownerId: "someone-else" });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/processing-agreement/route");
    expect((await POST(signRequest())).status).toBe(403);
    expect(fake.calls()).toEqual([]);
  });

  it("rejects an invalid role or obsolete version before writing", async () => {
    const fake = fakeClient();
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/processing-agreement/route");
    expect((await POST(signRequest("작업자"))).status).toBe(400);
    expect((await POST(signRequest("대표자", "2026-12-16"))).status).toBe(400);
    expect(fake.calls()).toEqual([]);
  });

  it("keeps workers unchanged when the agreement lookup fails", async () => {
    const fake = fakeClient({ agreementError: true });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/workers/route");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect((await POST(workerRequest())).status).toBe(500);
      expect(fake.upserted()).toBeNull();
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("scopes worker history to the resolved organization and site", async () => {
    const fake = fakeClient({ agreed: false, list: { data: [], error: null } });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { GET } = await import("@/app/api/workers/route");

    const response = await GET(new NextRequest("http://localhost/api/workers?siteName=서울%20현장", {
      headers: { authorization: "Bearer test-token" }
    }));

    expect(response.status).toBe(200);
    expect(fake.calls().some((call) => call.method === "agreement.eq")).toBe(false);
    expect(fake.calls()).toEqual(expect.arrayContaining([
      { method: "eq", args: ["organization_id", "org-1"] },
      { method: "eq", args: ["site_id", "site-1"] }
    ]));
  });

  it.each([
    ["another site", "site-2"],
    ["legacy unscoped storage", null]
  ])("rejects implicit worker transfer from %s", async (_label, siteId) => {
    const fake = fakeClient({
      lookup: { data: [{ external_key: "worker-1", site_id: siteId }], error: null }
    });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/workers/route");

    const response = await POST(workerRequest());
    const body = await response.json() as { code?: string; workerKeys?: string[] };

    expect(response.status).toBe(409);
    expect(body).toMatchObject({
      code: "WORKER_SITE_TRANSFER_REQUIRED",
      workerKeys: ["worker-1"]
    });
    expect(fake.upserted()).toBeNull();
  });

  it("fails closed when existing worker bindings cannot be checked", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = fakeClient({
      lookup: { data: [], error: { message: "lookup failed" } }
    });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/workers/route");

    const response = await POST(workerRequest());

    expect(response.status).toBe(500);
    expect(fake.upserted()).toBeNull();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("preserves same-site worker updates", async () => {
    const fake = fakeClient({
      lookup: { data: [{ external_key: "worker-1", site_id: "site-1" }], error: null }
    });
    mocks.createSupabaseAdminClient.mockReturnValue(fake.client);
    const { POST } = await import("@/app/api/workers/route");

    const response = await POST(workerRequest());

    expect(response.status).toBe(200);
    expect(fake.calls()).toEqual(expect.arrayContaining([
      { method: "eq", args: ["organization_id", "org-1"] },
      { method: "in", args: ["external_key", ["worker-1"]] }
    ]));
    expect(fake.upserted()).toEqual([
      expect.objectContaining({
        organization_id: "org-1",
        site_id: "site-1",
        external_key: "worker-1"
      })
    ]);
  });
});

it("includes worker participation in the signed annex and requires the revised version", async () => {
  const { readFileSync } = await import("node:fs");
  const terms = readFileSync("app/terms/page.tsx", "utf8");
  const annex = terms.slice(terms.indexOf('id="annex"'));
  expect(annex).toContain("근로자 참여 기록(이름·작업·제보 내용·조치 및 확인 이력)");
  expect(PROCESSING_AGREEMENT_VERSION).not.toBe("2026-12-24");
});

import { describe, expect, it } from "vitest";
import {
  LedgerScopeError,
  assertLedgerScope,
  assertRowsInScope,
  type LedgerScopeReader
} from "@/lib/risk-v0/ledger-scope";

// 합성 조직 2개 — 실제 조직이 아니다.
const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const MISSING = "00000000-0000-4000-8000-00000000ffff";

const reader: LedgerScopeReader = {
  async organizationOwner(id) {
    if (id === ORG_A) return { ownerId: USER_A };
    if (id === ORG_B) return { ownerId: USER_B };
    return null;
  },
  async siteOrganization(id) {
    if (id === SITE_A) return { organizationId: ORG_A };
    if (id === SITE_B) return { organizationId: ORG_B };
    return null;
  }
};

async function codeOf(promise: Promise<void>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof LedgerScopeError) return `${error.status}:${error.code}`;
    throw error;
  }
}

describe("assertLedgerScope — service_role 경로의 조직 확인", () => {
  it("자기 조직·자기 사업장은 통과", async () => {
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: ORG_A, siteId: SITE_A }))).toBe("OK");
  });

  it("다른 조직은 403(교차 조직)", async () => {
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: ORG_B, siteId: SITE_B }))).toBe("403:NOT_ORG_OWNER");
  });

  it("자기 조직 id 에 남의 사업장을 붙이면 403", async () => {
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: ORG_A, siteId: SITE_B }))).toBe("403:SITE_OTHER_ORG");
  });

  it("없는 조직·사업장은 404, uuid 아닌 값은 400(이름으로 찾지 않는다)", async () => {
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: MISSING, siteId: SITE_A }))).toBe("404:ORG_NOT_FOUND");
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: ORG_A, siteId: MISSING }))).toBe("404:SITE_NOT_FOUND");
    expect(await codeOf(assertLedgerScope(reader, { userId: USER_A, organizationId: ORG_A, siteId: "합성 사업장" }))).toBe("400:BAD_ID");
  });

  it("소유자 없는 조직은 아무도 통과하지 못한다", async () => {
    const ownerless: LedgerScopeReader = { ...reader, organizationOwner: async () => ({ ownerId: null }) };
    expect(await codeOf(assertLedgerScope(ownerless, { userId: USER_A, organizationId: ORG_A, siteId: SITE_A }))).toBe("403:NOT_ORG_OWNER");
  });
});

describe("assertRowsInScope", () => {
  it("범위 밖 행이 하나라도 있으면 403", () => {
    const scope = { organizationId: ORG_A, siteId: SITE_A };
    expect(() => assertRowsInScope([{ organization_id: ORG_A, site_id: SITE_A }], scope)).not.toThrow();
    expect(() =>
      assertRowsInScope([{ organization_id: ORG_A, site_id: SITE_A }, { organization_id: ORG_A, site_id: SITE_B }], scope)
    ).toThrow(LedgerScopeError);
  });
});

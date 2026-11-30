// 원장(ra_ 표) 쓰기·읽기 전 조직·사업장 확인 — service_role 경로용 두 번째 겹(FR-11).
// service_role 키는 RLS 를 우회한다. 그래서 앱이 요청마다 「이 사용자가 이 조직의 소유자인가, 이 사업장이 그 조직의 것인가」를
// id 로 다시 확인한다. 사업장은 이름으로 찾지 않고 자동으로 만들지 않는다. DB 쪽 겹은 013 의 복합 FK·RLS 다.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";

export type LedgerScope = { userId: string; organizationId: string; siteId: string };

/** 조회만 하는 최소 접근자. 없으면 null. */
export type LedgerScopeReader = {
  organizationOwner(organizationId: string): Promise<{ ownerId: string | null } | null>;
  siteOrganization(siteId: string): Promise<{ organizationId: string } | null>;
};

export type LedgerScopeErrorCode = "BAD_ID" | "ORG_NOT_FOUND" | "NOT_ORG_OWNER" | "SITE_NOT_FOUND" | "SITE_OTHER_ORG" | "ROW_OUT_OF_SCOPE";

export class LedgerScopeError extends Error {
  readonly code: LedgerScopeErrorCode;
  readonly status: 400 | 403 | 404;
  constructor(code: LedgerScopeErrorCode, status: 400 | 403 | 404, message: string) {
    super(message);
    this.name = "LedgerScopeError";
    this.code = code;
    this.status = status;
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** 조직 소유자이고 사업장이 그 조직의 것일 때만 통과한다. 아니면 LedgerScopeError(403/404). */
export async function assertLedgerScope(reader: LedgerScopeReader, scope: LedgerScope): Promise<void> {
  for (const [name, value] of Object.entries(scope)) {
    if (!UUID_PATTERN.test(value)) throw new LedgerScopeError("BAD_ID", 400, `${name} 가 uuid 가 아니다`);
  }
  const org = await reader.organizationOwner(scope.organizationId);
  if (!org) throw new LedgerScopeError("ORG_NOT_FOUND", 404, "조직이 없다");
  if (org.ownerId === null || org.ownerId !== scope.userId) {
    throw new LedgerScopeError("NOT_ORG_OWNER", 403, "이 조직의 소유자가 아니다");
  }
  const site = await reader.siteOrganization(scope.siteId);
  if (!site) throw new LedgerScopeError("SITE_NOT_FOUND", 404, "사업장이 없다");
  if (site.organizationId !== scope.organizationId) {
    throw new LedgerScopeError("SITE_OTHER_ORG", 403, "다른 조직의 사업장이다");
  }
}

/** 쓰려는 행이 모두 확인된 범위(조직·사업장) 안인지 본다. 하나라도 벗어나면 403. */
export function assertRowsInScope(
  rows: readonly { organization_id: string; site_id: string }[],
  scope: Pick<LedgerScope, "organizationId" | "siteId">
): void {
  rows.forEach((row, index) => {
    if (row.organization_id !== scope.organizationId || row.site_id !== scope.siteId) {
      throw new LedgerScopeError("ROW_OUT_OF_SCOPE", 403, `${index}번째 행이 확인된 조직·사업장 밖이다`);
    }
  });
}

/** Supabase(service_role) 클라이언트로 만든 접근자. id 로만 찾는다. */
export function supabaseLedgerScopeReader(client: SupabaseClient<WorkspaceDatabase>): LedgerScopeReader {
  return {
    async organizationOwner(organizationId) {
      const { data, error } = await client.from("organizations").select("owner_id").eq("id", organizationId).maybeSingle();
      if (error) throw new Error(`조직 조회 실패: ${error.message}`);
      return data ? { ownerId: data.owner_id } : null;
    },
    async siteOrganization(siteId) {
      const { data, error } = await client.from("sites").select("organization_id").eq("id", siteId).maybeSingle();
      if (error) throw new Error(`사업장 조회 실패: ${error.message}`);
      return data ? { organizationId: data.organization_id } : null;
    }
  };
}

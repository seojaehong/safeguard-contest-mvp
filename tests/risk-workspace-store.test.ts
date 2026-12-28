import { expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseLedgerStore } from "@/lib/risk-v0/ledger-store";

const scope = { organizationId: "org", siteId: "site" };
function client(rows: Record<string, unknown[]>, errors: Record<string, { code: string; message: string }> = {}) {
  const read: string[] = [];
  const from = (table: string) => ({ select: () => ({ eq: (column: string, value: string) => ({ limit: async () => {
    expect([column, value]).toEqual(["site_id", "site"]);
    read.push(table);
    return errors[table] ? { data: null, error: errors[table] } : { data: rows[table] ?? [], error: null };
  } }) }) });
  return { read, store: supabaseLedgerStore({ from } as unknown as SupabaseClient) };
}

it("사업장에 이어진 평가표와 다른 기록을 모두 확인한다", async () => {
  const empty = client({});
  expect(await empty.store.siteInUse(scope)).toBeNull();
  expect(empty.read).toEqual(expect.arrayContaining(["ra_cycles", "ra_hazards", "ra_source_files", "workers", "mcp_tokens", "workpacks"]));
  expect(await client({ ra_cycles: [{}] }).store.siteInUse(scope)).toBe("cycle");
  expect(await client({ mcp_tokens: [{}] }).store.siteInUse(scope)).toBe("record");
});

it("이 환경에 없는 표는 넘어가고 읽기 실패는 삭제로 이어지지 않는다", async () => {
  expect(await client({}, { workpacks: { code: "PGRST205", message: "없는 표" } }).store.siteInUse(scope)).toBeNull();
  await expect(client({}, { workpacks: { code: "57014", message: "시간 초과" } }).store.siteInUse(scope)).rejects.toThrow();
});

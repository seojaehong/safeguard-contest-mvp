import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Text checks only. Apply the file to a disposable local PostgreSQL to exercise it.
const sql = readFileSync("supabase/migrations/030_worker_report_sessions_anonymous_kinds.sql", "utf8")
  .replace(/\r\n/gu, "\n").replace(/--[^\n]*/gu, "");

it("keeps participation sessions hashed, tied to an open link and closed to browser roles", () => {
  const table = /create table public\.ra_report_sessions \(([\s\S]*?)\n\);/u.exec(sql)?.[1] ?? "";
  expect(table).toContain("session_hash text not null unique check (session_hash ~ '^[0-9a-f]{64}$')");
  expect(table).toContain("expires_at timestamptz not null");
  expect(table).toMatch(/foreign key \(organization_id, site_id, link_id\)\s+references public\.ra_report_links \(organization_id, site_id, id\)/u);
  expect(sql).toMatch(/before insert on public\.ra_report_sessions\s+for each row execute function public\.ra_require_open_report_link\(\)/u);
  expect(sql).toContain("alter table public.ra_report_sessions enable row level security");
  expect(sql).toContain("revoke all on public.ra_report_sessions from public, anon, authenticated");
  expect(sql).toContain("grant select, insert, delete on public.ra_report_sessions to service_role");
  expect(sql).not.toMatch(/create policy[^;]*ra_report_sessions/u);
  expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\b(?:anon|authenticated|public)\b/u);
});

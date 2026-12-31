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
  expect(sql).toContain("revoke all on public.ra_report_sessions from public, anon, authenticated, service_role;");
  expect(sql).toContain("grant select, insert, delete on public.ra_report_sessions to service_role");
  expect(sql).not.toMatch(/create policy[^;]*ra_report_sessions/u);
  expect(sql).not.toMatch(/grant[^;]*\bto\b[^;]*\b(?:anon|authenticated|public)\b/u);
});

it("stores an anonymous report without a name and a named report with one", () => {
  const change = /alter table public\.ra_worker_reports([^;]*);/u.exec(sql)?.[1] ?? "";
  expect(change).toContain("add column anonymous boolean not null default false");
  expect(change).toContain("alter column worker_name drop not null");
  expect(change).toContain("drop constraint ra_worker_reports_worker_name_check");
  expect(change.replace(/\s+/gu, " ")).toContain("add constraint ra_worker_reports_worker_name_check check ( case when anonymous then worker_name is null "
    + "else worker_name is not null and length(btrim(worker_name)) between 1 and 50 end)");
  // Migration 029 belongs to the first slice and its confirmation function is not redefined here.
  expect(sql).not.toMatch(/create (?:or replace )?function/u);
  expect(sql).not.toMatch(/grant[^;]*ra_worker_reports/u);
});

it("allows hazard, near-miss and suggestion reports", () => {
  const change = /alter table public\.ra_worker_reports([^;]*);/u.exec(sql)?.[1] ?? "";
  expect(change).toContain("drop constraint ra_worker_reports_report_kind_check");
  expect(change).toContain("add constraint ra_worker_reports_report_kind_check check (report_kind in ('hazard', 'near_miss', 'suggestion'))");
});

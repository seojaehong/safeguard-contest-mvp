-- Run with psql -X -v ON_ERROR_STOP=1 -f in autocommit mode. Each index
-- build must be a separate top-level statement, outside a transaction.
-- Requires pg_trgm installed in extensions or public (Supabase).
set search_path = pg_catalog, extensions, public;

create index concurrently if not exists idx_safety_reference_items_title_trgm
  on public.safety_reference_items using gin (title gin_trgm_ops);
create index concurrently if not exists idx_safety_reference_items_summary_trgm
  on public.safety_reference_items using gin (summary gin_trgm_ops);
create index concurrently if not exists idx_safety_reference_items_body_trgm
  on public.safety_reference_items using gin (body gin_trgm_ops);

reset search_path;
-- Check all three definitions and indisvalid after an interrupted build.
-- IF NOT EXISTS skips invalid indexes too. Drop the invalid one before retry.
-- Rollback, one statement at a time, also outside a transaction:
-- drop index concurrently if exists public.idx_safety_reference_items_body_trgm;
-- drop index concurrently if exists public.idx_safety_reference_items_summary_trgm;
-- drop index concurrently if exists public.idx_safety_reference_items_title_trgm;

-- Worker hazard reports, second slice. Apply separately after review, after 029.
begin;

-- The participation token stays out of URLs. A browser trades it once, in a request body,
-- for a short session. Only the session's hash is stored and it never outlives its link.
create table public.ra_report_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  link_id uuid not null,
  session_hash text not null unique check (session_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  foreign key (organization_id, site_id, link_id)
    references public.ra_report_links (organization_id, site_id, id)
);
create index ra_report_sessions_link on public.ra_report_sessions (link_id, expires_at);
-- Serialise session issue with revocation, like a new report.
create trigger ra_report_session_open_link before insert on public.ra_report_sessions
  for each row execute function public.ra_require_open_report_link();

-- No policy: only the server's service role reads or writes sessions.
alter table public.ra_report_sessions enable row level security;
revoke all on public.ra_report_sessions from public, anon, authenticated, service_role;
grant select, insert, delete on public.ra_report_sessions to service_role;

-- A worker may hide the name. Such a report stores no name at all.
-- A report is a hazard, a near miss or a suggestion.
alter table public.ra_worker_reports
  add column anonymous boolean not null default false,
  alter column worker_name drop not null,
  drop constraint ra_worker_reports_worker_name_check,
  add constraint ra_worker_reports_worker_name_check check (
    case when anonymous then worker_name is null
    else worker_name is not null and length(btrim(worker_name)) between 1 and 50 end),
  drop constraint ra_worker_reports_report_kind_check,
  add constraint ra_worker_reports_report_kind_check check (report_kind in ('hazard', 'near_miss', 'suggestion'));

commit;

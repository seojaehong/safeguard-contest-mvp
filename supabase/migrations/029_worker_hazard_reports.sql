-- Worker hazard reports. Apply separately after review.
begin;

create table public.ra_report_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  foreign key (organization_id, site_id) references public.sites (organization_id, id),
  unique (organization_id, site_id, id)
);

create table public.ra_worker_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  link_id uuid not null,
  request_id uuid not null,
  receipt_hash text not null unique check (receipt_hash ~ '^[0-9a-f]{64}$'),
  worker_name text not null check (length(btrim(worker_name)) between 1 and 50),
  task_key text not null,
  task_label text not null check (btrim(task_label) <> ''),
  report_kind text not null check (report_kind = 'hazard'),
  description text not null check (length(btrim(description)) between 1 and 500),
  status text not null default 'received' check (status in
    ('received', 'accepted', 'dismissed', 'action_done', 'worker_confirmed', 'still_dangerous')),
  decline_reason text,
  measure text,
  due_on date,
  public_result text,
  cycle_id uuid,
  assessment_id uuid unique,
  action_id uuid unique,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  action_done_at timestamptz,
  worker_confirmed_at timestamptz,
  unique (link_id, request_id),
  unique (organization_id, site_id, id),
  foreign key (organization_id, site_id, link_id) references public.ra_report_links (organization_id, site_id, id),
  foreign key (organization_id, site_id, cycle_id, assessment_id)
    references public.ra_assessments (organization_id, site_id, cycle_id, id),
  foreign key (organization_id, site_id, cycle_id, action_id)
    references public.ra_actions (organization_id, site_id, cycle_id, id),
  check (status <> 'dismissed' or nullif(btrim(decline_reason), '') is not null),
  check ((status not in ('received','dismissed')) = (accepted_at is not null)),
  check (accepted_at is null or (cycle_id is not null and assessment_id is not null and action_id is not null
    and due_on is not null and length(btrim(coalesce(measure, ''))) between 1 and 1000)),
  check ((status in ('action_done','worker_confirmed','still_dangerous')) = (action_done_at is not null)),
  check (action_done_at is null or length(btrim(coalesce(public_result, ''))) between 1 and 500),
  check ((status = 'worker_confirmed') = (worker_confirmed_at is not null)),
  check (created_at <= accepted_at and accepted_at <= action_done_at and action_done_at <= worker_confirmed_at)
);
create index ra_worker_reports_site on public.ra_worker_reports (organization_id, site_id, created_at desc);

-- A unique event reserves the IDs for retryable writes. No identity data is copied.
create unique index ra_participation_scope_id on public.ra_participation (organization_id, site_id, cycle_id, id);
create table public.ra_worker_report_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  report_id uuid not null,
  event_kind text not null check (event_kind in
    ('received','accepted','dismissed','action_done','worker_confirmed','still_dangerous')),
  occurred_at timestamptz not null,
  actor_user_id uuid,
  cycle_id uuid,
  assessment_id uuid,
  action_id uuid,
  participation_id uuid unique,
  measure text,
  due_on date,
  public_result text,
  unique (report_id, event_kind),
  foreign key (organization_id, site_id, report_id)
    references public.ra_worker_reports (organization_id, site_id, id),
  foreign key (organization_id, site_id, cycle_id)
    references public.ra_cycles (organization_id, site_id, id),
  foreign key (organization_id, site_id, cycle_id, participation_id)
    references public.ra_participation (organization_id, site_id, cycle_id, id)
);

-- Serialise public writes with revocation, including confirmation of an old report.
create function public.ra_require_open_report_link() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.ra_report_links l where l.id = new.link_id
    and l.organization_id = new.organization_id and l.site_id = new.site_id
    and l.revoked_at is null and l.expires_at > clock_timestamp() for share) then
    raise exception using errcode = 'RA006', message = 'Inactive report link';
  end if;
  return new;
end;
$$;
create trigger ra_worker_report_open_link before insert on public.ra_worker_reports
  for each row execute function public.ra_require_open_report_link();
create trigger ra_worker_confirm_open_link before update of worker_confirmed_at on public.ra_worker_reports
  for each row execute function public.ra_require_open_report_link();

-- Keep the link open against concurrent revocation and serialize retries per report.
-- The final UPDATE's trigger checks expiry again. Never compensate with DELETE (RA002).
create function public.ra_confirm_worker_report(p_link_id uuid, p_report_id uuid, p_receipt_hash text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  link public.ra_report_links%rowtype;
  report public.ra_worker_reports%rowtype;
  event_id uuid;
  confirmed_at timestamptz;
begin
  select * into link from public.ra_report_links
    where id = p_link_id for share;
  if not found or link.revoked_at is not null or link.expires_at <= clock_timestamp() then
    raise exception using errcode = 'RA006', message = 'Inactive report link';
  end if;

  select * into report from public.ra_worker_reports
    where id = p_report_id and link_id = link.id and receipt_hash = p_receipt_hash
      and organization_id = link.organization_id and site_id = link.site_id
    for update;
  if not found or link.expires_at <= clock_timestamp() then
    raise exception using errcode = 'RA006', message = 'Unavailable report';
  end if;
  if report.status = 'worker_confirmed' then
    return report.id;
  end if;
  if report.status <> 'action_done' or report.cycle_id is null then
    raise exception using errcode = 'RA007', message = 'Report not ready for confirmation';
  end if;

  confirmed_at := clock_timestamp();
  insert into public.ra_worker_report_events
    (organization_id, site_id, cycle_id, report_id, event_kind, occurred_at)
    values (report.organization_id, report.site_id, report.cycle_id, report.id, 'worker_confirmed', confirmed_at)
    returning id into strict event_id;
  insert into public.ra_participation
    (id, organization_id, site_id, cycle_id, stage, method, method_detail, participant_count, participant_roles, held_at)
    values (event_id, report.organization_id, report.site_id, report.cycle_id,
      'post_control_check', 'other', '제보자 조치 결과 확인', 1, '작업자', confirmed_at);
  update public.ra_worker_report_events set participation_id = event_id
    where id = event_id and report_id = report.id
    returning participation_id into strict event_id;
  update public.ra_worker_reports set status = 'worker_confirmed', worker_confirmed_at = confirmed_at
    where id = report.id and status = 'action_done'
    returning * into strict report;
  return report.id;
end;
$$;
revoke all on function public.ra_confirm_worker_report(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ra_confirm_worker_report(uuid, uuid, text) to service_role;

alter table public.ra_report_links enable row level security;
alter table public.ra_worker_reports enable row level security;
alter table public.ra_worker_report_events enable row level security;

create policy ra_report_links_owner on public.ra_report_links for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_worker_reports_owner on public.ra_worker_reports for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_worker_report_events_owner on public.ra_worker_report_events for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));

revoke all on public.ra_report_links, public.ra_worker_reports, public.ra_worker_report_events from public, anon, authenticated;
grant select, insert, update on public.ra_report_links, public.ra_worker_reports, public.ra_worker_report_events to service_role;
grant select, insert, update on public.ra_report_links to authenticated;
grant select on public.ra_worker_reports, public.ra_worker_report_events to authenticated;
revoke execute on function public.ra_require_open_report_link() from public, anon, authenticated;

commit;

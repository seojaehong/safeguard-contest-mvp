-- Keep link summaries separate from the append-only records of confirmed cycles.
create table public.ra_share_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  timing text not null check (timing in ('before','after')),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  status text not null default 'active' check (status in ('active','revoked')),
  content jsonb not null check (content->>'timing' = timing and
    (timing <> 'before' or coalesce(btrim(content->>'scheduleText'), '') <> '')),
  agreement_version text not null default '2026-12-24' check (agreement_version = '2026-12-24'),
  revision integer not null default 0,
  sharing jsonb,
  participation jsonb,
  foreign key (organization_id, site_id, cycle_id) references public.ra_cycles(organization_id, site_id, id),
  foreign key (organization_id, agreement_version) references public.processing_agreements(organization_id, version),
  unique (organization_id, site_id, cycle_id, id)
);

create table public.ra_share_acks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  link_id uuid not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 20),
  hazard_note text check (char_length(hazard_note) <= 300),
  new_or_changed boolean not null default false,
  acked_at timestamptz not null default now(),
  candidate boolean not null default false check (not candidate or hazard_note is not null),
  foreign key (organization_id, site_id, cycle_id, link_id)
    references public.ra_share_links(organization_id, site_id, cycle_id, id)
);
create index ra_share_acks_cycle on public.ra_share_acks (organization_id, site_id, cycle_id, acked_at, id);
create index ra_share_acks_link on public.ra_share_acks (link_id, acked_at, id);

alter table public.ra_share_links enable row level security;
alter table public.ra_share_acks enable row level security;
revoke all on public.ra_share_links, public.ra_share_acks from public, anon, authenticated;
grant select, insert (organization_id, site_id, cycle_id, timing, content), update (status)
  on public.ra_share_links to authenticated;
grant select on public.ra_share_acks to authenticated;
grant all on public.ra_share_links, public.ra_share_acks to service_role;

create policy ra_share_link_owner on public.ra_share_links for all to authenticated
  using (exists (select 1 from public.organizations o where o.id = ra_share_links.organization_id and o.owner_id = auth.uid()))
  with check (exists (select 1 from public.organizations o where o.id = ra_share_links.organization_id and o.owner_id = auth.uid())
    and exists (select 1 from public.processing_agreements a where a.organization_id = ra_share_links.organization_id and a.version = '2026-12-24'));

create policy ra_share_ack_owner on public.ra_share_acks for select to authenticated
  using (exists (select 1 from public.organizations o where o.id = ra_share_acks.organization_id and o.owner_id = auth.uid()));

-- Serialize concurrent acknowledgements. A revision mismatch means recompute and retry.
create function public.ra_ack_share_link(
  p_token text, p_revision integer, p_ack jsonb, p_sharing jsonb, p_participation jsonb
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  link public.ra_share_links;
begin
  update public.ra_share_links set revision = revision + 1, sharing = p_sharing, participation = p_participation
    where token = p_token and revision = p_revision and status = 'active' and expires_at > clock_timestamp()
    returning * into link;
  if not found then return false; end if;
  insert into public.ra_share_acks (organization_id, site_id, cycle_id, link_id, display_name, hazard_note, new_or_changed, acked_at)
    values (link.organization_id, link.site_id, link.cycle_id, link.id, p_ack->>'displayName', p_ack->>'hazardNote',
      (p_ack->>'newOrChanged')::boolean, (p_ack->>'ackedAt')::timestamptz);
  return true;
end;
$$;
revoke all on function public.ra_ack_share_link(text, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ra_ack_share_link(text, integer, jsonb, jsonb, jsonb) to service_role;

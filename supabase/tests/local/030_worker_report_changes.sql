-- Run only on disposable local PostgreSQL after migrations through 030.
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/local/030_worker_report_changes.sql
begin;

do $test$
declare
  org uuid; site uuid; link uuid; closed uuid;
  reports constant text := 'insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, '
    || 'anonymous, worker_name, report_kind, task_key, task_label, description) '
    || 'values ($1, $2, $3, gen_random_uuid(), encode(sha256(gen_random_uuid()::text::bytea), ''hex''), $4, $5, $6, ''task'', ''Task'', ''Hazard'')';
  sessions constant text := 'insert into ra_report_sessions (organization_id, site_id, link_id, session_hash, expires_at) '
    || 'values ($1, $2, $3, $4, now() + interval ''1 hour'')';
begin
  if has_table_privilege('anon', 'public.ra_report_sessions', 'select,insert,update,delete')
    or has_table_privilege('authenticated', 'public.ra_report_sessions', 'select,insert,update,delete')
    or not has_table_privilege('service_role', 'public.ra_report_sessions', 'select')
    or not has_table_privilege('service_role', 'public.ra_report_sessions', 'insert')
    or not has_table_privilege('service_role', 'public.ra_report_sessions', 'delete')
    or has_table_privilege('service_role', 'public.ra_report_sessions', 'update')
    or not (select relrowsecurity from pg_class where oid = 'public.ra_report_sessions'::regclass)
    or exists (select from pg_policies where schemaname = 'public' and tablename = 'ra_report_sessions') then
    raise exception 'Invalid session grants';
  end if;
  insert into organizations (name) values ('RA030') returning id into org;
  insert into sites (organization_id, name) values (org, 'RA030') returning id into site;
  insert into ra_report_links (organization_id, site_id, token_hash, created_by, expires_at)
    values (org, site, repeat('a', 64), gen_random_uuid(), now() + interval '1 day') returning id into link;
  insert into ra_report_links (organization_id, site_id, token_hash, created_by, expires_at, revoked_at)
    values (org, site, repeat('b', 64), gen_random_uuid(), now() + interval '1 day', now()) returning id into closed;

  -- A session is stored only as a hash and only for an open link.
  execute sessions using org, site, link, repeat('c', 64);
  begin
    execute sessions using org, site, link, 'ps_' || repeat('c', 64);
    raise exception 'Stored a session that is not a hash';
  exception when check_violation then null;
  end;
  begin
    execute sessions using org, site, closed, repeat('d', 64);
    raise exception 'Opened a session on a revoked link';
  exception when sqlstate 'RA006' then null;
  end;

  -- A named report keeps a name, an anonymous one has none, and both take the three kinds.
  execute reports using org, site, link, false, 'Fixture', 'hazard';
  execute reports using org, site, link, true, null::text, 'near_miss';
  execute reports using org, site, link, false, 'Fixture', 'suggestion';
  begin
    execute reports using org, site, link, true, 'Fixture', 'hazard';
    raise exception 'Stored a name on an anonymous report';
  exception when check_violation then null;
  end;
  begin
    execute reports using org, site, link, false, null::text, 'hazard';
    raise exception 'Stored a named report without a name';
  exception when check_violation then null;
  end;
  begin
    execute reports using org, site, link, false, '  ', 'hazard';
    raise exception 'Stored a blank name';
  exception when check_violation then null;
  end;
  begin
    execute reports using org, site, link, false, 'Fixture', 'incident';
    raise exception 'Stored an unknown kind';
  exception when check_violation then null;
  end;
  if (select count(*) from ra_worker_reports where link_id = link) <> 3
    or (select count(*) from ra_worker_reports where link_id = link and anonymous and worker_name is null) <> 1
    or (select count(*) from ra_report_sessions where link_id in (link, closed)) <> 1 then
    raise exception 'Unexpected rows';
  end if;
end;
$test$;

rollback;

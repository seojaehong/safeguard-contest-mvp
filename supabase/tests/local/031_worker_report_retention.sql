-- Run only on disposable local PostgreSQL after migrations through 031.
begin;

do $test$
declare
  org uuid; site uuid; link uuid; report uuid;
  item record;
begin
  if has_function_privilege('anon', 'public.ra_purge_dismissed_worker_reports()', 'execute')
    or has_function_privilege('authenticated', 'public.ra_purge_dismissed_worker_reports()', 'execute')
    or not has_function_privilege('service_role', 'public.ra_purge_dismissed_worker_reports()', 'execute') then
    raise exception 'Invalid retention grants';
  end if;
  insert into organizations (name) values ('RA031') returning id into org;
  insert into sites (organization_id, name) values (org, 'RA031') returning id into site;
  insert into ra_report_links (organization_id, site_id, token_hash, created_by, expires_at)
    values (org, site, repeat('a', 64), gen_random_uuid(), now() + interval '1 day') returning id into link;

  for item in select * from (values
    ('expired', 'dismissed', interval '1 year', interval '2 years'),
    ('recent', 'dismissed', interval '364 days', interval '2 years'),
    ('no-event', 'dismissed', null, interval '366 days'),
    ('waiting', 'received', null, interval '3 years')
  ) as t(label, status, decided, created) loop
    insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, worker_name, report_kind,
        task_key, task_label, description, status, decline_reason, created_at)
      values (org, site, link, gen_random_uuid(), encode(sha256(item.label::bytea), 'hex'), 'Fixture', 'hazard',
        'task', 'Task', item.label, item.status, case item.status when 'dismissed' then 'Reason' end, now() - item.created)
      returning id into report;
    insert into ra_worker_report_events (organization_id, site_id, report_id, event_kind, occurred_at)
      values (org, site, report, 'received', now() - item.created);
    if item.decided is not null then
      insert into ra_worker_report_events (organization_id, site_id, report_id, event_kind, occurred_at)
        values (org, site, report, 'dismissed', now() - item.decided);
    end if;
  end loop;

  set local role service_role;
  if public.ra_purge_dismissed_worker_reports() <> 2 or public.ra_purge_dismissed_worker_reports() <> 0 then
    raise exception 'Unexpected purge count';
  end if;
  reset role;
  if (select string_agg(description, ',' order by description) from ra_worker_reports where link_id = link) <> 'recent,waiting'
    or (select count(*) from ra_worker_report_events where site_id = site) <> 3 then
    raise exception 'Unexpected rows';
  end if;
end;
$test$;

rollback;

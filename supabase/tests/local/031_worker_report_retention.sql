-- Run only on disposable local PostgreSQL after migrations through 031.
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/local/031_worker_report_retention.sql
begin;

do $test$
declare
  org uuid; site uuid; link uuid; report uuid; cycle uuid; hazard uuid; assessment uuid; action uuid;
  actor constant uuid := gen_random_uuid();
  receipt constant text := repeat('b', 64);
  fn text; item record; before bigint; due constant date := current_date + 7;
begin
  foreach fn in array array['public.ra_purge_worker_reports()',
    'public.ra_accept_worker_report(uuid,uuid,uuid,uuid,uuid,text,text,date,uuid,text,jsonb)',
    'public.ra_complete_worker_report(uuid,uuid,uuid,uuid,uuid,text)', 'public.ra_dismiss_worker_report(uuid,uuid,uuid,uuid,text)', 'public.ra_reject_worker_report_result(uuid,uuid,text)'] loop
    if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute')
      or not has_function_privilege('service_role', fn, 'execute') then raise exception 'Invalid grants on %', fn; end if;
  end loop;
  foreach fn in array array['public.ra_report_links', 'public.ra_worker_reports', 'public.ra_worker_report_events'] loop
    if has_table_privilege('authenticated', fn, 'select,insert,update,delete') then raise exception 'Open table %', fn; end if;
  end loop;

  insert into organizations (name) values ('RA031') returning id into org;
  insert into sites (organization_id, name) values (org, 'RA031') returning id into site;
  insert into ra_report_links (organization_id, site_id, token_hash, created_by, expires_at)
    values (org, site, repeat('a', 64), actor, now() + interval '1 day') returning id into link;

  -- Dismissal: complete or absent, repeatable, never after an accept has started.
  insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, worker_name, report_kind, task_key, task_label, description)
    values (org, site, link, gen_random_uuid(), receipt, 'Fixture', 'hazard', 'task', 'Task', 'dismissed-now') returning id into report;
  begin
    perform ra_dismiss_worker_report(gen_random_uuid(), site, report, actor, 'Reason');
    raise exception 'Expected tenant guard';
  exception when sqlstate 'RA006' then null; end;
  begin
    perform ra_dismiss_worker_report(org, site, report, actor, ' ');
    raise exception 'Expected reason check';
  exception when check_violation then null; end;
  if exists (select from ra_worker_report_events where report_id = report) then raise exception 'Partial dismissal'; end if;
  perform ra_dismiss_worker_report(org, site, report, actor, 'Reason');
  perform ra_dismiss_worker_report(org, site, report, actor, 'Reason');
  if (select count(*) from ra_worker_report_events where report_id = report and actor_user_id = actor) <> 1 then raise exception 'Bad dismissal'; end if;
  begin
    perform ra_dismiss_worker_report(org, site, report, actor, 'Other');
    raise exception 'Expected decided guard';
  exception when sqlstate 'RA007' then null; end;
  -- Accept: the row, action, participation, event and status arrive together or not at all.
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org, site, 'accept', 'regular') returning id into cycle;
  begin
    perform ra_accept_worker_report(org, site, report, cycle, actor, null, 'Measure', due, null, '', '{}');
    raise exception 'Expected dismissed guard';
  exception when sqlstate 'RA007' then null; end;
  insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, worker_name, report_kind, task_key, task_label, description, created_at)
    values (org, site, link, gen_random_uuid(), repeat('c', 64), 'Fixture', 'hazard', 'task', 'Task', 'accepted', clock_timestamp() + interval '5 seconds') returning id into report;
  begin
    perform ra_accept_worker_report(org, site, report, gen_random_uuid(), actor, null, 'Measure', due, null, '', '{}');
    raise exception 'Expected cycle guard';
  exception when sqlstate 'RA006' then null; end;
  begin
    perform ra_accept_worker_report(org, site, report, cycle, actor, null, repeat('m', 1001), due, null, '', '{}');
    raise exception 'Expected measure check';
  exception when check_violation then null; end;
  if exists (select from ra_assessments where cycle_id = cycle) or exists (select from ra_participation where cycle_id = cycle)
    or exists (select from ra_actions where cycle_id = cycle) then raise exception 'Partial acceptance'; end if;
  perform ra_accept_worker_report(org, site, report, cycle, actor, 'Reworded', 'Measure', due, null, 'Method', '{"extra":{}}');
  perform ra_accept_worker_report(org, site, report, cycle, actor, 'Reworded', 'Measure', due, null, 'Method', '{"extra":{}}');
  if (select count(*) from ra_worker_reports r join ra_assessments a on a.id = r.assessment_id join ra_actions t on t.id = r.action_id
      join ra_worker_report_events e on e.report_id = r.id and e.event_kind = 'accepted' and e.actor_user_id = actor
      join ra_participation p on p.id = e.participation_id and p.held_at = r.created_at
      where r.id = report and r.status = 'accepted' and a.hazard_text = 'Reworded' and a.method = 'Method' and a.cycle_id = cycle
        and t.due_on = due and t.assessment_id = a.id) <> 1
    or (select count(*) from ra_assessments where cycle_id = cycle) <> 1 then raise exception 'Bad acceptance'; end if;
  begin
    perform ra_accept_worker_report(org, site, report, cycle, actor, 'Other', 'Measure', due, null, 'Method', '{}');
    raise exception 'Expected wording guard';
  exception when sqlstate 'RA007' then null; end;
  begin
    perform ra_dismiss_worker_report(org, site, report, actor, 'Reason');
    raise exception 'Expected accepted guard';
  exception when sqlstate 'RA007' then null; end;

  -- Result: closes the action once, never while it is on hold, and still works after the cycle is confirmed.
  select action_id, assessment_id into action, assessment from ra_worker_reports where id = report;
  insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status) values (org, site, cycle, action, 'planned', 'on_hold');
  begin
    perform ra_complete_worker_report(org, site, report, cycle, actor, 'Done');
    raise exception 'Expected hold guard';
  exception when sqlstate 'RA007' then null; end;
  insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status, evidence_refs) values
    (org, site, cycle, action, 'on_hold', 'in_progress', '[]'), (org, site, cycle, action, 'in_progress', 'evidence_submitted', '["First"]'),
    (org, site, cycle, action, 'evidence_submitted', 'redo', '[]');
  insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id) values (org, site, 'H-accept', cycle) returning id into hazard;
  update ra_assessments set hazard_id = hazard where id = assessment;
  update ra_cycles set status = 'confirmed', measures_completed_on = current_date where id = cycle;
  select count(*) into before from ra_action_events where action_id = action;
  perform ra_complete_worker_report(org, site, report, cycle, actor, 'Done');
  perform ra_complete_worker_report(org, site, report, cycle, actor, 'Done');
  if (select count(*) from ra_action_events where action_id = action) <> before + 2
    or (select evidence_refs from ra_actions where id = action and status = 'evidence_submitted') is distinct from '["First", "Done"]'::jsonb
    or (select count(*) from ra_worker_report_events where report_id = report and event_kind = 'action_done') <> 1
    then raise exception 'Bad result'; end if;
  begin
    perform ra_complete_worker_report(org, site, report, cycle, actor, 'Other');
    raise exception 'Expected finished guard';
  exception when sqlstate 'RA007' then null; end;
  insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, worker_name, report_kind, task_key, task_label, description)
    values (org, site, link, gen_random_uuid(), repeat('d', 64), 'Fixture', 'hazard', 'task', 'Task', 'late') returning id into report;
  begin
    perform ra_accept_worker_report(org, site, report, cycle, actor, null, 'Measure', due, null, '', '{}');
    raise exception 'Expected confirmed guard';
  exception when sqlstate 'RA001' then null; end;

  -- Retention. A dismissed report counts from the decision, an assessed one from its cycle.
  for item in select * from (values
    ('dismissed-expired', interval '1 year'), ('dismissed-recent', interval '364 days'), ('waiting-expired', null), ('waiting-recent', null)
  ) as t(label, decided) loop
    insert into ra_worker_reports (organization_id, site_id, link_id, request_id, receipt_hash, worker_name, report_kind,
        task_key, task_label, description, status, decline_reason, created_at)
      values (org, site, link, gen_random_uuid(), encode(sha256(item.label::bytea), 'hex'), 'Fixture', 'hazard', 'task', 'Task', item.label,
        case when item.decided is null then 'received' else 'dismissed' end, case when item.decided is not null then 'Reason' end,
        now() - case when item.label = 'waiting-recent' then interval '2 years' else interval '4 years' end)
      returning id into report;
    insert into ra_worker_report_events (organization_id, site_id, report_id, event_kind, occurred_at)
      values (org, site, report, 'received', now() - interval '4 years');
    if item.decided is not null then
      insert into ra_worker_report_events (organization_id, site_id, report_id, event_kind, occurred_at)
        values (org, site, report, 'dismissed', now() - item.decided);
    end if;
  end loop;
  for item in select * from (values ('assessed-expired', 0, 4), ('assessed-last-day', 1, 4), ('assessed-recent', 0, 1), ('assessed-draft', null, 4)) as t(label, days_left, years) loop
    insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org, site, item.label, 'regular') returning id into cycle;
    insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id) values (org, site, 'H-' || item.label, cycle) returning id into hazard;
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text) values (org, site, cycle, hazard, 'Fixture') returning id into assessment;
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure) values (org, site, cycle, assessment, 'Fixture') returning id into action;
    if item.days_left is not null then
      update ra_cycles set status = 'confirmed',
        measures_completed_on = ((now() at time zone 'Asia/Seoul')::date + item.days_left - interval '3 years')::date - 1 where id = cycle;
    end if;
    insert into ra_worker_reports (organization_id, site_id, cycle_id, link_id, request_id, receipt_hash, worker_name, task_key, task_label,
        description, report_kind, assessment_id, action_id, measure, due_on, public_result, created_at, accepted_at, action_done_at, status)
      values (org, site, cycle, link, gen_random_uuid(), encode(sha256(item.label::bytea), 'hex'), 'Fixture', 'task', 'Task',
        item.label, 'hazard', assessment, action, 'Measure', current_date, 'Done', now() - make_interval(years => item.years), now() - make_interval(years => item.years), now() - make_interval(years => item.years), 'action_done') returning id into report;
  end loop;

  -- Still dangerous: needs an open link, the right receipt and a finished action. Adds no participation record.
  begin
    perform ra_reject_worker_report_result(link, report, receipt);
    raise exception 'Expected receipt guard';
  exception when sqlstate 'RA006' then null; end;
  update ra_report_links set revoked_at = now() where id = link;
  begin
    perform ra_reject_worker_report_result(link, report, encode(sha256('assessed-draft'::bytea), 'hex'));
    raise exception 'Expected revoked guard';
  exception when sqlstate 'RA006' then null; end;
  update ra_report_links set revoked_at = null where id = link;
  perform ra_reject_worker_report_result(link, report, encode(sha256('assessed-draft'::bytea), 'hex'));
  perform ra_reject_worker_report_result(link, report, encode(sha256('assessed-draft'::bytea), 'hex'));
  if (select count(*) from ra_worker_report_events where report_id = report and event_kind = 'still_dangerous') <> 1
    or exists (select from ra_participation where cycle_id = cycle) then raise exception 'Bad answer record'; end if;
  begin
    perform ra_confirm_worker_report(link, report, encode(sha256('assessed-draft'::bytea), 'hex'));
    raise exception 'Expected answered guard';
  exception when sqlstate 'RA007' then null; end;

  set local role service_role;
  if ra_purge_worker_reports() <> 3 or ra_purge_worker_reports() <> 0 then raise exception 'Unexpected purge count'; end if;
  reset role;
  if (select string_agg(description, ',' order by description) from ra_worker_reports where link_id = link)
    <> 'accepted,assessed-draft,assessed-last-day,assessed-recent,dismissed-now,dismissed-recent,late,waiting-recent' then raise exception 'Unexpected rows'; end if;
end;
$test$;

rollback;

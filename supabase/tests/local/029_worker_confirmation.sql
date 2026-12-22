-- Run only on disposable local PostgreSQL after migrations through 029.
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/local/029_worker_confirmation.sql
begin;

create function pg_temp.reject_confirmation_step() returns trigger language plpgsql as $$
begin
  if current_setting('test.confirmation_step', true) = tg_argv[0] then
    raise exception using errcode = 'Z0029', message = tg_argv[0];
  end if;
  return new;
end;
$$;
create trigger fail_reservation after insert on public.ra_worker_report_events
  for each row execute function pg_temp.reject_confirmation_step('reserve');
create trigger fail_evidence after insert on public.ra_participation
  for each row execute function pg_temp.reject_confirmation_step('evidence');
create trigger fail_link after update of participation_id on public.ra_worker_report_events
  for each row execute function pg_temp.reject_confirmation_step('link');
create trigger fail_status after update of worker_confirmed_at on public.ra_worker_reports
  for each row execute function pg_temp.reject_confirmation_step('status');

do $test$
declare
  fn constant text := 'public.ra_confirm_worker_report(uuid,uuid,text)';
  receipt constant text := repeat('b', 64);
  org uuid; site uuid; cycle uuid; hazard uuid; assessment uuid; action_id_ uuid;
  link uuid; report uuid; step text; first_time timestamptz;
begin
  if has_function_privilege('anon', fn, 'execute') or has_function_privilege('authenticated', fn, 'execute')
    or not has_function_privilege('service_role', fn, 'execute') then
    raise exception 'Invalid confirmation grants';
  end if;
  insert into organizations (name) values ('RA029') returning id into org;
  insert into sites (organization_id, name) values (org, 'RA029') returning id into site;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type)
    values (org, site, 'RA029', 'regular') returning id into cycle;
  insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id)
    values (org, site, 'H-1', cycle) returning id into hazard;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text)
    values (org, site, cycle, hazard, 'Fixture') returning id into assessment;
  insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure)
    values (org, site, cycle, assessment, 'Fixture') returning id into action_id_;
  update ra_cycles set status = 'confirmed', measures_completed_on = current_date where id = cycle;
  insert into ra_report_links (organization_id, site_id, token_hash, created_by, expires_at)
    values (org, site, repeat('a',64), gen_random_uuid(), now() + interval '1 day') returning id into link;
  insert into ra_worker_reports (organization_id, site_id, cycle_id, link_id, request_id, receipt_hash,
    worker_name, task_key, task_label, description, report_kind, assessment_id, action_id,
    measure, due_on, public_result, accepted_at, action_done_at, status)
    values (org, site, cycle, link, gen_random_uuid(), receipt, 'Fixture', 'task', 'Task', 'Hazard',
      'hazard', assessment, action_id_, 'Measure', current_date, 'Done', now(), now(), 'action_done')
    returning id into report;

  foreach step in array array['revoked','expired','receipt','reserve','evidence','link','status'] loop
    perform set_config('test.confirmation_step', step, true);
    update ra_report_links set revoked_at = case when step = 'revoked' then now() end,
      expires_at = case when step = 'expired' then now() else now() + interval '1 day' end where id = link;
    begin
      perform ra_confirm_worker_report(link, report, case when step = 'receipt' then repeat('c',64) else receipt end);
      raise exception 'Unexpected success at %', step;
    exception
      when sqlstate 'RA006' then
        if step not in ('expired','revoked','receipt') then raise; end if;
      when sqlstate 'Z0029' then
        if sqlerrm <> step then raise; end if;
    end;
    if exists (select from ra_worker_report_events where report_id = report)
      or exists (select from ra_participation where cycle_id = cycle)
      or not exists (select from ra_worker_reports where id = report and status = 'action_done' and worker_confirmed_at is null)
    then raise exception 'Partial confirmation after %', step; end if;
  end loop;

  perform set_config('test.confirmation_step', '', true);
  if ra_confirm_worker_report(link, report, receipt) is distinct from report then raise exception 'Unexpected result'; end if;
  select worker_confirmed_at into strict first_time from ra_worker_reports where id = report;
  if ra_confirm_worker_report(link, report, receipt) is distinct from report
    or (select count(*) from ra_participation where cycle_id = cycle) <> 1
    or not exists (
      select from ra_worker_reports r join ra_worker_report_events e on e.report_id = r.id
      join ra_participation p on p.id = e.participation_id and p.id = e.id
      where r.id = report and r.status = 'worker_confirmed' and e.event_kind = 'worker_confirmed'
        and p.stage = 'post_control_check' and e.occurred_at = first_time
        and r.worker_confirmed_at = first_time and p.held_at = first_time
    ) then raise exception 'Inconsistent confirmation or retry'; end if;
  begin
    delete from ra_participation where cycle_id = cycle;
    raise exception 'Expected retention guard';
  exception when sqlstate 'RA002' then
    raise notice 'RA029 confirmation passed with RA002 active';
  end;
end;
$test$;
rollback;

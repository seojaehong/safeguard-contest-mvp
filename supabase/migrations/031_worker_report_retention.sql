-- 위험 제보의 처리와 보존. 029·030 뒤, 코드 배포 앞에 적용한다.
begin;

-- 제보와 링크는 서버만 읽고 쓴다. 화면은 모두 서버 경로를 거친다(위탁 동의·30일 만료 확인).
revoke all on public.ra_report_links, public.ra_worker_reports, public.ra_worker_report_events from authenticated;

-- 수락: 평가표 행·조치·참여 기록·처리 기록·상태를 한 번에 남긴다. 중간에 끊기면 아무것도 남지 않는다.
-- 같은 내용으로 다시 부르면 그대로 끝난다. p_hazard 가 없으면 제보 문장을 쓴다.
create function public.ra_accept_worker_report(
  p_organization_id uuid, p_site_id uuid, p_report_id uuid, p_cycle_id uuid, p_actor_user_id uuid,
  p_hazard text, p_measure text, p_due_on date, p_scale_id uuid, p_method text, p_raw_values jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  report public.ra_worker_reports%rowtype;
  cycle_status text;
  row_id uuid;
  todo_id uuid;
  event_id constant uuid := gen_random_uuid();
  accepted timestamptz;
begin
  select * into report from public.ra_worker_reports
    where id = p_report_id and organization_id = p_organization_id and site_id = p_site_id for update;
  if not found then
    raise exception using errcode = 'RA006', message = 'Unavailable report';
  end if;
  if report.status <> 'received' then
    if report.cycle_id = p_cycle_id and report.measure = p_measure and report.due_on = p_due_on
      and (p_hazard is null or exists (select 1 from public.ra_assessments a
        where a.id = report.assessment_id and a.hazard_text = p_hazard)) then
      return report.id;
    end if;
    raise exception using errcode = 'RA007', message = 'Report already decided';
  end if;
  select c.status into cycle_status from public.ra_cycles c
    where c.id = p_cycle_id and c.organization_id = p_organization_id and c.site_id = p_site_id for share;
  if not found then
    raise exception using errcode = 'RA006', message = 'Unavailable cycle';
  end if;
  if cycle_status <> 'draft' then
    raise exception using errcode = 'RA001', message = 'Cycle already confirmed';
  end if;

  insert into public.ra_assessments
    (organization_id, site_id, cycle_id, scale_id, method, task, hazard_text, raw_values)
    values (p_organization_id, p_site_id, p_cycle_id, p_scale_id, p_method, report.task_label,
      coalesce(p_hazard, report.description), p_raw_values)
    returning id into strict row_id;
  insert into public.ra_actions (organization_id, site_id, cycle_id, assessment_id, measure, due_on, created_by)
    values (p_organization_id, p_site_id, p_cycle_id, row_id, p_measure, p_due_on, p_actor_user_id)
    returning id into strict todo_id;
  insert into public.ra_participation
    (id, organization_id, site_id, cycle_id, stage, method, method_detail, participant_count, participant_roles, held_at)
    values (event_id, p_organization_id, p_site_id, p_cycle_id,
      'hazard_identification', 'other', '근로자 제보', 1, '작업자', report.created_at);
  -- 접수 시각은 서버 앱이, 수락 시각은 DB 가 적는다. 두 시계가 어긋나도 순서를 지킨다.
  accepted := greatest(clock_timestamp(), report.created_at);
  insert into public.ra_worker_report_events
    (id, organization_id, site_id, cycle_id, report_id, event_kind, occurred_at, actor_user_id,
      assessment_id, action_id, participation_id, measure, due_on)
    values (event_id, p_organization_id, p_site_id, p_cycle_id, report.id, 'accepted', accepted, p_actor_user_id,
      row_id, todo_id, event_id, p_measure, p_due_on);
  update public.ra_worker_reports set status = 'accepted', cycle_id = p_cycle_id, assessment_id = row_id,
    action_id = todo_id, measure = p_measure, due_on = p_due_on, accepted_at = accepted
    where id = report.id;
  return report.id;
end;
$$;

-- 조치 완료: 조치 이력과 제보 상태를 함께 남긴다. 보류한 조치는 완료로 알리지 못한다.
create function public.ra_complete_worker_report(
  p_organization_id uuid, p_site_id uuid, p_report_id uuid, p_cycle_id uuid, p_actor_user_id uuid, p_result text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  report public.ra_worker_reports%rowtype;
  todo_status text;
  done timestamptz;
begin
  select * into report from public.ra_worker_reports
    where id = p_report_id and organization_id = p_organization_id and site_id = p_site_id for update;
  if not found then
    raise exception using errcode = 'RA006', message = 'Unavailable report';
  end if;
  if report.cycle_id = p_cycle_id and report.action_done_at is not null and report.public_result = p_result then
    return report.id;
  end if;
  if report.status <> 'accepted' or report.cycle_id is distinct from p_cycle_id then
    raise exception using errcode = 'RA007', message = 'Report not waiting for a result';
  end if;
  select a.status into strict todo_status from public.ra_actions a where a.id = report.action_id for update;
  if todo_status = 'on_hold' then
    raise exception using errcode = 'RA007', message = 'Action on hold';
  end if;
  done := greatest(clock_timestamp(), report.accepted_at);
  if todo_status in ('planned', 'redo') then
    insert into public.ra_action_events
      (organization_id, site_id, cycle_id, action_id, from_status, to_status, occurred_at, created_by)
      values (p_organization_id, p_site_id, p_cycle_id, report.action_id, todo_status, 'in_progress', done, p_actor_user_id);
    todo_status := 'in_progress';
  end if;
  if todo_status = 'in_progress' then
    insert into public.ra_action_events
      (organization_id, site_id, cycle_id, action_id, from_status, to_status, evidence_refs, occurred_at, created_by)
      values (p_organization_id, p_site_id, p_cycle_id, report.action_id, 'in_progress', 'evidence_submitted',
        jsonb_build_array(p_result), done, p_actor_user_id);
  end if;
  insert into public.ra_worker_report_events
    (organization_id, site_id, cycle_id, report_id, event_kind, occurred_at, actor_user_id, public_result)
    values (p_organization_id, p_site_id, p_cycle_id, report.id, 'action_done', done, p_actor_user_id, p_result);
  update public.ra_worker_reports set status = 'action_done', public_result = p_result, action_done_at = done
    where id = report.id;
  return report.id;
end;
$$;

-- 「반영 안 함」: 상태와 처리 기록을 함께 남긴다. 같은 사유로 다시 부르면 그대로 끝난다.
create function public.ra_dismiss_worker_report(
  p_organization_id uuid, p_site_id uuid, p_report_id uuid, p_actor_user_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  report public.ra_worker_reports%rowtype;
begin
  select * into report from public.ra_worker_reports
    where id = p_report_id and organization_id = p_organization_id and site_id = p_site_id for update;
  if not found then
    raise exception using errcode = 'RA006', message = 'Unavailable report';
  end if;
  if report.status = 'dismissed' and report.decline_reason = p_reason then
    return report.id;
  end if;
  if report.status <> 'received' then
    raise exception using errcode = 'RA007', message = 'Report already decided';
  end if;
  insert into public.ra_worker_report_events (organization_id, site_id, report_id, event_kind, occurred_at, actor_user_id)
    values (report.organization_id, report.site_id, report.id, 'dismissed', clock_timestamp(), p_actor_user_id);
  update public.ra_worker_reports set status = 'dismissed', decline_reason = p_reason where id = report.id;
  return report.id;
end;
$$;

-- 「아직 위험해요」: 확인(ra_confirm_worker_report)과 같은 순서로 링크와 제보를 붙잡는다. 참여 기록은 만들지 않는다.
create function public.ra_reject_worker_report_result(p_link_id uuid, p_report_id uuid, p_receipt_hash text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  link public.ra_report_links%rowtype;
  report public.ra_worker_reports%rowtype;
begin
  select * into link from public.ra_report_links where id = p_link_id for share;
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
  if report.status = 'still_dangerous' then
    return report.id;
  end if;
  if report.status <> 'action_done' then
    raise exception using errcode = 'RA007', message = 'Report not ready for an answer';
  end if;
  insert into public.ra_worker_report_events (organization_id, site_id, cycle_id, report_id, event_kind, occurred_at)
    values (report.organization_id, report.site_id, report.cycle_id, report.id, 'still_dangerous', clock_timestamp());
  update public.ra_worker_reports set status = 'still_dangerous' where id = report.id;
  return report.id;
end;
$$;

-- 보존(261222 결정, 처리방침 제3조). 크론 /api/risk-v0/report-retention 이 매일 부른다.
--   반영 안 함 = 그렇게 정한 날부터 1년 · 평가표에 넣은 제보 = 그 회차의 보존 기한(013 retention_until, 3년)까지.
--   처리하지 않은 제보 = 접수한 날부터 3년(261231 결정).
-- 확정하지 않은 회차에 넣은 제보는 건드리지 않는다. 처리 기록을 먼저 지운다(외래키).
create function public.ra_purge_worker_reports() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  due uuid[];
begin
  select coalesce(array_agg(r.id), '{}') into due
  from public.ra_worker_reports r
  where (r.status = 'dismissed' and exists (
      select 1 from public.ra_worker_report_events e
      where e.report_id = r.id and e.event_kind = 'dismissed' and e.occurred_at <= now() - interval '1 year'))
    or (r.status = 'received' and r.created_at <= now() - interval '3 years')
    -- 확정할 때 완료일을 지난 날짜로 적어도, 넣은 지 3년이 안 된 제보는 지우지 않는다.
    or (r.accepted_at <= now() - interval '3 years' and exists (
      select 1 from public.ra_cycles c
      where c.id = r.cycle_id and c.status <> 'draft' and c.retention_until <= (now() at time zone 'Asia/Seoul')::date));
  delete from public.ra_worker_report_events where report_id = any(due);
  delete from public.ra_worker_reports where id = any(due);
  return cardinality(due);
end;
$$;

revoke all on function public.ra_accept_worker_report(uuid, uuid, uuid, uuid, uuid, text, text, date, uuid, text, jsonb),
  public.ra_complete_worker_report(uuid, uuid, uuid, uuid, uuid, text),
  public.ra_dismiss_worker_report(uuid, uuid, uuid, uuid, text),
  public.ra_reject_worker_report_result(uuid, uuid, text), public.ra_purge_worker_reports() from public, anon, authenticated;
grant execute on function public.ra_accept_worker_report(uuid, uuid, uuid, uuid, uuid, text, text, date, uuid, text, jsonb),
  public.ra_complete_worker_report(uuid, uuid, uuid, uuid, uuid, text),
  public.ra_dismiss_worker_report(uuid, uuid, uuid, uuid, text),
  public.ra_reject_worker_report_result(uuid, uuid, text), public.ra_purge_worker_reports() to service_role;

commit;

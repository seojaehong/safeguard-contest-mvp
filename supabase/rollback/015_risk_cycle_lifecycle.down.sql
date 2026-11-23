-- 015_risk_cycle_lifecycle 되돌리기. migrations/ 밖(자동 적용 대상 아님). 014·013 되돌리기보다 먼저 돈다.
-- 가드: 확정 기록(confirm_quality·confirm_reason) 이나 이월 출처, 「보류」(on_hold) 조치·이력이 한 행이라도 있으면
--       아무것도 지우지 않고 중단한다(확정 기록·조치 이력은 법정 보존 기록의 일부다 — 보류 이력을 지워 5상태로 맞추지 않는다).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  n bigint;
begin
  select count(*) into n from public.ra_cycles where confirm_quality is not null or confirm_reason is not null;
  if n > 0 then
    raise exception using errcode = 'RA009', message = format('되돌리기 중단: ra_cycles 에 확정 기록이 있는 행 %s', n);
  end if;
  select count(*) into n from public.ra_assessments where carried_from_assessment_id is not null;
  if n > 0 then
    raise exception using errcode = 'RA009', message = format('되돌리기 중단: ra_assessments 에 이월 행 %s', n);
  end if;
  select (select count(*) from public.ra_actions where status = 'on_hold')
       + (select count(*) from public.ra_action_events where from_status = 'on_hold' or to_status = 'on_hold') into n;
  if n > 0 then
    raise exception using errcode = 'RA009', message = format('되돌리기 중단: 보류(on_hold) 조치·이력 %s', n);
  end if;
end;
$$;

-- 조치 상태 check 를 013 의 5상태로 되돌린다(이름도 013 기본 이름 그대로)
alter table ra_action_events drop constraint if exists ra_action_events_to_status_check;
alter table ra_action_events add constraint ra_action_events_to_status_check
  check (to_status in ('planned','in_progress','evidence_submitted','effect_verified','redo'));
alter table ra_action_events drop constraint if exists ra_action_events_from_status_check;
alter table ra_action_events add constraint ra_action_events_from_status_check
  check (from_status in ('planned','in_progress','evidence_submitted','effect_verified','redo'));
alter table ra_actions drop constraint if exists ra_actions_status_check;
alter table ra_actions add constraint ra_actions_status_check
  check (status in ('planned','in_progress','evidence_submitted','effect_verified','redo'));

drop trigger if exists ra_assessments_carry_check on ra_assessments;
drop function if exists ra_check_carry();
drop index if exists ra_assessments_carried_idx;
alter table ra_assessments drop constraint if exists ra_assessments_carried_fk;
alter table ra_assessments drop column if exists carried_from_assessment_id;
alter table ra_assessments drop constraint if exists ra_assessments_site_scope_uq;
alter table ra_cycles drop column if exists confirm_reason;
alter table ra_cycles drop column if exists confirm_quality;

commit;

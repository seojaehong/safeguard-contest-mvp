-- 015_risk_cycle_lifecycle 되돌리기. migrations/ 밖(자동 적용 대상 아님). 014·013 되돌리기보다 먼저 돈다.
-- 가드: 확정 기록(confirm_quality·confirm_reason) 이나 이월 출처가 한 행이라도 있으면 아무것도 지우지 않고 중단한다
--       (확정 기록은 법정 보존 기록의 일부다).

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
end;
$$;

drop trigger if exists ra_assessments_carry_check on ra_assessments;
drop function if exists ra_check_carry();
drop index if exists ra_assessments_carried_idx;
alter table ra_assessments drop constraint if exists ra_assessments_carried_fk;
alter table ra_assessments drop column if exists carried_from_assessment_id;
alter table ra_assessments drop constraint if exists ra_assessments_site_scope_uq;
alter table ra_cycles drop column if exists confirm_reason;
alter table ra_cycles drop column if exists confirm_quality;

commit;

-- 013_risk_assessment_ledger 되돌리기. migrations/ 밖에 둔다(자동 적용 대상 아님).
-- 가드: ra_ 표에 행이 하나라도 있으면 아무것도 지우지 않고 중단한다.
--   확정 회차는 법정 보존 기록이다. 행이 있는 상태의 되돌리기는 사람 결정 사항이다(런북 §6).
-- 013 이 만든 것만 지운다. 기존 표(organizations·sites 등)와 그 행은 건드리지 않는다.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  t text;
  n bigint;
begin
  foreach t in array array[
    'ra_cycles','ra_source_files','ra_scales','ra_hazards','ra_assessments',
    'ra_actions','ra_action_events','ra_participation','ra_sharing','ra_artifacts','ra_decisions'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('select count(*) from public.%I', t) into n;
      if n > 0 then
        raise exception using errcode = 'RA009',
          message = format('되돌리기 중단: %s 에 %s 행이 있다', t, n);
      end if;
    end if;
  end loop;
end;
$$;

-- 자식 → 부모 순서. 표를 지우면 그 표의 트리거·정책·색인·제약도 같이 사라진다.
drop table if exists ra_action_events;
drop table if exists ra_decisions;
drop table if exists ra_artifacts;
drop table if exists ra_sharing;
drop table if exists ra_participation;
drop table if exists ra_actions;
drop table if exists ra_assessments;
drop table if exists ra_hazards;
drop table if exists ra_scales;
drop table if exists ra_source_files;
drop table if exists ra_cycles;

drop function if exists ra_is_org_owner(uuid);
drop function if exists ra_guard_cycle();
drop function if exists ra_guard_child();
drop function if exists ra_guard_hazard();
drop function if exists ra_apply_action_event();
drop function if exists ra_block_truncate();

-- 013 이 sites 에 붙인 고유 색인. 다른 FK 가 이 색인에 기대고 있으면 drop 이 실패해 전체가 되돌려진다.
drop index if exists ra_sites_org_id_uidx;

commit;

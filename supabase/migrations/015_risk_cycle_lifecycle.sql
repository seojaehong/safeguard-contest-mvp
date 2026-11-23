-- SafeClaw 위험성평가 원장 — 회차 이월 출처·확정 기록(품질 점검 결과·사유). 2026-11-23. 운영 미적용(013·014 다음에 감독 하에).
-- 되돌리기 = supabase/rollback/015_risk_cycle_lifecycle.down.sql (014·013 되돌리기보다 먼저)
--
-- 왜
--   · 회차 이월(FR-10): 다음 회차 평가 행이 「전 확정 회차의 어느 행에서 왔는지」를 남길 칸이 013 에 없다.
--     위험요인 id(hazard_id)는 그대로 잇고, 출처 행은 carried_from_assessment_id 로 가리킨다.
--   · 확정 기록(FR-12·FR-14): 확정 때 서버가 다시 계산한 품질 점검 결과와, 필수 누락을 두고 확정한 사유를 둘 칸이 없다.
--     확정 회차는 RA001 로 고칠 수 없으므로 이 두 칸은 status 를 confirmed 로 바꾸는 그 UPDATE 에 함께 실린다.
--
-- 원칙(013 과 같다): 추가형(칸·제약·함수·트리거 추가만, 기존 칸·제약은 바꾸지 않는다) · 복합 FK · restrict ·
--   확정 회차 불변은 013 트리거가 그대로 맡는다.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ── 확정 기록 ──
alter table ra_cycles add column confirm_quality jsonb
  constraint ra_cycles_confirm_quality_ck check (confirm_quality is null or jsonb_typeof(confirm_quality) = 'object');
alter table ra_cycles add column confirm_reason text
  constraint ra_cycles_confirm_reason_ck check (confirm_reason is null or btrim(confirm_reason) <> '');

-- ── 이월 출처 ──
-- 같은 조직·사업장 안의 평가 행만 가리킬 수 있다(복합 FK). 회차는 다르다(아래 트리거).
alter table ra_assessments add constraint ra_assessments_site_scope_uq unique (organization_id, site_id, id);
alter table ra_assessments add column carried_from_assessment_id uuid;
alter table ra_assessments add constraint ra_assessments_carried_fk foreign key (organization_id, site_id, carried_from_assessment_id)
  references ra_assessments (organization_id, site_id, id) on delete restrict;
create index ra_assessments_carried_idx on ra_assessments (carried_from_assessment_id);

-- 출처 행 = 다른 회차 · 확정 회차 · 같은 위험요인 id. 오류 코드 RA006.
create or replace function ra_check_carry() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  src record;
begin
  if new.carried_from_assessment_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.carried_from_assessment_id is not distinct from old.carried_from_assessment_id
     and new.hazard_id is not distinct from old.hazard_id then
    return new;
  end if;
  select a.cycle_id, a.hazard_id, c.status into src
    from ra_assessments a join ra_cycles c on c.id = a.cycle_id
   where a.id = new.carried_from_assessment_id and a.organization_id = new.organization_id and a.site_id = new.site_id
   for share of c;
  if not found then
    return new; -- 없는 행·다른 조직·사업장의 행이면 FK 가 거부한다
  end if;
  if src.cycle_id = new.cycle_id then
    raise exception using errcode = 'RA006', message = 'ra_assessments: 같은 회차의 행에서 이월할 수 없다';
  end if;
  if src.status <> 'confirmed' then
    raise exception using errcode = 'RA006', message = 'ra_assessments: 확정된 회차의 행에서만 이월한다';
  end if;
  if new.hazard_id is distinct from src.hazard_id then
    raise exception using errcode = 'RA006', message = 'ra_assessments: 이월 행의 위험요인 id 는 출처 행과 같아야 한다';
  end if;
  return new;
end;
$$;
create trigger ra_assessments_carry_check before insert or update on ra_assessments
  for each row execute function ra_check_carry();

commit;

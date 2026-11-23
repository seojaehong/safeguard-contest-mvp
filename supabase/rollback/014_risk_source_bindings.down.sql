-- 014_risk_source_bindings 되돌리기. migrations/ 밖(자동 적용 대상 아님). 013 되돌리기보다 먼저 돈다.
-- 가드: 행이 하나라도 있으면 아무것도 지우지 않고 중단한다(확정 회차 바인딩은 보존 기록이다).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  n bigint;
begin
  if to_regclass('public.ra_source_bindings') is not null then
    select count(*) into n from public.ra_source_bindings;
    if n > 0 then
      raise exception using errcode = 'RA009', message = format('되돌리기 중단: ra_source_bindings 에 %s 행이 있다', n);
    end if;
  end if;
end;
$$;

drop table if exists ra_source_bindings;

commit;

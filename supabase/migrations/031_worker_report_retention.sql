-- 「반영 안 함」 위험 제보는 1년 뒤 지운다(261222 결정, 처리방침 제3조). 매일 크론 /api/risk-v0/report-retention 이 service role 로 부른다.
-- 평가표에 넣은 제보와 아직 처리하지 않은 제보는 건드리지 않는다. 처리 기록(event)을 먼저 지우고 제보를 지운다(외래키).
-- 기준 시각 = 반영하지 않기로 한 시각. 그 기록이 없으면(중간에 끊긴 저장) 접수 시각으로 본다.
-- 두 표를 한 트랜잭션에서 지우려고 함수로 둔다. 029·030 적용 뒤에 따로 적용한다.
begin;

create function public.ra_purge_dismissed_worker_reports() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  due uuid[];
begin
  select coalesce(array_agg(r.id), '{}') into due
  from public.ra_worker_reports r
  left join public.ra_worker_report_events e on e.report_id = r.id and e.event_kind = 'dismissed'
  where r.status = 'dismissed' and coalesce(e.occurred_at, r.created_at) <= now() - interval '1 year';
  delete from public.ra_worker_report_events where report_id = any(due);
  delete from public.ra_worker_reports where id = any(due);
  return cardinality(due);
end;
$$;
revoke all on function public.ra_purge_dismissed_worker_reports() from public, anon, authenticated;
grant execute on function public.ra_purge_dismissed_worker_reports() to service_role;

commit;

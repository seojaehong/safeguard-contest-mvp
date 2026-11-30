-- 023 위험성평가 원장 사용 측정 보존 — 원래 기록(ra_usage_events)은 30일 뒤 지우고, 개인을 알 수 없는 일별 합계만 계속 둔다(261128 결정).
-- 합계 표에 담는 것 = KST 날짜 · 이벤트 이름 · 견본 체험 여부 · 서식 종류 · 실패 이유 코드 · 퍼널 단계 이름 · 작성 시간 구간(모두 022 의 정해진 낱말)
--                    + 건수와 숫자 칸별 합·값이 있던 건수(평균 = 합 / 건수).
-- 담지 않는 것 = 사업장·계정·회차·세션 해시와 그 파생값(서로 다른 수 포함), 시각, 원 행 id.
-- 022 의 빈 칸(null)은 기본키에 둘 수 없어 '' 로 적는다.
--
-- ra_usage_rollup_and_purge(retain_days) — 매일 크론(/api/risk-v0/usage-retention)이 service role 로 부른다.
--   ① 원 행이 남아 있는 지난 날짜(KST, 오늘 제외)를 전부 다시 세어 덮어쓴다. 같은 날을 여러 번 돌려도 값이 같다(두 배가 되지 않는다).
--      어제 자정 직전에 들어온 행이 늦게 커밋돼도 다음 실행에서 다시 세어 들어간다.
--   ② KST 날짜가 (오늘 − retain_days + 1) 보다 이른 원 행을 지운다(오늘 포함 retain_days 일치만 남긴다). 날짜 단위로 통째 지워 반쯤 지운 날이 생기지 않는다
--      (반쯤 지운 날을 다시 세면 합계가 줄어든다). 크론이 04:10 KST 에 돌아 원 행은 최대 30일 4시간 남는다. 알려진 한계: occurred_at 을 과거로 직접 넣는 쓰기(현재 앱은 안 함)는 이미 지운 날의 합계를 덮어쓸 수 있다.
--      지우는 조건 안에 「그 날짜가 합계 표에 있다」를 넣어 합계 없이 지워지는 일이 구조적으로 없다. ①②는 한 트랜잭션.
--   동시 실행은 advisory lock 으로 줄 세운다.
-- 운영 적용 전(별도 승인). 적용 전 크론은 함수가 없다는 코드만 돌려준다.

create table if not exists ra_usage_daily (
  day date not null,
  event text not null,
  sample_mode boolean not null,
  form_kind text not null default '',
  reason text not null default '',
  step text not null default '',
  time_band text not null default '',
  events_count integer not null check (events_count >= 0),
  row_count_sum bigint not null default 0,
  row_count_n integer not null default 0,
  duration_ms_sum bigint not null default 0,
  duration_ms_n integer not null default 0,
  warning_count_sum bigint not null default 0,
  warning_count_n integer not null default 0,
  person_count_sum bigint not null default 0,
  person_count_n integer not null default 0,
  click_count_sum bigint not null default 0,
  click_count_n integer not null default 0,
  rolled_at timestamptz not null default now(),
  primary key (day, event, sample_mode, form_kind, reason, step, time_band)
);
alter table ra_usage_daily enable row level security;
revoke all on ra_usage_daily from anon, authenticated;

create or replace function ra_usage_rollup_and_purge(retain_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  today_kst date := (now() at time zone 'Asia/Seoul')::date;
  today_start timestamptz := (today_kst::timestamp at time zone 'Asia/Seoul');
  purge_before timestamptz;
  v_rolled_days integer := 0;
  v_daily_rows integer := 0;
  v_purged integer := 0;
begin
  if retain_days is null or retain_days < 1 then
    raise exception using errcode = '22023', message = 'ra_usage_rollup_and_purge: retain_days 는 1 이상';
  end if;
  purge_before := ((today_kst - retain_days + 1)::timestamp at time zone 'Asia/Seoul');

  perform pg_advisory_xact_lock(hashtext('ra_usage_rollup_and_purge'));

  -- ① 지난 날짜(오늘 KST 제외) 재집계 — 덮어쓰기
  with agg as (
    select
      (e.occurred_at at time zone 'Asia/Seoul')::date as day,
      e.event,
      e.sample_mode,
      coalesce(e.form_kind, '') as form_kind,
      coalesce(e.reason, '') as reason,
      coalesce(e.step, '') as step,
      coalesce(e.time_band, '') as time_band,
      count(*)::integer as events_count,
      coalesce(sum(e.row_count), 0)::bigint as row_count_sum,
      count(e.row_count)::integer as row_count_n,
      coalesce(sum(e.duration_ms), 0)::bigint as duration_ms_sum,
      count(e.duration_ms)::integer as duration_ms_n,
      coalesce(sum(e.warning_count), 0)::bigint as warning_count_sum,
      count(e.warning_count)::integer as warning_count_n,
      coalesce(sum(e.person_count), 0)::bigint as person_count_sum,
      count(e.person_count)::integer as person_count_n,
      coalesce(sum(e.click_count), 0)::bigint as click_count_sum,
      count(e.click_count)::integer as click_count_n
    from ra_usage_events e
    where e.occurred_at < today_start
    group by 1, 2, 3, 4, 5, 6, 7
  ), up as (
    insert into ra_usage_daily as d (
      day, event, sample_mode, form_kind, reason, step, time_band, events_count,
      row_count_sum, row_count_n, duration_ms_sum, duration_ms_n, warning_count_sum, warning_count_n,
      person_count_sum, person_count_n, click_count_sum, click_count_n, rolled_at
    )
    select
      day, event, sample_mode, form_kind, reason, step, time_band, events_count,
      row_count_sum, row_count_n, duration_ms_sum, duration_ms_n, warning_count_sum, warning_count_n,
      person_count_sum, person_count_n, click_count_sum, click_count_n, now()
    from agg
    on conflict (day, event, sample_mode, form_kind, reason, step, time_band) do update set
      events_count = excluded.events_count,
      row_count_sum = excluded.row_count_sum,
      row_count_n = excluded.row_count_n,
      duration_ms_sum = excluded.duration_ms_sum,
      duration_ms_n = excluded.duration_ms_n,
      warning_count_sum = excluded.warning_count_sum,
      warning_count_n = excluded.warning_count_n,
      person_count_sum = excluded.person_count_sum,
      person_count_n = excluded.person_count_n,
      click_count_sum = excluded.click_count_sum,
      click_count_n = excluded.click_count_n,
      rolled_at = excluded.rolled_at
    returning d.day
  )
  select count(distinct day)::integer, count(*)::integer into v_rolled_days, v_daily_rows from up;

  -- ② 보존 기한이 지난 날짜의 원 행 삭제 — 그 날짜가 합계 표에 있을 때만
  delete from ra_usage_events e
  where e.occurred_at < purge_before
    and e.occurred_at < today_start
    and exists (select 1 from ra_usage_daily d where d.day = (e.occurred_at at time zone 'Asia/Seoul')::date);
  get diagnostics v_purged = row_count;

  return jsonb_build_object('rolled_days', v_rolled_days, 'daily_rows', v_daily_rows, 'purged', v_purged);
end;
$$;

revoke all on function ra_usage_rollup_and_purge(integer) from public, anon, authenticated;
grant execute on function ra_usage_rollup_and_purge(integer) to service_role;

-- 되돌림(수동) — 합계 표를 지우면 이미 지워진 원 행의 통계는 되살릴 수 없다:
-- drop function if exists ra_usage_rollup_and_purge(integer);
-- drop table if exists ra_usage_daily;

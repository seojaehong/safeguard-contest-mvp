-- 022 위험성평가 원장 사용 측정 — 개인정보 없이 「올려서 쓰는가」만 센다.
-- 담는 것 = 이벤트 이름 · 사업장/계정/회차/세션 해시(서버 비밀 키 HMAC, 되돌릴 수 없음) · 서식 종류(정해진 낱말) · 행 수 · 소요 ms ·
--           경고 수 · 실패 이유 코드 · 참여/공유 인원 「수」 · 작성 시간 구간 · 퍼널 단계 이름 · 클릭 수 · 견본 체험 여부 · 시각.
-- 담지 않는 것 = 원문·셀 값·파일 이름·시트 이름·사람 이름·주민번호·연락처·사용자 id·조직/사업장/회차 id 원값·오류 메시지.
-- 쓰기는 서버(service role)만. RLS 를 켜고 정책을 두지 않아 anon·authenticated 는 읽지도 쓰지도 못한다.
-- 견본 체험(로그인 전) 행은 계정·사업장 해시 없이 익명 세션 해시만 남긴다(sample_mode = true).
-- 집계 예: 같은 cycle_hash 의 첫 quality_run 경고 수 → 마지막 경고 수 = 「점검 전 N → 재점검 M」 · account_hash 별 site_hash 수 = 계정당 사업장 수.
-- 운영 적용 전(별도 승인). 적용 전에 코드가 배포돼도 기록 실패는 조용히 넘긴다(lib/risk-v0/usage-events.ts).
create table if not exists ra_usage_events (
  id bigserial primary key,
  event text not null check (event in (
    'upload_start', 'read_ok', 'read_fail', 'quality_run', 'suggest_view', 'save', 'export', 'revisit',
    'participation', 'share', 'intent_paid_alert', 'intent_share_peer', 'time_survey',
    'landing_view', 'step_enter', 'step_leave', 'first_result'
  )),
  site_hash text check (site_hash is null or site_hash ~ '^[0-9a-f]{32}$'),
  account_hash text check (account_hash is null or account_hash ~ '^[0-9a-f]{32}$'),
  cycle_hash text check (cycle_hash is null or cycle_hash ~ '^[0-9a-f]{32}$'),
  session_hash text check (session_hash is null or session_hash ~ '^[0-9a-f]{32}$'),
  sample_mode boolean not null default false,
  form_kind text check (form_kind is null or form_kind ~ '^[a-z0-9_]{1,40}$'),
  row_count integer check (row_count is null or row_count between 0 and 100000),
  duration_ms integer check (duration_ms is null or duration_ms between 0 and 3600000),
  warning_count integer check (warning_count is null or warning_count between 0 and 100000),
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  person_count integer check (person_count is null or person_count between 0 and 100000),
  time_band text check (time_band is null or time_band in ('0_1', '1_3', '3_8', '8_plus', 'unknown')),
  step text check (step is null or step ~ '^[a-z_]{1,40}$'),
  click_count integer check (click_count is null or click_count between 0 and 10000),
  occurred_at timestamptz not null default now(),
  check (sample_mode or (site_hash is not null and account_hash is not null))
);
create index if not exists ra_usage_events_event_idx on ra_usage_events (event, occurred_at);
create index if not exists ra_usage_events_site_idx on ra_usage_events (site_hash, occurred_at);
create index if not exists ra_usage_events_account_idx on ra_usage_events (account_hash);
create index if not exists ra_usage_events_cycle_idx on ra_usage_events (cycle_hash, occurred_at) where cycle_hash is not null;
alter table ra_usage_events enable row level security;
revoke all on ra_usage_events from anon, authenticated;

-- 되돌림(수동):
-- drop table if exists ra_usage_events;

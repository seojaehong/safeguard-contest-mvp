-- 022 위험성평가 원장 사용 측정 — 개인정보 없이 「올려서 쓰는가」만 센다.
-- 담는 것 = 이벤트 이름 · 사업장 해시(서버 비밀 키 HMAC, 되돌릴 수 없음) · 서식 종류(정해진 낱말) · 행 수 · 소요 ms · 경고 수 · 실패 이유 코드 · 시각.
-- 담지 않는 것 = 원문·셀 값·파일 이름·시트 이름·사람 이름·주민번호·사용자 id·조직/사업장 id 원값·오류 메시지.
-- 쓰기는 서버(service role)만. RLS 를 켜고 정책을 두지 않아 anon·authenticated 는 읽지도 쓰지도 못한다.
-- 운영 적용 전(별도 승인). 적용 전에 코드가 배포돼도 기록 실패는 조용히 넘긴다(lib/risk-v0/usage-events.ts).
create table if not exists ra_usage_events (
  id bigserial primary key,
  event text not null check (event in (
    'upload_start', 'read_ok', 'read_fail', 'quality_run', 'suggest_view', 'save', 'export', 'revisit'
  )),
  site_hash text not null check (site_hash ~ '^[0-9a-f]{32}$'),
  form_kind text check (form_kind is null or form_kind ~ '^[a-z0-9_]{1,40}$'),
  row_count integer check (row_count is null or row_count between 0 and 100000),
  duration_ms integer check (duration_ms is null or duration_ms between 0 and 3600000),
  warning_count integer check (warning_count is null or warning_count between 0 and 100000),
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  occurred_at timestamptz not null default now()
);
create index if not exists ra_usage_events_event_idx on ra_usage_events (event, occurred_at);
create index if not exists ra_usage_events_site_idx on ra_usage_events (site_hash, occurred_at);
alter table ra_usage_events enable row level security;
revoke all on ra_usage_events from anon, authenticated;

-- 되돌림(수동):
-- drop table if exists ra_usage_events;

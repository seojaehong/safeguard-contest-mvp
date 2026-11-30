-- SafeClaw 위험성평가 원장 — 원본 서식 바인딩(ra_source_bindings). 2026-11-23. 운영 미적용(013 다음에 감독 하에).
-- 되돌리기 = supabase/rollback/014_risk_source_bindings.down.sql (013 되돌리기보다 먼저)
--
-- 왜: 013 에는 「같은 서식으로 내려받기」(FR-08)에 필요한 바인딩 — 시트·머리행·자료 영역·열 ↔ 원장 칸 전체·
--     시트 분류·행 분류 — 을 둘 칸이 없다. 행 앵커와 모든 열 원값은 ra_assessments(anchor_*·raw_values)에 있다.
--     이 표는 원본 파일 하나·시트 하나에 한 행이다.
--
-- 원칙(013 과 같다): 추가형 · (organization_id, site_id, cycle_id, source_file_id) 복합 FK · restrict ·
--   확정 회차는 수정·추가 불가('frozen') · 보존 기한 전 삭제 불가 · TRUNCATE 금지 · RLS = 조직 소유자.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table ra_source_bindings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  source_file_id uuid not null,
  sheet_name text not null check (btrim(sheet_name) <> ''),
  -- 이어진 머리행(예 {4,5})
  header_rows integer[] not null check (cardinality(header_rows) between 1 and 5),
  data_start_row integer not null check (data_start_row >= 1),
  data_end_row integer not null,
  -- 파일에 실린 위험요인 ID 열(재업로드 파일). 처음 올린 파일은 null.
  id_column text check (id_column ~ '^[A-Z]{1,3}$'),
  -- 열 전부: [{"col":"A","header":"세부 작업명","target":"field:task"}, ...] — 미바인딩 열도 'unbound' 로 남긴다
  columns jsonb not null check (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) > 0),
  -- 파일의 모든 시트 분류: [{"name":"Sheet1","status":"excluded","reason":"척도표"}, ...] (adopted·excluded·unknown)
  sheet_decisions jsonb not null check (jsonb_typeof(sheet_decisions) = 'array'),
  -- 행 분류: {"lastRow":29,"aboveHeader":[...],"header":[...],"adopted":[...],"excluded":[...],"unresolved":[...],"outside":[...]}
  row_classification jsonb not null check (jsonb_typeof(row_classification) = 'object'),
  -- 추출에 쓴 엔진(작업자 meta.engine)
  engine jsonb check (engine is null or jsonb_typeof(engine) = 'object'),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint ra_source_bindings_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_source_bindings_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_source_bindings_source_fk foreign key (organization_id, site_id, cycle_id, source_file_id)
    references ra_source_files (organization_id, site_id, cycle_id, id) on delete restrict,
  constraint ra_source_bindings_scope_uq unique (organization_id, site_id, cycle_id, id),
  constraint ra_source_bindings_sheet_uq unique (source_file_id, sheet_name),
  constraint ra_source_bindings_rows_ck check (data_end_row >= data_start_row)
);

create index ra_source_bindings_cycle_idx on ra_source_bindings (cycle_id);

create trigger ra_source_bindings_guard before insert or update or delete on ra_source_bindings
  for each row execute function ra_guard_child('frozen');
create trigger ra_source_bindings_no_truncate before truncate on ra_source_bindings
  for each statement execute function ra_block_truncate();

alter table ra_source_bindings enable row level security;
create policy ra_source_bindings_org_owner on ra_source_bindings for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));

commit;

-- SafeClaw 위험성평가 원장(ra_ 표 11개) — 2026-11-23 재설계판. 운영 미적용.
-- 운영 적용 절차 = docs/risk-v0/apply-runbook.md. 되돌리기 = supabase/rollback/013_risk_assessment_ledger.down.sql
--
-- 근거(2026-11-23 법제처 API 원문 대조)
--   · 산업안전보건법 시행규칙 제37조의2(근로자 참여: 사업장 순회 점검 + 설문조사·면담·그 밖의 방법)
--   · 같은 규칙 제37조의3(공유 내용: 실시 전 = 일정, 실시 후 = 요인·결정 결과·개선대책·이행 결과)
--   · 같은 규칙 제37조의4(기록 항목, ② 3년 보존)
--   · 사업장 위험성평가에 관한 지침(고용노동부고시 제2026-73호, 2026-11-04 전부개정)
--     제6조①(참여 단계 4종) · 제17조①(공유 방법 7종)·②(신규·변경 근로자) · 제21조①(보존 기산 = 개선대책 수립 완료 다음 날)
--
-- 원칙
--   · 추가형 — 새 표·함수·트리거와 sites 의 (organization_id, id) 고유 색인 하나만 만든다. 기존 표·칸은 바꾸지 않는다.
--   · 모든 ra_ 표 = (organization_id, site_id) → sites(organization_id, id) 복합 FK, on delete restrict.
--     ra_ 표끼리도 (organization_id, site_id[, cycle_id], id) 복합 FK 라서 다른 조직·사업장·회차 행에 연결할 수 없다.
--   · cascade 없음. 확정 회차는 수정 불가, 보존 기한 전 삭제 불가(트리거). TRUNCATE 금지.
--   · 위험요인 id = uuid(확정 때 발급). 원본 행 위치는 앵커 칸(sha256·시트·행)에 따로 둔다.
--   · 원값은 raw_values jsonb(앵커와 함께), 확정값은 칸. row_payload 같은 이중 저장은 두지 않는다.
--   · RLS = 조직 소유자(organizations.owner_id = auth.uid()) 만. 002 이후 기존 정책과 같은 기준이다.
--     service_role 은 RLS 를 우회하므로 앱(lib/risk-v0/ledger-scope.ts)에서 조직·사업장을 다시 확인한다.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create extension if not exists pgcrypto;

-- 복합 FK 의 대상. sites.id 가 이미 기본키라 값 충돌은 생길 수 없다(추가형).
create unique index if not exists ra_sites_org_id_uidx on sites (organization_id, id);

-- ───────────────────────── 회차 ─────────────────────────
create table ra_cycles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_label text not null check (btrim(cycle_label) <> ''),
  assessment_type text not null check (assessment_type in ('initial','regular','ad_hoc','continuous')),
  revision_no integer not null default 1 check (revision_no >= 1),
  previous_cycle_id uuid,
  status text not null default 'draft' check (status in ('draft','confirmed')),
  conducted_from date,
  conducted_to date,
  person_in_charge text,
  -- 개선대책 수립 완료일(고시 제21조① 기산의 앞날). 확정 때 필수.
  measures_completed_on date,
  -- 이 날부터 삭제할 수 있다 = 완료일 + 1일 + 3년(시행규칙 제37조의4②).
  retention_until date generated always as ((measures_completed_on + 1 + interval '3 years')::date) stored,
  confirmed_at timestamptz,
  confirmed_by uuid,
  confirmed_by_name text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ra_cycles_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_cycles_scope_uq unique (organization_id, site_id, id),
  constraint ra_cycles_previous_fk foreign key (organization_id, site_id, previous_cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_cycles_label_uq unique (site_id, cycle_label, revision_no),
  constraint ra_cycles_confirmed_ck check (
    status = 'draft' or (measures_completed_on is not null and confirmed_at is not null)
  ),
  constraint ra_cycles_period_ck check (conducted_to is null or conducted_from is null or conducted_to >= conducted_from)
);

-- ───────────────────────── 원본 파일 ─────────────────────────
-- 같은 파일을 여러 사업장·회차에 쓸 수 있다(FR-01). 한 회차 안에서만 한 번.
create table ra_source_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null,
  storage_path text not null,
  file_format text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  received_at timestamptz not null default now(),
  created_by uuid,
  constraint ra_source_files_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_source_files_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_source_files_scope_uq unique (organization_id, site_id, cycle_id, id),
  constraint ra_source_files_sha_uq unique (site_id, cycle_id, sha256)
);

-- ───────────────────────── 척도(회차 데이터) ─────────────────────────
-- formula 가 null 이면 미등록 척도 — 원값만 보존하고 회차 비교는 보류한다(FR-03).
create table ra_scales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  scale_key text not null check (btrim(scale_key) <> ''),
  name text not null,
  method text not null default '',
  formula text check (formula in ('product','sum','matrix')),
  -- 축 정의: [{"key":"likelihood","label":"가능성","values":[1,2,3]}, ...]
  axes jsonb not null default '[]'::jsonb check (jsonb_typeof(axes) = 'array'),
  -- 행렬표(formula = matrix): {"<축1 값>": {"<축2 값>": "<등급>"}}
  matrix jsonb check (matrix is null or jsonb_typeof(matrix) = 'object'),
  -- 구간: [{"min":1,"max":2,"grade":"낮음"}, ...]
  bands jsonb not null default '[]'::jsonb check (jsonb_typeof(bands) = 'array'),
  grade_labels text[] not null default '{}',
  -- 허용 경계: {"acceptableGrades":["낮음"]} 또는 {"maxAcceptableScore":2}
  acceptable_boundary jsonb check (acceptable_boundary is null or jsonb_typeof(acceptable_boundary) = 'object'),
  created_at timestamptz not null default now(),
  constraint ra_scales_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_scales_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_scales_scope_uq unique (organization_id, site_id, cycle_id, id),
  constraint ra_scales_key_uq unique (cycle_id, scale_key),
  constraint ra_scales_matrix_ck check (formula is distinct from 'matrix' or matrix is not null)
);

-- ───────────────────────── 위험요인(고정 id) ─────────────────────────
-- 회차 확정 때 발급한다. 다음 회차는 이 id 로 이어진다(파일에 실어 내보낸 id 로 결정적 매칭).
create table ra_hazards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  display_no text,
  issued_in_cycle_id uuid not null,
  created_at timestamptz not null default now(),
  constraint ra_hazards_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_hazards_cycle_fk foreign key (organization_id, site_id, issued_in_cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_hazards_scope_uq unique (organization_id, site_id, id),
  constraint ra_hazards_display_uq unique (site_id, display_no)
);

-- ───────────────────────── 회차별 평가 ─────────────────────────
-- 초안에서는 hazard_id 가 비어 있고 앵커로만 식별한다. 확정 트리거가 hazard_id 빈 행을 거부한다.
create table ra_assessments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  hazard_id uuid,
  scale_id uuid,
  source_file_id uuid,
  -- 원본 행 앵커(파일 sha256·시트·행). 사람이 직접 추가한 행은 셋 다 비운다.
  anchor_sha256 text check (anchor_sha256 ~ '^[0-9a-f]{64}$'),
  anchor_sheet text,
  anchor_row integer check (anchor_row >= 1),
  anchor_cell text,
  -- 원값(바인딩된 열·미바인딩 열 모두 글자 그대로). 확정값은 아래 칸.
  raw_values jsonb not null default '{}'::jsonb check (jsonb_typeof(raw_values) = 'object'),
  display_order integer,
  location text not null default '',
  process text not null default '',
  task text not null default '',
  equipment text not null default '',
  hazard_category text not null default '',
  cause text not null default '',
  accident_type text not null default '',
  hazard_text text not null check (btrim(hazard_text) <> ''),
  current_controls text not null default '',
  method text not null default '',
  acceptable text not null default 'unknown' check (acceptable in ('acceptable','unacceptable','unknown')),
  residual_raw jsonb check (residual_raw is null or jsonb_typeof(residual_raw) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ra_assessments_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_assessments_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_assessments_hazard_fk foreign key (organization_id, site_id, hazard_id)
    references ra_hazards (organization_id, site_id, id) on delete restrict,
  constraint ra_assessments_scale_fk foreign key (organization_id, site_id, cycle_id, scale_id)
    references ra_scales (organization_id, site_id, cycle_id, id) on delete restrict,
  constraint ra_assessments_source_fk foreign key (organization_id, site_id, cycle_id, source_file_id)
    references ra_source_files (organization_id, site_id, cycle_id, id) on delete restrict,
  constraint ra_assessments_scope_uq unique (organization_id, site_id, cycle_id, id),
  constraint ra_assessments_hazard_uq unique (cycle_id, hazard_id),
  constraint ra_assessments_anchor_uq unique (cycle_id, anchor_sha256, anchor_sheet, anchor_row),
  constraint ra_assessments_anchor_ck check (
    (anchor_sha256 is null and anchor_sheet is null and anchor_row is null and anchor_cell is null)
    or (anchor_sha256 is not null and anchor_sheet is not null and anchor_row is not null)
  )
);

-- ───────────────────────── 조치(1:N) ─────────────────────────
-- 상태 = 예정·진행·증빙 제출·효과 확인·재조치. 완료일 글자만으로 「효과 확인」이 되지 않는다(FR-07).
create table ra_actions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  assessment_id uuid not null,
  previous_action_id uuid,
  measure text not null check (btrim(measure) <> ''),
  control_stage text check (control_stage in ('elimination','engineering','administrative','ppe')),
  owner text not null default '',
  due_on date,
  status text not null default 'planned'
    check (status in ('planned','in_progress','evidence_submitted','effect_verified','redo')),
  started_on date,
  evidence_refs jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence_refs) = 'array'),
  effect_checked_on date,
  effect_checked_by text,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ra_actions_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_actions_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_actions_assessment_fk foreign key (organization_id, site_id, cycle_id, assessment_id)
    references ra_assessments (organization_id, site_id, cycle_id, id) on delete restrict,
  constraint ra_actions_scope_uq unique (organization_id, site_id, id),
  constraint ra_actions_cycle_scope_uq unique (organization_id, site_id, cycle_id, id),
  -- 재조치는 전 회차 조치를 가리킬 수 있다(같은 사업장 안).
  constraint ra_actions_previous_fk foreign key (organization_id, site_id, previous_action_id)
    references ra_actions (organization_id, site_id, id) on delete restrict,
  constraint ra_actions_evidence_ck check (
    status not in ('evidence_submitted','effect_verified') or jsonb_array_length(evidence_refs) > 0
  ),
  constraint ra_actions_effect_ck check (
    status <> 'effect_verified'
    or (effect_checked_on is not null and effect_checked_by is not null and btrim(effect_checked_by) <> '')
  )
);

-- ───────────────────────── 조치 상태 이력(추가만) ─────────────────────────
-- 확정 회차의 조치 상태는 이 표에 행을 추가해서만 바꾼다. 트리거(ra_apply_action_event)가 ra_actions 의
-- 현재 상태·증빙·효과 확인 칸을 갱신한다. 이력은 수정할 수 없고, 보존 기한 전에는 지울 수 없다.
create table ra_action_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  action_id uuid not null,
  from_status text not null
    check (from_status in ('planned','in_progress','evidence_submitted','effect_verified','redo')),
  to_status text not null
    check (to_status in ('planned','in_progress','evidence_submitted','effect_verified','redo')),
  -- 이번에 더하는 증빙(조치의 증빙 목록 뒤에 붙는다 — 지우는 경로는 없다)
  evidence_refs jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence_refs) = 'array'),
  checked_by text,
  checked_on date,
  occurred_at timestamptz not null default now(),
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint ra_action_events_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_action_events_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_action_events_action_fk foreign key (organization_id, site_id, cycle_id, action_id)
    references ra_actions (organization_id, site_id, cycle_id, id) on delete restrict,
  constraint ra_action_events_change_ck check (from_status <> to_status),
  constraint ra_action_events_effect_ck check (
    to_status <> 'effect_verified'
    or (checked_by is not null and btrim(checked_by) <> '' and checked_on is not null)
  )
);

-- ───────────────────────── 근로자 참여(고시 제6조) ─────────────────────────
-- stage: 제6조① 1~4호 = 유해·위험요인 파악 / 위험성 결정 / 개선대책 수립 / 이행 후 허용 수준 확인
-- method: 시행규칙 제37조의2① = 사업장 순회 점검(기본) + 1. 설문조사 2. 면담 3. 그 밖의 방법
create table ra_participation (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  stage text not null
    check (stage in ('hazard_identification','risk_determination','control_planning','post_control_check')),
  method text not null check (method in ('site_walkthrough','survey','interview','other')),
  method_detail text not null default '',
  -- 순회 점검에 참여시킬 수 없는 특별한 사정(규칙 제37조의2②)
  walkthrough_exception_reason text,
  held_at timestamptz not null,
  participant_count integer not null check (participant_count >= 0),
  participant_roles text not null default '',
  roster_ref text,
  -- null = 기록 안 함. 근로자대표 요구·참여 여부
  worker_rep_requested boolean,
  worker_rep_participated boolean,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint ra_participation_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_participation_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict
);

-- ───────────────────────── 근로자 공유(고시 제17조) ─────────────────────────
-- timing: 시행규칙 제37조의3 1호(실시 전 = 일정)·2호(실시 후 = 결과)
-- method: 제17조① 1~7호 = 안전보건교육 / 설명회 / 사업장 게시 / 문서 전달 / 작업 전 안전점검회의 등 정기 회의 /
--         전자적 방법 / 그 밖에 입증 가능한 명시적 방법
create table ra_sharing (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  timing text not null check (timing in ('before','after')),
  method text not null check (method in (
    'safety_education','briefing_session','posting','document','periodic_meeting','electronic','other_explicit'
  )),
  method_detail text not null default '',
  shared_at timestamptz not null,
  audience text not null check (btrim(audience) <> ''),
  audience_count integer check (audience_count >= 0),
  -- 제17조② 신규 채용·작업 변경 근로자 대상 공유
  for_new_or_changed_workers boolean not null default false,
  evidence_refs jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence_refs) = 'array'),
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint ra_sharing_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_sharing_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_sharing_other_ck check (method <> 'other_explicit' or btrim(method_detail) <> '')
);

-- ───────────────────────── 발행 파일 ─────────────────────────
create table ra_artifacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  kind text not null check (kind in ('workbook','meeting_pptx','meeting_pdf','signed_scan','other')),
  edition text not null check (btrim(edition) <> ''),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,
  size_bytes bigint check (size_bytes >= 0),
  template_id text,
  template_version text,
  engine_version text,
  issued_at timestamptz not null default now(),
  issued_by uuid,
  constraint ra_artifacts_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_artifacts_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_artifacts_sha_uq unique (cycle_id, sha256)
);

-- ───────────────────────── 회의 결정 ─────────────────────────
-- 결정 = 사람이 입력한 상태·확인자·근거(FR-06). 허용 여부에서 만들지 않는다.
create table ra_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  site_id uuid not null,
  cycle_id uuid not null,
  assessment_id uuid,
  meeting_kind text check (meeting_kind in ('pre','final')),
  meeting_on date,
  status text not null check (status in ('adopted','modified','deferred','rejected')),
  decision text not null default '',
  confirmed_by_name text not null check (btrim(confirmed_by_name) <> ''),
  basis text not null check (btrim(basis) <> ''),
  decided_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint ra_decisions_site_fk foreign key (organization_id, site_id)
    references sites (organization_id, id) on delete restrict,
  constraint ra_decisions_cycle_fk foreign key (organization_id, site_id, cycle_id)
    references ra_cycles (organization_id, site_id, id) on delete restrict,
  constraint ra_decisions_assessment_fk foreign key (organization_id, site_id, cycle_id, assessment_id)
    references ra_assessments (organization_id, site_id, cycle_id, id) on delete restrict
);

-- ───────────────────────── 색인 ─────────────────────────
create index ra_cycles_site_idx on ra_cycles (organization_id, site_id, cycle_label, revision_no desc);
create index ra_source_files_cycle_idx on ra_source_files (cycle_id);
create index ra_scales_cycle_idx on ra_scales (cycle_id);
create index ra_hazards_site_idx on ra_hazards (organization_id, site_id);
create index ra_assessments_cycle_idx on ra_assessments (cycle_id);
create index ra_assessments_hazard_idx on ra_assessments (hazard_id);
create index ra_actions_cycle_idx on ra_actions (cycle_id);
create index ra_actions_assessment_idx on ra_actions (assessment_id);
create index ra_participation_cycle_idx on ra_participation (cycle_id);
create index ra_sharing_cycle_idx on ra_sharing (cycle_id);
create index ra_artifacts_cycle_idx on ra_artifacts (cycle_id);
create index ra_decisions_cycle_idx on ra_decisions (cycle_id);
create index ra_action_events_action_idx on ra_action_events (action_id, occurred_at);

-- ───────────────────────── 불변·보존 트리거 ─────────────────────────
-- 오류 코드: RA001 확정 회차 수정 · RA002 보존 기한 전 삭제 · RA003 확정 조건 미충족 · RA004 TRUNCATE 금지 · RA005 조치 이력 이전 상태 불일치

create or replace function ra_guard_cycle() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception using errcode = 'RA003', message = 'ra_cycles: 회차는 초안으로만 만든다';
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if old.status = 'confirmed' then
      raise exception using errcode = 'RA001', message = format('ra_cycles %s: 확정 회차는 수정할 수 없다(새 판으로)', old.id);
    end if;
    if new.status = 'confirmed' then
      new.confirmed_at := coalesce(new.confirmed_at, now());
      if new.measures_completed_on is null then
        raise exception using errcode = 'RA003', message = 'ra_cycles: 확정에는 개선대책 수립 완료일이 필요하다';
      end if;
      if not exists (select 1 from ra_assessments a where a.cycle_id = new.id) then
        raise exception using errcode = 'RA003', message = 'ra_cycles: 평가 행이 없는 회차는 확정할 수 없다';
      end if;
      if exists (select 1 from ra_assessments a where a.cycle_id = new.id and a.hazard_id is null) then
        raise exception using errcode = 'RA003', message = 'ra_cycles: 위험요인 id 가 없는 평가 행이 있다';
      end if;
    end if;
    new.updated_at := now();
    return new;
  else -- DELETE
    if old.status = 'confirmed' and (old.retention_until is null or current_date < old.retention_until) then
      raise exception using errcode = 'RA002',
        message = format('ra_cycles %s: 보존 기한(%s) 전에는 삭제할 수 없다', old.id, old.retention_until);
    end if;
    return old;
  end if;
end;
$$;

-- 하위 표. tg_argv[0] = 'frozen'(확정 뒤 추가·수정 불가) | 'append'(확정 뒤 추가만)
--   | 'actions'(확정 뒤에는 ra_action_events 트리거 경로로만 실행 칸 수정) | 'events'(언제나 수정 불가, 추가만)
create or replace function ra_guard_child() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  mode text := tg_argv[0];
  c record;
  target uuid;
begin
  if tg_op = 'DELETE' then
    select status, retention_until into c from ra_cycles where id = old.cycle_id for share;
    if found and c.status = 'confirmed' and (c.retention_until is null or current_date < c.retention_until) then
      raise exception using errcode = 'RA002',
        message = format('%s: 확정 회차의 보존 기한(%s) 전에는 삭제할 수 없다', tg_table_name, c.retention_until);
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and new.cycle_id is distinct from old.cycle_id then
    select status into c from ra_cycles where id = old.cycle_id for share;
    if found and c.status = 'confirmed' then
      raise exception using errcode = 'RA001', message = format('%s: 확정 회차의 행은 옮길 수 없다', tg_table_name);
    end if;
  end if;

  if mode = 'events' and tg_op = 'UPDATE' then
    raise exception using errcode = 'RA001', message = 'ra_action_events: 조치 이력은 고칠 수 없다(새 행으로 추가)';
  end if;

  target := new.cycle_id;
  select status into c from ra_cycles where id = target for share;
  if not found or c.status <> 'confirmed' then
    return new; -- 초안이거나 없는 회차(없으면 FK 가 거부한다)
  end if;

  if tg_op = 'INSERT' then
    if mode = 'frozen' then
      raise exception using errcode = 'RA001', message = format('%s: 확정 회차에는 행을 추가할 수 없다', tg_table_name);
    end if;
    return new;
  end if;

  -- UPDATE on confirmed cycle
  if mode = 'actions' then
    -- 확정 회차 조치는 직접 UPDATE 불가. ra_apply_action_event 가 켠 표지 + 트리거 안(깊이 2 이상)일 때만 통과.
    if coalesce(current_setting('ra.action_event', true), '') <> 'on' or pg_trigger_depth() < 2 then
      raise exception using errcode = 'RA001',
        message = 'ra_actions: 확정 회차 조치의 상태·증빙은 ra_action_events 에 행을 추가해서만 바꾼다';
    end if;
    if (new.organization_id, new.site_id, new.cycle_id, new.assessment_id, new.previous_action_id,
        new.measure, new.control_stage, new.owner, new.due_on, new.created_by, new.created_at)
       is distinct from
       (old.organization_id, old.site_id, old.cycle_id, old.assessment_id, old.previous_action_id,
        old.measure, old.control_stage, old.owner, old.due_on, old.created_by, old.created_at) then
      raise exception using errcode = 'RA001',
        message = 'ra_actions: 확정 회차 조치는 실행 칸(상태·착수일·증빙·효과 확인·메모)만 고칠 수 있다';
    end if;
    new.updated_at := now();
    return new;
  end if;

  raise exception using errcode = 'RA001', message = format('%s: 확정 회차의 행은 수정할 수 없다', tg_table_name);
end;
$$;

create or replace function ra_block_truncate() returns trigger
language plpgsql as $$
begin
  raise exception using errcode = 'RA004', message = format('%s: TRUNCATE 금지(행 단위 보존 검사를 우회한다)', tg_table_name);
end;
$$;

create trigger ra_cycles_guard before insert or update or delete on ra_cycles
  for each row execute function ra_guard_cycle();

create trigger ra_source_files_guard before insert or update or delete on ra_source_files
  for each row execute function ra_guard_child('frozen');
create trigger ra_scales_guard before insert or update or delete on ra_scales
  for each row execute function ra_guard_child('frozen');
create trigger ra_assessments_guard before insert or update or delete on ra_assessments
  for each row execute function ra_guard_child('frozen');
create trigger ra_decisions_guard before insert or update or delete on ra_decisions
  for each row execute function ra_guard_child('frozen');
create trigger ra_participation_guard before insert or update or delete on ra_participation
  for each row execute function ra_guard_child('append');
create trigger ra_sharing_guard before insert or update or delete on ra_sharing
  for each row execute function ra_guard_child('append');
create trigger ra_artifacts_guard before insert or update or delete on ra_artifacts
  for each row execute function ra_guard_child('append');
create trigger ra_actions_guard before insert or update or delete on ra_actions
  for each row execute function ra_guard_child('actions');
create trigger ra_action_events_guard before insert or update or delete on ra_action_events
  for each row execute function ra_guard_child('events');

-- 조치 이력 한 줄 → 조치의 현재 상태 칸 갱신. 이 경로만 확정 회차 조치를 고칠 수 있다(RA005 = 이전 상태 불일치).
create or replace function ra_apply_action_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  current_status text;
begin
  select a.status into current_status from ra_actions a where a.id = new.action_id for update;
  if not found then
    raise exception using errcode = 'RA005', message = 'ra_action_events: 조치가 없다';
  end if;
  if current_status <> new.from_status then
    raise exception using errcode = 'RA005',
      message = format('ra_action_events: 이전 상태(%s)가 조치의 현재 상태(%s)와 다르다', new.from_status, current_status);
  end if;
  perform set_config('ra.action_event', 'on', true);
  update ra_actions a set
    status = new.to_status,
    started_on = case when new.to_status = 'in_progress' then coalesce(a.started_on, (new.occurred_at at time zone 'Asia/Seoul')::date) else a.started_on end,
    evidence_refs = a.evidence_refs || new.evidence_refs,
    effect_checked_on = case when new.to_status = 'effect_verified' then new.checked_on else a.effect_checked_on end,
    effect_checked_by = case when new.to_status = 'effect_verified' then new.checked_by else a.effect_checked_by end
  where a.id = new.action_id;
  perform set_config('ra.action_event', '', true);
  return null;
end;
$$;
create trigger ra_action_events_apply after insert on ra_action_events
  for each row execute function ra_apply_action_event();

-- ra_hazards 는 회차에 묶이지 않는다. 삭제는 ra_assessments 의 restrict FK 가 막는다. 발급 회차·범위는 바꾸지 않는다.
create or replace function ra_guard_hazard() returns trigger
language plpgsql as $$
begin
  if (new.organization_id, new.site_id, new.issued_in_cycle_id) is distinct from
     (old.organization_id, old.site_id, old.issued_in_cycle_id) then
    raise exception using errcode = 'RA001', message = 'ra_hazards: 발급 회차·조직·사업장은 바꿀 수 없다';
  end if;
  return new;
end;
$$;
create trigger ra_hazards_guard before update on ra_hazards
  for each row execute function ra_guard_hazard();

create trigger ra_cycles_no_truncate before truncate on ra_cycles for each statement execute function ra_block_truncate();
create trigger ra_source_files_no_truncate before truncate on ra_source_files for each statement execute function ra_block_truncate();
create trigger ra_scales_no_truncate before truncate on ra_scales for each statement execute function ra_block_truncate();
create trigger ra_hazards_no_truncate before truncate on ra_hazards for each statement execute function ra_block_truncate();
create trigger ra_assessments_no_truncate before truncate on ra_assessments for each statement execute function ra_block_truncate();
create trigger ra_actions_no_truncate before truncate on ra_actions for each statement execute function ra_block_truncate();
create trigger ra_participation_no_truncate before truncate on ra_participation for each statement execute function ra_block_truncate();
create trigger ra_sharing_no_truncate before truncate on ra_sharing for each statement execute function ra_block_truncate();
create trigger ra_artifacts_no_truncate before truncate on ra_artifacts for each statement execute function ra_block_truncate();
create trigger ra_decisions_no_truncate before truncate on ra_decisions for each statement execute function ra_block_truncate();
create trigger ra_action_events_no_truncate before truncate on ra_action_events for each statement execute function ra_block_truncate();

-- ───────────────────────── RLS ─────────────────────────
create or replace function ra_is_org_owner(org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from organizations o where o.id = org and o.owner_id = auth.uid());
$$;

alter table ra_cycles enable row level security;
alter table ra_source_files enable row level security;
alter table ra_scales enable row level security;
alter table ra_hazards enable row level security;
alter table ra_assessments enable row level security;
alter table ra_actions enable row level security;
alter table ra_participation enable row level security;
alter table ra_sharing enable row level security;
alter table ra_artifacts enable row level security;
alter table ra_decisions enable row level security;
alter table ra_action_events enable row level security;

create policy ra_cycles_org_owner on ra_cycles for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_source_files_org_owner on ra_source_files for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_scales_org_owner on ra_scales for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_hazards_org_owner on ra_hazards for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_assessments_org_owner on ra_assessments for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_actions_org_owner on ra_actions for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_participation_org_owner on ra_participation for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_sharing_org_owner on ra_sharing for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_artifacts_org_owner on ra_artifacts for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_decisions_org_owner on ra_decisions for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));
create policy ra_action_events_org_owner on ra_action_events for all to authenticated
  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));

commit;

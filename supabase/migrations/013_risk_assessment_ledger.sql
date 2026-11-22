-- SafeClaw 위험성평가 원장 v0 (ra_ 표 6개).
-- 초안 파일만 둔다. 운영 DB 적용은 사람 검토 뒤에 한다(이 파일은 적용되지 않았다).
--
-- 원칙
--   · 접두사 ra_ — 공용 DB 의 documents·cases 등과 이름이 겹치지 않게 한다.
--   · 새 표만 만든다. 기존 표는 바꾸거나 지우지 않는다.
--   · RLS 는 켜고 정책은 두지 않는다(007 과 같은 닫힌 기본값 = service_role 전용).
--     조직·사업장별 정책 설계는 사람 검토 대상이다.
--   · 척도는 바꾸지 않는다 — 평가 원값은 raw jsonb 에 글자 그대로, 척도는 scale_id 로 남긴다.
--     허용 여부(acceptable)는 사람이 정하며 기본값은 'unknown' 이다.
--   · 조직·사업장 칸은 010_commercial_operations.sql 모양을 따른다.
--   · lib/commercial-required-tables.ts 목록에는 넣지 않는다(미적용 표로 운영 준비 점검이 깨진다).

create extension if not exists pgcrypto;

-- 가져온 원천 파일(고객 엑셀 등). 같은 조직에서 같은 파일(sha256)은 한 번만 둔다.
create table if not exists ra_source_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  site_id uuid references sites(id) on delete set null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null,
  storage_path text not null,
  file_format text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, sha256)
);

-- 위험요인. id 는 회차를 넘어 이어지는 고정 uuid, display_no 는 사람이 읽는 표시번호.
create table if not exists ra_hazards (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  display_no text not null,
  title text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (site_id, display_no)
);

-- 평가 회차의 revision. 확정(confirmed) 뒤 고치면 새 revision 을 만든다.
create table if not exists ra_assessment_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  cycle text not null,
  revision_no integer not null check (revision_no >= 1),
  status text not null default 'draft' check (status in ('draft','confirmed')),
  basis_at timestamptz not null,
  template_version text not null,
  engine_version text,
  previous_revision_id uuid references ra_assessment_revisions(id) on delete set null,
  source_document_id uuid references ra_source_documents(id) on delete set null,
  confirmed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (site_id, cycle, revision_no)
);

-- revision 안의 위험요인별 평가 한 줄. 척도 원값은 raw 에 그대로 둔다.
create table if not exists ra_hazard_assessments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references ra_assessment_revisions(id) on delete cascade,
  hazard_id uuid not null references ra_hazards(id) on delete cascade,
  method text not null,
  scale_id text not null,
  acceptable text not null default 'unknown' check (acceptable in ('acceptable','unacceptable','unknown')),
  raw jsonb not null default '{}'::jsonb,
  source_anchor jsonb,
  row_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (revision_id, hazard_id)
);

-- 회의(회의 전 공유·회의 후 확정). snapshot 은 k-labor make_meeting_pptx 에 넘긴 입력.
create table if not exists ra_meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  site_id uuid not null references sites(id) on delete cascade,
  revision_id uuid references ra_assessment_revisions(id) on delete set null,
  kind text not null check (kind in ('pre','final')),
  meeting_date date,
  snapshot jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- 회의에서 정한 결정(위험요인별).
create table if not exists ra_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  meeting_id uuid not null references ra_meetings(id) on delete cascade,
  hazard_id uuid references ra_hazards(id) on delete set null,
  decision text not null,
  reason text not null default '',
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_ra_source_documents_org on ra_source_documents(organization_id, created_at desc);
create index if not exists idx_ra_hazards_site on ra_hazards(site_id);
create index if not exists idx_ra_assessment_revisions_site on ra_assessment_revisions(site_id, cycle, revision_no desc);
create index if not exists idx_ra_hazard_assessments_hazard on ra_hazard_assessments(hazard_id);
create index if not exists idx_ra_meetings_revision on ra_meetings(revision_id);
create index if not exists idx_ra_decisions_meeting on ra_decisions(meeting_id);

alter table ra_source_documents enable row level security;
alter table ra_hazards enable row level security;
alter table ra_assessment_revisions enable row level security;
alter table ra_hazard_assessments enable row level security;
alter table ra_meetings enable row level security;
alter table ra_decisions enable row level security;
-- 정책 없음 = service_role 전용. 조직·사업장 정책은 사람 검토 뒤 별도 마이그레이션으로 둔다.

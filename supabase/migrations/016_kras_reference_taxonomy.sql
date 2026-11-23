-- 016 KRAS 기준 분류표(업종·공정·표준 유해위험요인·기인물·고위험 사례) + 우리 SIF 매핑
-- 원천: 안전보건공단 산업안전포털 KRAS 조회 화면(261124 수집, 조회 API 만 사용).
-- 용도: 내부 가공 기준(사용자 화면에 공단 문구를 그대로 내지 않는다). anon·authenticated 정책 없음 = service role 전용.
-- 기존 표(safety_reference_items·ra_*)는 건드리지 않는다. 되돌림 = 파일 끝 주석의 drop 문.

create table if not exists kras_snapshots (
  id text primary key,
  source text not null,
  collected_at timestamptz not null,
  counts jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now()
);

-- 일반 업종: 산재업종 대·중·소분류 + 단위작업(표준산업분류 대응). 같은 단위작업이 표준산업분류별로 여러 행이고 단위작업 코드가 없는 행도 있어 대리키.
create table if not exists kras_industries (
  id bigserial primary key,
  sclsf_cd text not null,
  lclsf_nm text,
  mclsf_nm text,
  sclsf_nm text not null,
  unit_cd text,
  unit_nm text,
  std_induty_lclas_nm text,
  std_induty_mlsfc_nm text,
  std_induty_nm text,
  snapshot_id text not null references kras_snapshots(id),
  unique nulls not distinct (sclsf_cd, unit_cd, std_induty_nm)
);
create index if not exists kras_industries_sclsf_idx on kras_industries (sclsf_cd);

-- 건설: 공종 → 단위작업
create table if not exists kras_construction_types (
  cd text primary key,
  name text not null,
  snapshot_id text not null references kras_snapshots(id)
);
create table if not exists kras_construction_units (
  cd text primary key,
  type_cd text not null references kras_construction_types(cd),
  name text not null,
  snapshot_id text not null references kras_snapshots(id)
);

-- 공정(T 코드). 같은 T 코드가 업종 소분류·단위작업 두 경로로 함께 나올 수 있어 경로별 행.
create table if not exists kras_processes (
  id bigserial primary key,
  sector text not null check (sector in ('general', 'construction')),
  parent_kind text not null check (parent_kind in ('sclsf', 'unit', 'construction_unit')),
  parent_cd text not null,
  proc_cd text not null,
  name text not null,
  seq integer,
  snapshot_id text not null references kras_snapshots(id),
  unique (parent_kind, parent_cd, proc_cd)
);
create index if not exists kras_processes_proc_idx on kras_processes (proc_cd);

-- 기인물 4단 분류
create table if not exists kras_agents (
  cd text primary key,
  name text not null,
  lclsf_cd text, lclsf_nm text,
  mclsf_cd text, mclsf_nm text,
  sclsf_cd text, sclsf_nm text,
  snapshot_id text not null references kras_snapshots(id)
);

-- 법령 조문(표준 요인 행마다 반복되던 본문을 한 번만)
create table if not exists kras_laws (
  stt_se_cd text not null,
  stt_no text not null,
  stt_se_nm text,
  title text,
  body text,
  snapshot_id text not null references kras_snapshots(id),
  primary key (stt_se_cd, stt_no)
);

-- 일반 업종 공정별 표준 유해위험요인
create table if not exists kras_std_factors (
  factor_no bigint primary key,
  proc_cd text not null,
  hazard text not null,
  add_action text,
  risk_class_cd text,
  risk_class_nm text,
  agent_cd text,
  stt_se_cd text,
  stt_no text,
  snapshot_id text not null references kras_snapshots(id)
);
create index if not exists kras_std_factors_proc_idx on kras_std_factors (proc_cd);
create index if not exists kras_std_factors_agent_idx on kras_std_factors (agent_cd);

-- 건설 세부작업별 위험요인 + 안전보건조치(번호가 없어 순번 키)
create table if not exists kras_construction_factors (
  proc_cd text not null,
  ord integer not null,
  hazard text not null,
  action text,
  snapshot_id text not null references kras_snapshots(id),
  primary key (proc_cd, ord)
);

-- 사망사고 고위험 사례(공단 SIF 번호 체계)
create table if not exists kras_highrisk_cases (
  sif_no text primary key,
  sclsf_cd text,
  disaster_type_cd text,
  disaster_ymd text,
  summary text,
  agent_nm text,
  job text,
  trigger_factor text,
  measures text,
  snapshot_id text not null references kras_snapshots(id)
);
create index if not exists kras_highrisk_sclsf_idx on kras_highrisk_cases (sclsf_cd);

-- 우리 SIF(safety_reference_items.item_type='sif-case') ↔ KRAS 분류. 못 맞춘 칸은 null, 근거는 methods.
create table if not exists sif_kras_map (
  sif_item_id text primary key,
  sector text not null check (sector in ('general', 'construction')),
  kras_sif_no text,
  industry_sclsf_cd text,
  con_type_cd text,
  con_unit_cd text,
  con_job_cd text,
  agent_cd text,
  methods text[] not null default '{}'::text[],
  snapshot_id text not null references kras_snapshots(id),
  mapped_at timestamptz not null default now()
);
create index if not exists sif_kras_map_sclsf_idx on sif_kras_map (industry_sclsf_cd);
create index if not exists sif_kras_map_con_idx on sif_kras_map (con_unit_cd);

alter table kras_snapshots enable row level security;
alter table kras_industries enable row level security;
alter table kras_construction_types enable row level security;
alter table kras_construction_units enable row level security;
alter table kras_processes enable row level security;
alter table kras_agents enable row level security;
alter table kras_laws enable row level security;
alter table kras_std_factors enable row level security;
alter table kras_construction_factors enable row level security;
alter table kras_highrisk_cases enable row level security;
alter table sif_kras_map enable row level security;

-- 되돌림(수동):
-- drop table if exists sif_kras_map, kras_highrisk_cases, kras_construction_factors, kras_std_factors,
--   kras_laws, kras_agents, kras_processes, kras_construction_units, kras_construction_types,
--   kras_industries, kras_snapshots;

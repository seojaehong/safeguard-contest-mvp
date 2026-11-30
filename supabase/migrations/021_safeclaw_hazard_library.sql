-- 021 화면용 위험요인·대책 라이브러리 + 내부 연결표.
--
-- 원칙(공단 자료 이용조건 검토 261124 기준)
--  ① KRAS 원문 문장·대책 문장은 이 표에 넣지 않는다. 화면 문장(hazard·measures)은
--     위험 개념(재해유형·기인물·작업) + 공개 법령 조문 + 이용허락이 확인된 공개 데이터에서 새로 쓴다.
--  ② KRAS 분류 체계(업종·공정 코드·목록 구조)는 화면 표에 두지 않는다. 연결은 아래 _links 표(서비스 롤 전용)로만.
--  ③ 출처는 실제 근거(조문·데이터셋 ID·GUIDE 번호)로 적고 KRAS 를 출처로 적지 않는다.
--  ④ 행마다 KRAS 겹침 점수(scripts/kras/library_overlap.py)와 검증 단계를 남긴다. 겹친 KRAS 문장 자체는 저장하지 않는다.
-- 해외 공개 자료(영국 HSE OGL, 미 OSHA/NIOSH 퍼블릭도메인, 호주 SWA CC BY 4.0, 일본 후생노동성 PDL 1.0 등)를
-- 같은 개념 키에 붙이거나 새 개념으로 더할 수 있게 코드 칸은 CHECK 없이 열어 두고 origin·sources 로 구분한다.
-- 두 표 모두 RLS 켜고 정책 없음 = service role 전용(019 와 같은 방식). 화면 노출은 API 가 골라 낸 칸만.
-- 되돌림 = 파일 끝 주석.

create table if not exists safeclaw_hazard_library (
  concept_id text primary key,                          -- C-<harm>-<agent>-<task>[-<n>], 해외 신규 묶음은 F-… 등
  origin text not null default 'domestic'
    check (origin in ('domestic', 'foreign', 'mixed', 'taxonomy')),
  harm_code text not null,                              -- 재해유형 코드(FALL_HEIGHT, CAUGHT_IN …) — 해외 harm_type 과 같은 어휘
  agent_code text not null,                             -- 기인물 코드(FORKLIFT, CRANE … / NONE)
  task_code text not null,                              -- 작업 코드(MAINTENANCE, LIFTING … / GENERAL)
  harm_label text,                                      -- 화면 표시용 한글 이름(우리 어휘)
  agent_label text,
  task_label text,
  hazard text not null,                                 -- 화면 문장: 위험 상황
  measures text[] not null default '{}',                -- 화면 문장: 감소대책
  hazard_group text,                                    -- 우리 분류(기계·전기·화학·생물·작업특성·작업환경·심리사회)
  severity smallint check (severity between 1 and 4),   -- 우리 기준 중대성 힌트(1 경미 ~ 4 사망 가능), 현장 평가가 우선
  legal_basis jsonb not null default '[]'::jsonb,       -- [{law, article, paragraph, item, title, verified_at, url}] 확인된 조문만
  sources jsonb not null default '[]'::jsonb,           -- [{kind: statute|kosha_guide|open_dataset|foreign_dataset|own_research,
                                                        --   id, title, publisher, license, url, retrieved_at, jurisdiction, note}]
  status text not null default 'draft'
    check (status in ('draft', 'overlap_passed', 'law_verified', 'field_verified', 'published', 'retired')),
  overlap_verdict text check (overlap_verdict in ('PASS', 'STATUTE', 'FAIL')),
  overlap_max_cont numeric(4, 3),                       -- 문장별 최대 3-gram 포함률(후보 분모)
  overlap_max_lcs smallint,                             -- 문장별 최대 공통 부분문자열 길이
  overlap_meta jsonb not null default '{}'::jsonb,      -- {checker, thresholds, checked_at} — KRAS 문장·키는 넣지 않는다
  review jsonb not null default '{}'::jsonb,            -- 법령 검증·현장 검증 경과(누가·언제·판정·이유)
  restricted text check (restricted in ('noncommercial')), -- 근거에 비상업 자료(EU-OSHA OiRA 등)가 들어간 행. 상업 화면에서 거른다
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists safeclaw_hazard_library_harm_idx on safeclaw_hazard_library (harm_code);
create index if not exists safeclaw_hazard_library_agent_idx on safeclaw_hazard_library (agent_code);
create index if not exists safeclaw_hazard_library_task_idx on safeclaw_hazard_library (task_code);
create index if not exists safeclaw_hazard_library_status_idx on safeclaw_hazard_library (status);
alter table safeclaw_hazard_library enable row level security;

-- 내부 연결: 개념 ↔ KRAS 요인·공정, 우리 가공표, 공개 API, 해외 레코드. 화면에 내보내지 않는다.
create table if not exists safeclaw_hazard_library_links (
  id bigserial primary key,
  concept_id text not null references safeclaw_hazard_library (concept_id) on delete cascade,
  link_kind text not null check (link_kind in (
    'kras_std_factor',            -- ref = factor_no, ref2 = proc_cd
    'kras_construction_factor',   -- ref = proc_cd, ref2 = ord
    'kras_process',               -- ref = proc_cd (일반 업종 공정)
    'kras_construction_process',  -- ref = proc_cd (건설 공정)
    'taxonomy',                   -- ref = safeclaw_hazard_taxonomy.id
    'sif_api',                    -- ref = sif_api_records 키(공공데이터 15161362)
    'foreign'                     -- ref = 해외 레코드 키, meta = {source, license, url, dataset}
  )),
  ref text not null,
  ref2 text not null default '',
  weight real,                                          -- 그 요인이 개념에 묶인 확신도·빈도(선택)
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (concept_id, link_kind, ref, ref2)
);
create index if not exists safeclaw_hazard_library_links_ref_idx on safeclaw_hazard_library_links (link_kind, ref, ref2);
alter table safeclaw_hazard_library_links enable row level security;

-- 되돌림(수동, 연결표 먼저):
-- drop table if exists safeclaw_hazard_library_links;
-- drop table if exists safeclaw_hazard_library;

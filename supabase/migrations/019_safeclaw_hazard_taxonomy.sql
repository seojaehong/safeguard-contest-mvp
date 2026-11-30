-- 019 우리 가공 위험요인 분류표 — KRAS 에 없는 업종·공정·작업을 리서치로 채운 행(2단계).
-- 행마다 출처·법적 근거·검증 경과를 남긴다. 외부 원문 출처를 못 구한 행은 status='확인대기' 로 두고 화면에서 구분한다.
-- 기각 행은 넣지 않는다(산출 폴더 candidates.json 에 이유와 함께 남아 있다).
-- service role 전용. 되돌림 = 파일 끝 주석.

create table if not exists safeclaw_hazard_taxonomy (
  id text primary key,                                  -- P2-001(서비스업), P3-G2b-3-04(건설·빈 공정) 등
  batch text not null,                                  -- phase2_service | phase2_construction
  gap_key text,                                         -- G1 / G2 / G2b / G3 / 서비스 공백
  target jsonb not null default '{}'::jsonb,            -- {kind, 공종, 단위작업, 세부작업, proc_cd, sclsf, parent_unit}
  sector text,
  kras_sclsf_cd text,
  kras_proc_cd text,                                    -- G3: KRAS 공정 코드(표준요인 0건이던 공정)
  proc text,
  task text,
  hazard text not null,
  risk_class text,                                      -- KRAS 위험분류 코드·이름(없으면 0.0 기타 + 주석)
  measures text[] not null default '{}',
  legal_basis text[] not null default '{}',
  sources text[] not null default '{}',
  sif_refs text[] not null default '{}',                -- 근거로 쓴 SIF 사례 id
  verify jsonb not null default '{}'::jsonb,            -- 검증 경과(코덱스·법령·현장 판정과 이유)
  status text not null check (status in ('채택', '확인대기')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists safeclaw_hazard_taxonomy_batch_idx on safeclaw_hazard_taxonomy (batch);
create index if not exists safeclaw_hazard_taxonomy_proc_idx on safeclaw_hazard_taxonomy (kras_proc_cd);
create index if not exists safeclaw_hazard_taxonomy_sclsf_idx on safeclaw_hazard_taxonomy (kras_sclsf_cd);
alter table safeclaw_hazard_taxonomy enable row level security;

-- 되돌림(수동):
-- drop table if exists safeclaw_hazard_taxonomy;

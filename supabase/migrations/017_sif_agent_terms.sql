-- 017 우리 SIF 기인물 표현 678종 → KRAS 기인물 분류 정리(가공 사전)
-- 세 모델(페이블·오푸스·코덱스) 독립 분류 → 다수결, 갈린 것은 판정 모델이 다시 고름.
-- KRAS 에 세분류가 없으면 중분류만 둔다(억지 세분류 금지). 「분류 불가」는 level='없음'.
-- service role 전용. 되돌림 = 파일 끝 주석.

create table if not exists sif_agent_terms (
  term text primary key,
  agent_cd text references kras_agents(cd),
  mclsf_nm text,
  level text not null check (level in ('세분류', '중분류', '없음')),
  decision text not null check (decision in ('3일치', '2일치', '판정')),
  sif_cases integer not null default 0,
  votes jsonb not null default '{}'::jsonb,
  snapshot_id text not null references kras_snapshots(id),
  decided_at timestamptz not null default now()
);
create index if not exists sif_agent_terms_cd_idx on sif_agent_terms (agent_cd);
alter table sif_agent_terms enable row level security;

alter table sif_kras_map add column if not exists agent_mclsf_nm text;
alter table sif_kras_map add column if not exists agent_term text;

-- 되돌림(수동):
-- alter table sif_kras_map drop column if exists agent_mclsf_nm, drop column if exists agent_term;
-- drop table if exists sif_agent_terms;

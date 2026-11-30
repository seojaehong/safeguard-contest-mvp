-- 018 SIF 출처를 공공데이터포털 OpenAPI(15161362, 이용허락범위 제한 없음)로 기록.
-- 기존 safety_reference_items 의 SIF 6,032건(파일 15140383, 공공누리 3유형)과 API 수집본은 칸 단위로 전부 같다(261124 대조).
-- 이 표들은 「API 회차별 원문 + 우리 항목과의 짝」만 담는다. 기존 표는 바꾸지 않는다.
-- 주기 갱신(sif_api_sync.py)이 회차마다 sif_api_snapshots 1행 + 바뀐 레코드만 sif_api_records 에 쌓는다.
-- service role 전용. 되돌림 = 파일 끝 주석.

create table if not exists sif_api_snapshots (
  id text primary key,                       -- 예: sif-api-261124
  source_url text not null,                  -- https://apis.data.go.kr/B552468/sifArchive/view
  dataset_url text not null,                 -- https://www.data.go.kr/data/15161362/openapi.do
  license text not null,                     -- 이용허락범위 제한 없음
  collected_at timestamptz not null,
  counts jsonb not null default '{}'::jsonb, -- {건설업, 전업종, 신규, 사라짐, 바뀜}
  note text
);

create table if not exists sif_api_records (
  rec_key text primary key,                  -- 전 칸 정규화 md5(내용 지문). 내용이 바뀌면 새 키
  cate_se_cd text not null check (cate_se_cd in ('0', '1')),  -- 0 건설업, 1 전업종
  cate_se_nm text,
  sif_lclsf_nm text,
  sif_mclsf_nm text,
  sif_sclsf_nm text,
  disaster_type text,
  disaster_overview text,
  orgt_nm text,
  situation text,
  disaster_factor text,
  dcrs_cntrpln_cn text,
  sif_item_id text,                          -- safety_reference_items.id 짝(없으면 아직 우리 항목에 안 들어간 신규)
  first_seen text not null references sif_api_snapshots(id),
  last_seen text not null references sif_api_snapshots(id)
);
create index if not exists sif_api_records_item_idx on sif_api_records (sif_item_id);
create index if not exists sif_api_records_last_idx on sif_api_records (last_seen);
alter table sif_api_snapshots enable row level security;
alter table sif_api_records enable row level security;

-- 되돌림(수동):
-- drop table if exists sif_api_records; drop table if exists sif_api_snapshots;

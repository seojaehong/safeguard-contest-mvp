-- 위험성평가 원본·발행 파일 버킷 — 운영 미적용(파일로만 둔다). 적용은 재홍님 감독 하에 SQL 편집기에서.
-- 앱은 service_role 로 서명 URL 만 발급한다(lib/risk-v0/file-store.ts). 브라우저·작업자는 서명 URL 로만 읽고 쓴다.
-- 그래서 anon·authenticated 에게 storage.objects 정책을 하나도 주지 않는다(서명 URL 은 정책 없이 동작한다).
-- 경로 = <조직 uuid>/<사업장 uuid>/<회차 uuid>/(sources|artifacts)/<파일 uuid>.(xlsx|pptx) — 서버가 DB id 로만 만든다.
--
-- 적용 뒤 확인:
--   select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'ra-files';
--   select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and qual::text like '%ra-files%';  -- 0
-- 되돌리기(객체가 없을 때만): delete from storage.buckets where id = 'ra-files';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ra-files',
  'ra-files',
  false,
  52428800, -- 50MB = 작업자 JOB_MAX_INPUT_BYTES 와 같다
  array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']
)
on conflict (id) do nothing;

-- (261127) 회의자료 pptx 산출물 — 이미 만든 버킷이면 이 줄로 형식만 더한다:
-- update storage.buckets set allowed_mime_types = array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'] where id = 'ra-files';

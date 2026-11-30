-- 013 적용 전 점검(읽기 전용 SELECT 한 줄). ok = true 일 때만 적용한다.
select
  current_setting('server_version') as server_version,
  to_regclass('public.organizations') is not null as has_organizations,
  to_regclass('public.sites') is not null as has_sites,
  to_regprocedure('auth.uid()') is not null as has_auth_uid,
  exists (select 1 from pg_roles where rolname = 'authenticated') as has_authenticated_role,
  (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relname like 'ra\_%') as existing_ra_objects,
  (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname like 'ra\_%') as existing_ra_functions,
  (select count(*) from sites) as sites_rows,
  (select count(*) from (select organization_id, id from sites group by 1, 2 having count(*) > 1) d) as sites_dup_pairs,
  (
    to_regclass('public.organizations') is not null
    and to_regclass('public.sites') is not null
    and to_regprocedure('auth.uid()') is not null
    and not exists (select 1 from pg_class c join pg_namespace s on s.oid = c.relnamespace
                     where s.nspname = 'public' and c.relname like 'ra\_%')
    and not exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                     where s.nspname = 'public' and p.proname like 'ra\_%')
  ) as ok;

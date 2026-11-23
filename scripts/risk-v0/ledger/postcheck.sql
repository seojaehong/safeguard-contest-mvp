-- 013 적용 후 점검(읽기 전용 SELECT 한 줄). ok = true 여야 적용 완료.
with t as (
  select unnest(array['ra_cycles','ra_source_files','ra_scales','ra_hazards','ra_assessments',
                      'ra_actions','ra_action_events','ra_participation','ra_sharing','ra_artifacts','ra_decisions']) as name
)
select
  (select count(*) from t where to_regclass('public.' || t.name) is not null) as tables_present,
  (select count(*) from pg_class c join t on c.relname = t.name
    join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public' where c.relrowsecurity) as rls_enabled,
  (select count(*) from pg_policies where schemaname = 'public' and tablename like 'ra\_%') as policies,
  (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
    where not g.tgisinternal and c.relname like 'ra\_%') as triggers,
  (select count(*) from pg_constraint where contype = 'f' and conrelid::regclass::text like 'ra\_%' and confdeltype <> 'r') as non_restrict_fks,
  (select count(*) from pg_constraint where contype = 'f' and conrelid::regclass::text like 'ra\_%'
     and confrelid = 'public.sites'::regclass) as site_fks,
  to_regclass('public.ra_sites_org_id_uidx') is not null as sites_index,
  has_table_privilege('authenticated', 'public.ra_cycles', 'select') as authenticated_can_select,
  (
    (select count(*) from t where to_regclass('public.' || t.name) is not null) = 11
    and (select count(*) from pg_policies where schemaname = 'public' and tablename like 'ra\_%') = 11
    and (select count(*) from pg_constraint where contype = 'f' and conrelid::regclass::text like 'ra\_%' and confdeltype <> 'r') = 0
    and (select count(*) from pg_constraint where contype = 'f' and conrelid::regclass::text like 'ra\_%'
           and confrelid = 'public.sites'::regclass) = 11
  ) as ok;

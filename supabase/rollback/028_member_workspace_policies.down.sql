begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
drop policy if exists "members can create own sites" on public.sites;
drop policy if exists "members can read own sites" on public.sites;
drop policy if exists "members can create own organizations" on public.organizations;
drop policy if exists "members can read own organizations" on public.organizations;
commit;

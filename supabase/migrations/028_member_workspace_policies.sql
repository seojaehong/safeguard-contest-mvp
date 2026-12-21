-- 운영 DB에 002의 소유자 정책이 없어 새 회원이 첫 회사·사업장을 만들 수 없던 문제(261221).
-- 회원이 자기 것을 읽고 만드는 것만 허용한다. 수정·삭제는 열지 않는다(서버가 service_role 로 처리).
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop policy if exists "members can read own organizations" on public.organizations;
create policy "members can read own organizations"
  on public.organizations for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists "members can create own organizations" on public.organizations;
create policy "members can create own organizations"
  on public.organizations for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "members can read own sites" on public.sites;
create policy "members can read own sites"
  on public.sites for select to authenticated
  using (exists (
    select 1 from public.organizations o
    where o.id = sites.organization_id and o.owner_id = auth.uid()
  ));

drop policy if exists "members can create own sites" on public.sites;
create policy "members can create own sites"
  on public.sites for insert to authenticated
  with check (exists (
    select 1 from public.organizations o
    where o.id = sites.organization_id and o.owner_id = auth.uid()
  ));

commit;

-- 되돌리기(필요할 때만):
--   drop policy if exists "members can create own sites" on public.sites;
--   drop policy if exists "members can read own sites" on public.sites;
--   drop policy if exists "members can create own organizations" on public.organizations;
--   drop policy if exists "members can read own organizations" on public.organizations;

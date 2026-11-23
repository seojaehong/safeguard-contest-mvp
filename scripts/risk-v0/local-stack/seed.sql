-- 로컬 시험 전용 시드 — 합성 사용자 2명·조직 2개·사업장 2개(실제가 아니다). PostgREST 접속 역할.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login password 'local-only' noinherit;
  end if;
end;
$$;
grant anon, authenticated, service_role to authenticator;

insert into organizations (id, name, owner_id) values
  ('00000000-0000-4000-8000-00000000a001', '합성 조직 A', '00000000-0000-4000-8000-0000000000aa'),
  ('00000000-0000-4000-8000-00000000b001', '합성 조직 B', '00000000-0000-4000-8000-0000000000bb')
on conflict (id) do nothing;
insert into sites (id, organization_id, name) values
  ('00000000-0000-4000-8000-00000000a002', '00000000-0000-4000-8000-00000000a001', '합성 사업장 A'),
  ('00000000-0000-4000-8000-00000000b002', '00000000-0000-4000-8000-00000000b001', '합성 사업장 B')
on conflict (id) do nothing;

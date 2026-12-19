create table if not exists public.processing_agreements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  version text not null,
  signer_role text not null check (signer_role in ('대표자', '위탁계약 권한을 받은 사람')),
  agreed_at timestamptz not null default now(),
  unique (organization_id, version)
);

alter table public.processing_agreements enable row level security;

create policy "owners can read processing agreements"
  on public.processing_agreements for select to authenticated
  using (exists (
    select 1 from public.organizations o
    where o.id = processing_agreements.organization_id and o.owner_id = auth.uid()
  ));

create policy "owners can sign processing agreements"
  on public.processing_agreements for insert to authenticated
  with check (
    user_id = auth.uid() and exists (
      select 1 from public.organizations o
      where o.id = processing_agreements.organization_id and o.owner_id = auth.uid()
    )
  );

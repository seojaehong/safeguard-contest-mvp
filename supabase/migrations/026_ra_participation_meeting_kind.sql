alter table public.ra_participation
  add column meeting_kind text null
  constraint ra_participation_meeting_kind_ck check (meeting_kind in ('pre', 'final'));

-- Extend the event vocabulary for authenticated photo suggestions.
begin;
alter table ra_usage_events drop constraint ra_usage_events_event_check;
alter table ra_usage_events add constraint ra_usage_events_event_check check (event in (
  'upload_start', 'read_ok', 'read_fail', 'quality_run', 'suggest_view', 'save', 'export', 'revisit',
  'participation', 'share', 'intent_paid_alert', 'intent_share_peer', 'time_survey',
  'landing_view', 'step_enter', 'step_leave', 'first_result', 'photo_suggest_view', 'photo_suggest_add'
));
commit;

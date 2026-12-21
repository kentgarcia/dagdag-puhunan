-- Rolls back 026. Run by hand, before 025_down.
-- The notifications it already created stay (they are ordinary notifications); only the log that
-- stops them from being raised twice goes. After a rollback and a re-apply, a loan's stage could be
-- announced once more.
begin;
drop function if exists run_reminders(jsonb, jsonb);
drop table if exists reminder_events;
commit;

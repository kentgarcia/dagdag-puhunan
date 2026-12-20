-- Rolls back 019. Run by hand, before 018_down.
-- Drops Kausap's ratings and unanswered-question counts with their table. The
-- activity log keeps its rows about them. Kausap itself keeps working.
begin;
drop table if exists kausap_events;
commit;

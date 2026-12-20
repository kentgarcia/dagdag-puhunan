-- Rolls back 018. Run by hand, before 017_down.
-- Drops the "checked" notes with their table; the findings themselves are
-- recomputed from the records and are not lost. The activity log keeps its
-- rows about these notes.
begin;
drop table if exists case_findings;
commit;

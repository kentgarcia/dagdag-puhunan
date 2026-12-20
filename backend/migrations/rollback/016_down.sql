-- Rolls back 016. Run by hand, before 015_down.
-- Drops the evaluation answers with their table: export the results first
-- (the results page has a CSV download) if they are needed for the paper.
begin;
drop table if exists eval_responses;
commit;

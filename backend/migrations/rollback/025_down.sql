-- Rolls back 025. Run by hand, before 024_down.
-- Only while no follow-up has been logged: the log is the City's record of who was contacted and
-- what was promised, so it is never dropped by a rollback. If any exist, this stops with a
-- message and changes nothing; export them first.
begin;
do $$
begin
  if exists (select 1 from collection_actions) then
    raise exception '025 cannot be rolled back: % follow-up entries are recorded. Export them first.',
      (select count(*) from collection_actions);
  end if;
end $$;
drop function if exists log_collection_action(bigint, text, text, text, date, numeric, date);
drop trigger if exists t_collection_actions_immutable on collection_actions;
drop function if exists collection_actions_immutable();
drop table if exists collection_actions;
commit;

-- Rolls back 030. Run by hand, before 029_down.
-- Only while no request for help has been recorded: a request and its answer are what the office told a borrower,
-- so they are never dropped by a rollback. If any exist, this stops with a message and changes nothing.
begin;
do $$
declare n bigint := 0;
begin
  -- the table is read only if it is there, so running this twice does not fail
  if to_regclass('public.hardship_requests') is not null then
    execute 'select count(*) from hardship_requests' into n;
  end if;
  if n > 0 then
    raise exception '030 cannot be rolled back: % requests for help are recorded. Export them first.', n;
  end if;
end $$;
drop function if exists request_hardship(bigint, text, text);
drop function if exists answer_hardship(bigint, text, text);
drop table if exists hardship_requests;
drop function if exists hardship_requests_guard();
commit;

-- Rolls back 029. Run by hand, before 028_down.
-- Only while no waiver has been recorded: a waiver is part of a borrower's balance (it lowered what they owe),
-- so it is never dropped by a rollback. If any exist, this stops with a message and changes nothing; reverse
-- them with the office first (a penalty applied again for the same amount, with the reason recorded).
begin;
do $$
declare n bigint := 0;
begin
  -- the table is read only if it is there, so running this twice does not fail
  if to_regclass('public.penalty_waivers') is not null then
    execute 'select count(*) from penalty_waivers' into n;
  end if;
  if n > 0 then
    raise exception '029 cannot be rolled back: % waiver entries are recorded. Export and settle them first.', n;
  end if;
end $$;
drop function if exists waive_penalty(bigint, numeric, text);
drop table if exists penalty_waivers;
drop function if exists penalty_waivers_immutable();
drop trigger if exists t_penalty_waived_guard on repayments;
drop function if exists penalty_waived_guard();
alter table repayments drop constraint if exists ledger_balances;
alter table repayments add constraint ledger_balances check (paid + balance = loaned + penalty_total);
alter table repayments drop constraint if exists penalty_waived_within_total;
alter table repayments drop column if exists penalty_waived;
commit;

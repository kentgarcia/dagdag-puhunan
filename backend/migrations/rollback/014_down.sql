-- Rolls back 014. Run by hand, before 013_down.
-- Only while no penalty has been recorded: a recorded penalty is part of a
-- borrower's balance, so it is never dropped by a rollback. If any exist, this
-- stops with a message and changes nothing; reverse them with the office first.
begin;
do $$
begin
  if exists (select 1 from penalties) then
    raise exception '014 cannot be rolled back: % penalty entries are recorded. Export and settle them first.',
      (select count(*) from penalties);
  end if;
end $$;
drop function if exists apply_penalty(bigint, numeric, text);
drop trigger if exists t_penalty_total_guard on repayments;
drop function if exists penalty_total_guard();
drop table if exists penalties;
alter table repayments drop constraint if exists ledger_balances;
alter table repayments add constraint ledger_balances check (paid + balance = loaned);
alter table repayments drop column if exists penalty_total;
commit;

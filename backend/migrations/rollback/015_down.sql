-- Rolls back 015. Run by hand, before 014_down.
-- Only while no plan has been approved: an approved plan has already reshaped a
-- borrower's schedule, and dropping its record would leave that change
-- unexplained. If any exist, this stops with a message and changes nothing.
-- Sales logs and proposed or rejected plans are dropped with their tables;
-- export them first if they must be kept.
begin;
do $$
begin
  if exists (select 1 from repayment_plans where status = 'Approved') then
    raise exception '015 cannot be rolled back: % approved repayment plans are recorded. Export them first.',
      (select count(*) from repayment_plans where status = 'Approved');
  end if;
end $$;
drop function if exists apply_repayment_plan(bigint, text, text);
drop table if exists repayment_plans;
drop table if exists sales_logs;
commit;

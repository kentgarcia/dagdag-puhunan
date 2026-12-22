-- 031 · A penalty is not posted twice (R8-A4, 22 Dec 2026).
--
-- Why: the Penalty window works out what is to be posted from the penalty already posted on the loan, then asks the
-- server to add it. If two officers open the window together, or one presses the button twice on a slow connection,
-- both ask to post the same week's penalty and the borrower is charged twice. Nothing in apply_penalty() could tell.
--
-- Now the request says what posted total the officer was looking at (p_seen_total). apply_penalty() locks the loan,
-- and if the posted total is no longer that figure, someone else posted in between: it refuses, and the officer opens
-- the window again to see the current figure. The second of two racing requests therefore always loses.
--
-- p_seen_total is optional (null skips the check), so a request from an older page still works. Penalties stay a
-- manual officer decision (014, IMP-02): nothing here posts one by itself, and the City's cap and grace days are not
-- decided here.
--
-- Replaces apply_penalty(bigint, numeric, text) with a four-argument version (the old one is dropped, so a call
-- with three arguments is not ambiguous). No data changes. Always reversible: see rollback/031_down.sql.
begin;

drop function if exists apply_penalty(bigint, numeric, text);

create or replace function apply_penalty(p_repayment bigint, p_amount numeric, p_reason text, p_seen_total numeric default null)
returns repayments
language plpgsql security definer set search_path = public as $$
declare r repayments; me users := audit_actor();
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can apply a penalty.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception 'Enter a penalty between ₱1 and ₱100,000.' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Say why the penalty is applied (at least 5 characters).' using errcode = 'check_violation';
  end if;
  select * into r from repayments where id = p_repayment for update;
  if r.id is null then raise exception 'Loan account not found.' using errcode = 'no_data_found'; end if;
  if r.status = 'Closed' or r.balance <= 0 then
    raise exception 'A penalty cannot be added to a loan that is paid in full.' using errcode = 'check_violation';
  end if;
  -- the lock above is held until this transaction ends, so a second request waits here and then sees the new total
  if p_seen_total is not null and round(p_seen_total, 2) <> r.penalty_total then
    raise exception 'The penalty on this loan changed after you opened this window (₱% is posted now). Close the window and open it again to see the current figure.',
      to_char(r.penalty_total, 'FM999,999,990.00') using errcode = 'check_violation';
  end if;
  insert into penalties (repayment_id, amount, reason, applied_by, applied_by_user_id)
  values (r.id, round(p_amount, 2), btrim(p_reason), coalesce(me.full_name, 'System'), me.id);
  perform set_config('dp.applying_penalty', 'on', true);
  update repayments set penalty_total = penalty_total + round(p_amount, 2), balance = balance + round(p_amount, 2)
   where id = r.id returning * into r;
  perform set_config('dp.applying_penalty', '', true);
  return r;
end $$;
revoke all on function apply_penalty(bigint, numeric, text, numeric) from public;
grant execute on function apply_penalty(bigint, numeric, text, numeric) to authenticated;

commit;

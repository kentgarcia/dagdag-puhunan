-- Rolls back 031: apply_penalty() goes back to 014's three-argument version. No data is changed or lost.
-- Run by hand, before 030_down.
begin;
drop function if exists apply_penalty(bigint, numeric, text, numeric);
drop function if exists apply_penalty(bigint, numeric, text);

create or replace function apply_penalty(p_repayment bigint, p_amount numeric, p_reason text)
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
  insert into penalties (repayment_id, amount, reason, applied_by, applied_by_user_id)
  values (r.id, round(p_amount, 2), btrim(p_reason), coalesce(me.full_name, 'System'), me.id);
  perform set_config('dp.applying_penalty', 'on', true);
  update repayments set penalty_total = penalty_total + round(p_amount, 2), balance = balance + round(p_amount, 2)
   where id = r.id returning * into r;
  perform set_config('dp.applying_penalty', '', true);
  return r;
end $$;
revoke all on function apply_penalty(bigint, numeric, text) from public;
grant execute on function apply_penalty(bigint, numeric, text) to authenticated;
commit;

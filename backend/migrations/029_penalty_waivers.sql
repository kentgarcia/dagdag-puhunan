-- 029 · Waiving a penalty (R8-A7, 22 Dec 2026).
--
-- Why: a penalty could be posted (014) but never taken back, so an LGU Admin who decides a borrower should
-- not pay one (a flood, a death in the family, an office error) had no way to say so except by hand-editing
-- a balance. A waiver is now an entry of its own: how much, why, who, in what role, when. Nothing is deleted
-- or rewritten: the penalty stays on the record, the waiver sits beside it, and the balance falls by the
-- amount waived.
--
-- Who: the LGU Admin only, with a reason (the owner's default for D-I; the City has not confirmed it, and the
-- screen says so). waive_penalty() checks the person the session names, so the rule holds for the API's
-- service key as well as for a signed-in account.
--
-- penalty_total keeps meaning "penalty posted to the loan"; penalty_waived is the part of it forgiven. The
-- ledger rule becomes paid + balance = loaned + penalty_total - penalty_waived. For every existing loan
-- penalty_waived is 0, so the rule is unchanged for them. A waived penalty is not offered to be posted again
-- (the weekly figure is compared with penalty_total, which a waiver does not lower).
--
-- A waiver that clears the whole balance closes the loan, as the last payment would. The API then does what it
-- does for a final payment (the application and the borrower are marked settled).
--
-- waive_penalty() is the only way to add a waiver: penalty_waived cannot be changed by a direct update and
-- entries cannot be edited or removed (a trigger refuses it, the service key included).
--
-- Additive. Reversible while no waiver exists: see rollback/029_down.sql.
begin;

alter table repayments add column if not exists penalty_waived numeric(12,2) not null default 0 check (penalty_waived >= 0);
alter table repayments drop constraint if exists penalty_waived_within_total;
alter table repayments add constraint penalty_waived_within_total check (penalty_waived <= penalty_total);
alter table repayments drop constraint if exists ledger_balances;
alter table repayments add constraint ledger_balances check (paid + balance = loaned + penalty_total - penalty_waived);

create or replace function penalty_waived_guard() returns trigger
language plpgsql as $$
begin
  if new.penalty_waived is distinct from old.penalty_waived
     and coalesce(current_setting('dp.waiving_penalty', true), '') <> 'on' then
    raise exception 'A penalty is waived with waive_penalty(), not by editing the loan.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists t_penalty_waived_guard on repayments;
create trigger t_penalty_waived_guard before update of penalty_waived on repayments
  for each row execute function penalty_waived_guard();

create table if not exists penalty_waivers (
  id                 bigserial     primary key,
  repayment_id       bigint        not null references repayments(id) on delete restrict,
  amount             numeric(12,2) not null check (amount > 0 and amount <= 100000),
  reason             text          not null check (length(btrim(reason)) between 5 and 300),
  waived_on          date          not null default ((now() at time zone 'Asia/Manila')::date),
  waived_by          text          not null,
  waived_by_user_id  bigint        references users(id) on delete set null,
  waived_by_role     text          not null,
  created_at         timestamptz   not null default now()
);
create index if not exists penalty_waivers_repayment_idx on penalty_waivers (repayment_id, waived_on desc);

alter table penalty_waivers enable row level security;
-- Readable by whoever can read the loan (the subquery runs under repayments' own policy), the borrower included:
-- a forgiven penalty is theirs to see.
drop policy if exists penalty_waivers_read on penalty_waivers;
create policy penalty_waivers_read on penalty_waivers for select
  using (exists (select 1 from repayments r where r.id = penalty_waivers.repayment_id));
-- No insert, update or delete policy: entries are written by waive_penalty() only.

-- 022: each new table gives its own grant.
grant select on table penalty_waivers to authenticated, service_role;
grant usage, select on sequence penalty_waivers_id_seq to authenticated, service_role;

create or replace function penalty_waivers_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'A waiver is history and is not changed. Add a new entry to correct it.' using errcode = '42501';
end $$;
drop trigger if exists t_penalty_waivers_immutable on penalty_waivers;
create trigger t_penalty_waivers_immutable before update or delete on penalty_waivers
  for each row execute function penalty_waivers_immutable();

create or replace function waive_penalty(p_repayment bigint, p_amount numeric, p_reason text)
returns repayments
language plpgsql security definer set search_path = public as $$
declare
  r repayments; me users := audit_actor();
  amount numeric(12,2) := round(p_amount, 2);
  why text := btrim(coalesce(p_reason, ''));
  still_charged numeric(12,2);
begin
  -- The person the session names, not the key it uses: the service key acts for a named user (013).
  if me.id is null or me.role::text <> 'lgu_admin' then
    raise exception 'Only the LGU Admin can waive a penalty.' using errcode = '42501';
  end if;
  if amount is null or amount <= 0 or amount > 100000 then
    raise exception 'Enter the amount to waive, between ₱0.01 and ₱100,000.' using errcode = 'check_violation';
  end if;
  if length(why) < 5 then
    raise exception 'Say why the penalty is waived (at least 5 characters).' using errcode = 'check_violation';
  end if;
  if length(why) > 300 then
    raise exception 'Keep the reason to 300 characters.' using errcode = 'check_violation';
  end if;

  select * into r from repayments where id = p_repayment for update;
  if r.id is null then raise exception 'Loan account not found.' using errcode = 'no_data_found'; end if;
  if r.status = 'Closed' or r.balance <= 0 then
    raise exception 'This loan is paid in full. There is no penalty to waive.' using errcode = 'check_violation';
  end if;

  still_charged := r.penalty_total - r.penalty_waived;
  if still_charged <= 0 then
    raise exception 'No penalty is charged on this loan, or all of it is already waived.' using errcode = 'check_violation';
  end if;
  if amount > still_charged then
    raise exception 'Only ₱% of penalty is still charged on this loan; that is the most that can be waived.',
      to_char(still_charged, 'FM999,999,990.00') using errcode = 'check_violation';
  end if;
  -- The balance is what is still owed; a waiver cannot take more off it than it holds.
  if amount > r.balance then
    raise exception 'The loan balance is ₱% now; a waiver cannot be more than that.',
      to_char(r.balance, 'FM999,999,990.00') using errcode = 'check_violation';
  end if;

  insert into penalty_waivers (repayment_id, amount, reason, waived_by, waived_by_user_id, waived_by_role)
  values (r.id, amount, why, coalesce(me.full_name, 'System'), me.id, me.role::text);

  perform set_config('dp.waiving_penalty', 'on', true);
  update repayments
     set penalty_waived = penalty_waived + amount,
         balance        = balance - amount,
         status         = case when balance - amount <= 0 then 'Closed'::repay_status else status end,
         instalment_due = case when balance - amount <= 0 then 0 else instalment_due end
   where id = r.id returning * into r;
  perform set_config('dp.waiving_penalty', '', true);
  return r;
end $$;
revoke all on function waive_penalty(bigint, numeric, text) from public;
grant execute on function waive_penalty(bigint, numeric, text) to authenticated;

-- 013's data-change trail covers waivers too.
drop trigger if exists t_audit_row_change on penalty_waivers;
create trigger t_audit_row_change after insert or update or delete on penalty_waivers
  for each row execute function audit_row_change();

commit;

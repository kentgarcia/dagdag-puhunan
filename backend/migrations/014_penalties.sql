-- 014 · Penalties are recorded as their own entries (IMP-03, approved 16 Nov 2026).
--
-- Why: 001's ledger rule (paid + balance = loaned) refuses a penalty added to the
-- balance, so a penalty could never be saved on the server. A penalty is now an
-- entry of its own (amount, reason, who, when), the loan keeps a running
-- penalty_total, and the rule becomes paid + balance = loaned + penalty_total.
-- For every existing loan penalty_total is 0, so the rule is unchanged for them.
--
-- apply_penalty() is the only way to add one: penalty_total cannot be changed by
-- a direct update, and penalty entries cannot be edited or deleted. Penalties
-- stay a manual officer decision (IMP-02); nothing here applies one by itself.
--
-- Reversible while no penalty has been recorded: see rollback/014_down.sql.
begin;

alter table repayments add column if not exists penalty_total numeric(12,2) not null default 0 check (penalty_total >= 0);
alter table repayments drop constraint if exists ledger_balances;
alter table repayments add constraint ledger_balances check (paid + balance = loaned + penalty_total);

create table if not exists penalties (
  id                 bigserial primary key,
  repayment_id       bigint        not null references repayments(id) on delete restrict,
  amount             numeric(12,2) not null check (amount > 0 and amount <= 100000),
  reason             text          not null check (length(btrim(reason)) between 5 and 300),
  applied_on         date          not null default current_date,
  applied_by         text          not null,
  applied_by_user_id bigint        references users(id) on delete set null,
  created_at         timestamptz   not null default now()
);
create index if not exists penalties_repayment_idx on penalties (repayment_id, applied_on desc);

alter table penalties enable row level security;
-- Readable by whoever can read the loan (the subquery runs under repayments' own policy).
drop policy if exists penalties_read on penalties;
create policy penalties_read on penalties for select
  using (exists (select 1 from repayments r where r.id = penalties.repayment_id));
-- No insert, update or delete policy: entries are written by apply_penalty() only and never changed.

create or replace function penalty_total_guard() returns trigger
language plpgsql as $$
begin
  if new.penalty_total is distinct from old.penalty_total
     and coalesce(current_setting('dp.applying_penalty', true), '') <> 'on' then
    raise exception 'A penalty is added with apply_penalty(), not by editing the loan.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists t_penalty_total_guard on repayments;
create trigger t_penalty_total_guard before update of penalty_total on repayments
  for each row execute function penalty_total_guard();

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

-- 013's data-change trail covers penalties too.
drop trigger if exists t_audit_row_change on penalties;
create trigger t_audit_row_change after insert or update or delete on penalties
  for each row execute function audit_row_change();

commit;

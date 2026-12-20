-- 015 · Kuwaderno AI: cash-flow-adaptive repayment (N1, approved 23 Nov 2026).
--
-- Why: equal instalments ignore that a sari-sari store or a vendor earns
-- unevenly. A borrower's monthly sales (typed in, or read from a photo of the
-- sales notebook) are kept here, and a plan that re-weights the REMAINING
-- instalments to follow those sales can be proposed and, once a person
-- approves it, applied.
--
-- What never changes: the total owed. Only future, untouched instalments
-- (Pending, nothing paid, due today or later) are re-weighted, their sum must
-- stay the same, and 003's t_schedule_totals still checks the whole schedule
-- against the principal. Interest stays at zero.
--
-- apply_repayment_plan() is the only way a plan reaches the schedule. It never
-- approves, rejects or prices a loan; it only reshapes repayments a person has
-- already agreed to.
--
-- Additive and reversible: see rollback/015_down.sql.
begin;

-- ─── MONTHLY SALES ───────────────────────────────────────────────────────────
create table if not exists sales_logs (
  id                 bigserial primary key,
  repayment_id       bigint        not null references repayments(id) on delete cascade,
  period_month       date          not null check (period_month = date_trunc('month', period_month)::date),
  sales              numeric(12,2) not null check (sales >= 0 and sales <= 10000000),
  days_recorded      int           check (days_recorded between 0 and 31),
  source             text          not null default 'manual' check (source in ('manual', 'ocr')),
  document_id        bigint        references documents(id) on delete set null,
  ocr_confidence     numeric(4,3)  check (ocr_confidence between 0 and 1),
  entered_by         text          not null,
  entered_by_user_id bigint        references users(id) on delete set null,
  created_at         timestamptz   not null default now(),
  updated_at         timestamptz   not null default now(),
  unique (repayment_id, period_month)
);
create index if not exists sales_logs_repayment_idx on sales_logs (repayment_id, period_month);

alter table sales_logs enable row level security;
-- Readable by whoever can read the loan (the subquery runs under repayments' own policy).
drop policy if exists sales_read on sales_logs;
create policy sales_read on sales_logs for select
  using (exists (select 1 from repayments r where r.id = sales_logs.repayment_id));
-- Written by the cooperative officer or the LGU Admin, or by the borrower for their own loan.
drop policy if exists sales_write on sales_logs;
create policy sales_write on sales_logs for insert
  with check (has_role('coop_officer', 'lgu_admin') or exists (
    select 1 from repayments r join loan_applications a on a.id = r.application_id
     where r.id = sales_logs.repayment_id
       and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));
drop policy if exists sales_update on sales_logs;
create policy sales_update on sales_logs for update
  using (has_role('coop_officer', 'lgu_admin') or exists (
    select 1 from repayments r join loan_applications a on a.id = r.application_id
     where r.id = sales_logs.repayment_id
       and a.borrower_user_id = (select id from users where auth_uid = auth.uid())))
  with check (has_role('coop_officer', 'lgu_admin') or exists (
    select 1 from repayments r join loan_applications a on a.id = r.application_id
     where r.id = sales_logs.repayment_id
       and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));
-- No delete policy: a month is corrected, not removed, so the history stays.

-- ─── PLANS ───────────────────────────────────────────────────────────────────
create table if not exists repayment_plans (
  id                  bigserial primary key,
  repayment_id        bigint      not null references repayments(id) on delete cascade,
  status              text        not null default 'Proposed'
                      check (status in ('Proposed', 'Approved', 'Rejected', 'Superseded')),
  method              text        not null default 'cashflow-v1',
  rows                jsonb       not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0),
  basis               jsonb       not null default '{}'::jsonb,
  flags               jsonb       not null default '[]'::jsonb,
  proposed_by         text        not null,
  proposed_by_user_id bigint      references users(id) on delete set null,
  decided_by          text,
  decided_by_user_id  bigint      references users(id) on delete set null,
  decided_at          timestamptz,
  reason              text,
  created_at          timestamptz not null default now()
);
create index if not exists plans_repayment_idx on repayment_plans (repayment_id, created_at desc);
-- At most one plan waits for a decision per loan.
create unique index if not exists plans_one_open on repayment_plans (repayment_id) where status = 'Proposed';

alter table repayment_plans enable row level security;
drop policy if exists plans_read on repayment_plans;
create policy plans_read on repayment_plans for select
  using (exists (select 1 from repayments r where r.id = repayment_plans.repayment_id));
drop policy if exists plans_propose on repayment_plans;
create policy plans_propose on repayment_plans for insert
  with check (has_role('coop_officer', 'lgu_admin') and status = 'Proposed'
              and decided_by is null and decided_at is null);
-- Proposed plans may be withdrawn (Superseded) by staff before a new proposal; nothing else is edited directly.
drop policy if exists plans_withdraw on repayment_plans;
create policy plans_withdraw on repayment_plans for update
  using (has_role('coop_officer', 'lgu_admin') and status = 'Proposed')
  with check (status = 'Superseded');
-- No delete policy: a plan, once proposed, stays on record.

-- ─── APPLYING A PLAN ─────────────────────────────────────────────────────────
-- p_decision is 'Approved' or 'Rejected'. Each plan row is
-- {"instalment":n, "due_date":"YYYY-MM-DD", "old_amount":x, "new_amount":y}.
create or replace function apply_repayment_plan(p_plan bigint, p_decision text, p_reason text)
returns repayment_plans
language plpgsql security definer set search_path = public as $$
declare
  p repayment_plans; r repayments; me users := audit_actor();
  future_count int; future_sum numeric(12,2); plan_count int; plan_sum numeric(12,2);
  stale int; bad int; next_amount numeric(12,2);
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can decide on a repayment plan.' using errcode = '42501';
  end if;
  if p_decision not in ('Approved', 'Rejected') then
    raise exception 'Choose Approve or Reject.' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Say why (at least 5 characters).' using errcode = 'check_violation';
  end if;

  select * into p from repayment_plans where id = p_plan for update;
  if p.id is null then raise exception 'Plan not found.' using errcode = 'no_data_found'; end if;
  if p.status <> 'Proposed' then
    raise exception 'This plan was already %.', lower(p.status) using errcode = 'check_violation';
  end if;

  if p_decision = 'Rejected' then
    update repayment_plans set status = 'Rejected', reason = btrim(p_reason),
           decided_by = coalesce(me.full_name, 'System'), decided_by_user_id = me.id, decided_at = now()
     where id = p.id returning * into p;
    return p;
  end if;

  select * into r from repayments where id = p.repayment_id for update;
  if r.status = 'Closed' or r.balance <= 0 then
    raise exception 'This loan is paid in full; there is nothing to re-plan.' using errcode = 'check_violation';
  end if;

  -- The instalments a plan may touch: nothing paid yet, due today or later.
  select count(*), coalesce(sum(amount), 0) into future_count, future_sum
    from payment_schedules
   where repayment_id = r.id and status = 'Pending' and paid_amount = 0 and due_date >= current_date;

  select count(*), coalesce(sum((x->>'new_amount')::numeric), 0) into plan_count, plan_sum
    from jsonb_array_elements(p.rows) x;

  -- The plan must cover exactly those instalments, at the amounts they still have.
  select count(*) into stale
    from jsonb_array_elements(p.rows) x
    left join payment_schedules s
      on s.repayment_id = r.id and s.instalment = (x->>'instalment')::int
   where s.id is null or s.status <> 'Pending' or s.paid_amount <> 0 or s.due_date < current_date
      or abs(s.amount - (x->>'old_amount')::numeric) > 0.005;
  if stale > 0 or plan_count <> future_count then
    raise exception 'The schedule changed after this plan was made. Propose a new plan.' using errcode = 'check_violation';
  end if;

  select count(*) into bad from jsonb_array_elements(p.rows) x where (x->>'new_amount')::numeric <= 0;
  if bad > 0 then
    raise exception 'Every instalment in a plan must be more than zero.' using errcode = 'check_violation';
  end if;
  if abs(plan_sum - future_sum) > 0.005 then
    raise exception 'A plan must keep the total owed: it sums to % but the instalments it replaces sum to %.', plan_sum, future_sum
      using errcode = 'check_violation';
  end if;

  update payment_schedules s set amount = round((x->>'new_amount')::numeric, 2)
    from jsonb_array_elements(p.rows) x
   where s.repayment_id = r.id and s.instalment = (x->>'instalment')::int;

  -- The loan's "next instalment" follows the new schedule.
  select s.amount - s.paid_amount into next_amount
    from payment_schedules s
   where s.repayment_id = r.id and s.status in ('Pending', 'Partial')
   order by s.due_date limit 1;
  if next_amount is not null then
    update repayments set instalment_due = least(next_amount, balance) where id = r.id;
  end if;

  update repayment_plans set status = 'Superseded'
   where repayment_id = r.id and status = 'Proposed' and id <> p.id;
  update repayment_plans set status = 'Approved', reason = btrim(p_reason),
         decided_by = coalesce(me.full_name, 'System'), decided_by_user_id = me.id, decided_at = now()
   where id = p.id returning * into p;
  return p;
end $$;
revoke all on function apply_repayment_plan(bigint, text, text) from public;
grant execute on function apply_repayment_plan(bigint, text, text) to authenticated;

-- 013's data-change trail covers both new tables.
drop trigger if exists t_audit_row_change on sales_logs;
create trigger t_audit_row_change after insert or update or delete on sales_logs
  for each row execute function audit_row_change();
drop trigger if exists t_audit_row_change on repayment_plans;
create trigger t_audit_row_change after insert or update or delete on repayment_plans
  for each row execute function audit_row_change();

-- The bounds (0.6x–1.4x of the original instalment, at least 3 months of sales)
-- live in be/src/lib/cashflow.js, not in system_settings: that table's access
-- rules admit only the two borrower-account keys, and widening them is out of scope.

commit;

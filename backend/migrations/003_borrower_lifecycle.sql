-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 003: borrower lifecycle
--
-- Adds the entities the lifecycle work introduced after 001 was written:
--
--   borrowers            a person, with an identity of their own
--   payment_schedules    the amortisation plan, one row per instalment
--   collection_runs      a field round, grouping the payments taken on it
--
-- The important one is payment_schedules. The schedule began life as a JSON
-- array on the loan row, which meant "which instalments are overdue" could not
-- be answered by a query — every caller had to fetch the whole array and reason
-- about it, and two callers reasoned differently. Arrears reporting is the
-- core of a collections system; it belongs in rows.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

create type borrower_status as enum ('Approved','Active Loan','Settled','Archived');
create type instalment_status as enum ('Pending','Partial','Paid','Waived');

-- ─── BORROWERS ───────────────────────────────────────────────────────────────
-- A borrower is created when an application is approved, never typed in. The
-- same person applying again is matched to this row rather than duplicated —
-- previously a repeat borrower was a coincidence of spelling and their history
-- could not be assembled at all.
create table borrowers (
  id            bigserial primary key,
  borrower_ref  text        not null unique,          -- BRW-2026-0001
  user_id       bigint      references users(id) on delete set null,
  full_name     text        not null,
  business      text,
  house_no      text,
  street        text,
  subdivision   text,
  barangay      text        not null,
  city          text        not null default 'City of San Pedro',
  province      text        not null default 'Laguna',
  postal_code   text        not null default '4023',
  -- Assembled with || and coalesce only. concat_ws sat here first and Postgres
  -- refused the column: concat_ws is STABLE rather than IMMUTABLE because it
  -- accepts any type and calls type-output functions, which can be
  -- locale-dependent. A generated column has to be immutable — its stored value
  -- must never change meaning under a different setting.
  --
  -- Each optional part contributes ", part" only when it has content; the
  -- leading separator is then stripped. That way a record with no house number
  -- reads "Brgy. Landayan, City of San Pedro, Laguna 4023" rather than
  -- ", , Brgy. Landayan, ...".
  -- Assembled with || and coalesce only. concat_ws sat here first and Postgres
  -- refused the column: concat_ws is STABLE rather than IMMUTABLE because it
  -- accepts any type and calls type-output functions, which can be
  -- locale-dependent. A generated column has to be immutable.
  address       text generated always as (
                  btrim(ltrim(
                    coalesce(', ' || nullif(btrim(coalesce(house_no, '') || ' ' || coalesce(street, '')), ''), '') ||
                    coalesce(', ' || nullif(btrim(coalesce(subdivision, '')), ''), '') ||
                    ', Brgy. ' || barangay ||
                    ', ' || city ||
                    ', ' || province || ' ' || postal_code
                  , ', '))
                ) stored,
  contact       text,
  email         citext,
  status        borrower_status not null default 'Approved',
  created_from  text        references loan_applications(ref) on update cascade,
  settled_at    timestamptz,
  archived_at   timestamptz,
  anonymised_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index borrowers_status_idx on borrowers (status);
create index borrowers_name_idx   on borrowers (lower(btrim(full_name)));

create sequence borrower_ref_seq;
create or replace function next_borrower_ref() returns text
language sql volatile as $$
  select 'BRW-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('borrower_ref_seq')::text, 4, '0');
$$;
alter table borrowers alter column borrower_ref set default next_borrower_ref();

-- An application belongs to a borrower once approved.
alter table loan_applications add column borrower_id bigint references borrowers(id) on delete set null;
create index apps_borrower_fk_idx on loan_applications (borrower_id);

-- ─── DISBURSEMENT ────────────────────────────────────────────────────────────
alter table repayments
  add column borrower_id   bigint references borrowers(id) on delete set null,
  add column released_on   date,
  add column maturity_date date,
  add column term_months   int check (term_months in (6,12,18,24)),
  add column method        text not null default 'Cash';

-- ─── PAYMENT SCHEDULE ────────────────────────────────────────────────────────
-- Zero-interest, so instalments are a straight division with the final one
-- absorbing the rounding remainder. The constraint below is what guarantees
-- that: a schedule whose instalments do not sum to the principal leaves a few
-- pesos outstanding on a settled loan, which makes an entire ledger look wrong.
create table payment_schedules (
  id           bigserial primary key,
  repayment_id bigint      not null references repayments(id) on delete cascade,
  instalment   int         not null check (instalment > 0),
  due_date     date        not null,
  amount       numeric(12,2) not null check (amount > 0),
  paid_amount  numeric(12,2) not null default 0 check (paid_amount >= 0),
  status       instalment_status not null default 'Pending',
  paid_on      date,
  unique (repayment_id, instalment),
  constraint not_overpaid check (paid_amount <= amount),
  constraint status_matches_amount check (
    (status = 'Paid'    and paid_amount = amount) or
    (status = 'Partial' and paid_amount > 0 and paid_amount < amount) or
    (status = 'Pending' and paid_amount = 0) or
    (status = 'Waived')
  )
);
create index sched_repay_idx on payment_schedules (repayment_id, instalment);
create index sched_due_idx   on payment_schedules (due_date) where status <> 'Paid';

-- Arrears become a query rather than a calculation repeated in every client.
create or replace view v_arrears as
select s.repayment_id, r.ref, r.borrower_id, b.full_name, b.barangay,
       count(*)                          as overdue_instalments,
       sum(s.amount - s.paid_amount)     as overdue_amount,
       min(s.due_date)                   as oldest_due,
       current_date - min(s.due_date)    as days_in_arrears
from payment_schedules s
join repayments r on r.id = s.repayment_id
left join borrowers b on b.id = r.borrower_id
where s.status <> 'Paid' and s.due_date < current_date
group by s.repayment_id, r.ref, r.borrower_id, b.full_name, b.barangay;

-- The schedule must account for the principal exactly. Checked on the whole set
-- rather than per row, since only the sum is meaningful.
create or replace function assert_schedule_totals() returns trigger
language plpgsql as $$
declare total numeric(12,2); principal numeric(12,2);
begin
  select sum(amount) into total from payment_schedules
    where repayment_id = coalesce(new.repayment_id, old.repayment_id);
  select loaned into principal from repayments
    where id = coalesce(new.repayment_id, old.repayment_id);
  if total is not null and principal is not null and abs(total - principal) > 0.01 then
    raise exception 'Schedule totals % but the principal is %', total, principal
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger t_schedule_totals
  after insert or update or delete on payment_schedules
  deferrable initially deferred
  for each row execute function assert_schedule_totals();

-- ─── COLLECTION RUNS ─────────────────────────────────────────────────────────
-- A field round. Payments still stand alone — the run groups them for
-- reconciliation, it does not own them, so a run that fails halfway leaves
-- every successful payment intact.
create table collection_runs (
  id           bigserial primary key,
  run_ref      text        not null unique,
  collected_on date        not null,
  collector    text        not null,
  method       text        not null default 'Cash',
  notes        text,
  posted_by    text        not null,
  posted_at    timestamptz not null default now()
);

-- "Not in the future" belongs in a trigger, not a check constraint.
--
-- Postgres permits current_date inside CHECK, but the constraint is re-evaluated
-- whenever a row is validated — so a run legitimately recorded today fails the
-- check tomorrow, and restoring a backup or running ALTER TABLE ... VALIDATE
-- breaks on data that was correct when it was written. A constraint must be a
-- statement about the row, not about when you happen to look at it.
create or replace function collection_run_not_future() returns trigger
language plpgsql as $$
begin
  if new.collected_on > current_date then
    raise exception 'A collection run cannot be dated in the future (%).', new.collected_on
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger t_run_not_future before insert or update of collected_on on collection_runs
  for each row execute function collection_run_not_future();
alter table payments add column collection_run_id bigint references collection_runs(id) on delete set null;
create index payments_run_idx on payments (collection_run_id);

create sequence collection_run_seq;
create or replace function next_run_ref() returns text
language sql volatile as $$
  select 'RUN-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('collection_run_seq')::text, 6, '0');
$$;
alter table collection_runs alter column run_ref set default next_run_ref();

-- ─── RETENTION ───────────────────────────────────────────────────────────────
-- Settled borrowers are archived, not deleted, and eventually anonymised.
-- Deleting the row would satisfy the Data Privacy Act and destroy the
-- programme's own history — the collection rates and barangay performance that
-- justify its next budget. Clearing the identifying columns satisfies both:
-- no identifiable person remains, every figure survives.
--
-- The retention period is a policy decision for the cooperative, not a
-- technical one. It is a parameter here so it can be set from that policy.
create or replace function anonymise_borrower(p_borrower_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update borrowers set
    full_name = 'Anonymised borrower ' || borrower_ref,
    house_no = null, street = null, subdivision = null,
    contact = null, email = null, business = null,
    status = 'Archived', anonymised_at = now()
  where id = p_borrower_id and anonymised_at is null;

  update loan_applications set
    full_name = 'Anonymised', house_no = null, street = null,
    subdivision = null, contact = null, email = null,
    latitude = null, longitude = null
  where borrower_id = p_borrower_id;
end $$;

create or replace function borrowers_due_for_anonymisation(p_years int default 5)
returns table (id bigint, borrower_ref text, settled_at timestamptz)
language sql stable as $$
  select id, borrower_ref, settled_at from borrowers
  where status in ('Settled','Archived')
    and anonymised_at is null
    and settled_at is not null
    and settled_at < now() - make_interval(years => p_years);
$$;

-- ─── RLS FOR THE NEW TABLES ──────────────────────────────────────────────────
alter table borrowers         enable row level security;
alter table payment_schedules enable row level security;
alter table collection_runs   enable row level security;

create policy borrowers_read on borrowers for select
  using (is_staff() or user_id = (select id from users where auth_uid = auth.uid()));
create policy borrowers_write on borrowers for insert
  with check (has_role('coop_officer','lgu_admin'));
create policy borrowers_update on borrowers for update
  using (has_role('coop_officer','lgu_admin'))
  with check (has_role('coop_officer','lgu_admin'));

create policy sched_read on payment_schedules for select
  using (is_staff() or exists (
    select 1 from repayments r
    join loan_applications a on a.id = r.application_id
    where r.id = payment_schedules.repayment_id
      and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));
create policy sched_write on payment_schedules for all
  using (has_role('coop_officer','lgu_admin'))
  with check (has_role('coop_officer','lgu_admin'));

create policy runs_read  on collection_runs for select using (is_staff());
create policy runs_write on collection_runs for insert
  with check (has_role('coop_officer','lgu_admin'));

create trigger t_borrowers_touch before update on borrowers
  for each row execute function touch_updated_at();

commit;

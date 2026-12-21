-- 025 · The follow-up log for late payments (R8, 21 Dec 2026).
--
-- Why: an officer who calls a borrower about a late payment, or hears "I will pay on Friday",
-- had nowhere to write it down, so the next officer started from nothing and a broken promise
-- looked the same as a loan nobody had called about. Each contact (call, visit, message, note)
-- and each promise to pay is now an entry of its own: what was done, what happened, who, when,
-- and when the case comes back.
--
-- What is NOT stored: whether a promise was kept. That is worked out from the payments
-- (src/lib/delinquency.js, promiseStatusOf), so it cannot be typed in or left out of date.
--
-- log_collection_action() is the only way to add an entry. Entries are never edited or removed
-- (a trigger refuses it, the service key included); a correction is a new entry.
-- Entries are internal: staff read them, the borrower does not.
--
-- The rules in log_collection_action() repeat checkCollectionAction() in the same file, so a
-- request that skips the API is held to the same rules.
--
-- Additive. Reversible while no entry exists: see rollback/025_down.sql.
begin;

create table if not exists collection_actions (
  id                bigserial     primary key,
  repayment_id      bigint        not null references repayments(id) on delete restrict,
  action_type       text          not null check (action_type in ('call', 'visit', 'message', 'promise', 'note')),
  outcome           text          check (outcome in ('reached', 'no_answer', 'wrong_number', 'refused', 'other')),
  note              text          check (note is null or length(btrim(note)) between 3 and 500),
  promised_date     date,
  promised_amount   numeric(12,2) check (promised_amount is null or (promised_amount > 0 and promised_amount <= 100000)),
  next_action_date  date          not null,
  logged_on         date          not null default ((now() at time zone 'Asia/Manila')::date),
  logged_by         text          not null,
  logged_by_user_id bigint        references users(id) on delete set null,
  created_at        timestamptz   not null default now(),
  -- a promise carries its date and amount, and nothing else does
  constraint promise_has_date_and_amount
    check ((action_type = 'promise') = (promised_date is not null and promised_amount is not null)),
  -- a call, visit or message says what happened; a promise or note does not
  constraint contact_has_outcome
    check ((action_type in ('call', 'visit', 'message')) = (outcome is not null)),
  constraint note_type_has_note check (action_type <> 'note' or note is not null),
  constraint next_action_not_before_log check (next_action_date >= logged_on)
);
create index if not exists collection_actions_repayment_idx on collection_actions (repayment_id, created_at desc);
create index if not exists collection_actions_next_idx on collection_actions (next_action_date);

alter table collection_actions enable row level security;
-- Staff read them (the Councilor too, read-only). Borrowers do not: these are the City's working notes.
drop policy if exists collection_actions_read on collection_actions;
create policy collection_actions_read on collection_actions for select using (is_staff());
-- No insert, update or delete policy: entries are written by log_collection_action() only.

-- 022: each new table gives its own grant. Reading is all the API roles need; the function that
-- writes runs as the table's owner.
grant select on table collection_actions to authenticated, service_role;
grant usage, select on sequence collection_actions_id_seq to authenticated, service_role;

create or replace function collection_actions_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'A follow-up entry is history and is not changed. Add a new entry to correct it.' using errcode = '42501';
end $$;
drop trigger if exists t_collection_actions_immutable on collection_actions;
create trigger t_collection_actions_immutable before update or delete on collection_actions
  for each row execute function collection_actions_immutable();

create or replace function log_collection_action(
  p_repayment bigint, p_type text, p_outcome text, p_note text,
  p_promised_date date, p_promised_amount numeric, p_next_action_date date)
returns collection_actions
language plpgsql security definer set search_path = public as $$
declare
  r repayments; me users := audit_actor(); row collection_actions;
  today date := (now() at time zone 'Asia/Manila')::date;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  amount numeric := round(p_promised_amount, 2);
  nxt date := p_next_action_date;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can log a follow-up.' using errcode = '42501';
  end if;
  if me.id is null then
    raise exception 'A follow-up is logged by a named person.' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('call', 'visit', 'message', 'promise', 'note') then
    raise exception 'Choose what was done: call, visit, message, promise to pay or note.' using errcode = 'check_violation';
  end if;
  if note is not null and length(note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = 'check_violation';
  end if;
  if p_type in ('call', 'visit', 'message') then
    if p_outcome is null or p_outcome not in ('reached', 'no_answer', 'wrong_number', 'refused', 'other') then
      raise exception 'Choose what happened.' using errcode = 'check_violation';
    end if;
    if p_outcome in ('refused', 'other') and coalesce(length(note), 0) < 3 then
      raise exception 'Add a short note about what was said.' using errcode = 'check_violation';
    end if;
    if p_promised_date is not null or p_promised_amount is not null then
      raise exception 'A promise is logged as a promise to pay.' using errcode = 'check_violation';
    end if;
  elsif p_type = 'note' then
    if p_outcome is not null or p_promised_date is not null or p_promised_amount is not null then
      raise exception 'A note has no outcome or promise.' using errcode = 'check_violation';
    end if;
    if coalesce(length(note), 0) < 3 then
      raise exception 'Write the note (at least 3 characters).' using errcode = 'check_violation';
    end if;
  else
    if p_outcome is not null then
      raise exception 'A promise to pay has no outcome.' using errcode = 'check_violation';
    end if;
    if p_promised_date is null then
      raise exception 'Enter the date the borrower promised to pay.' using errcode = 'check_violation';
    end if;
    if p_promised_date < today then
      raise exception 'The promised date cannot be in the past.' using errcode = 'check_violation';
    end if;
    if p_promised_date > today + 90 then
      raise exception 'A promise more than 90 days away is not a promise to follow up. Choose a nearer date.' using errcode = 'check_violation';
    end if;
    if amount is null or amount <= 0 or amount > 100000 then
      raise exception 'Enter the amount the borrower promised to pay.' using errcode = 'check_violation';
    end if;
  end if;
  if nxt is not null then
    if nxt < today then raise exception 'The follow-up date cannot be in the past.' using errcode = 'check_violation'; end if;
    if nxt > today + 180 then raise exception 'Choose a nearer follow-up date.' using errcode = 'check_violation'; end if;
  else
    -- Every entry says when the case comes back, so a loan never drops off the list after one call.
    nxt := case when p_type = 'promise' then p_promised_date + 1 else today + 3 end;
  end if;

  select * into r from repayments where id = p_repayment for update;
  if r.id is null then raise exception 'Loan account not found.' using errcode = 'no_data_found'; end if;
  if r.status = 'Closed' or r.balance <= 0 then
    raise exception 'This loan is paid in full. There is nothing to follow up.' using errcode = 'check_violation';
  end if;

  insert into collection_actions (repayment_id, action_type, outcome, note, promised_date, promised_amount,
                                  next_action_date, logged_on, logged_by, logged_by_user_id)
  values (r.id, p_type, p_outcome, note,
          case when p_type = 'promise' then p_promised_date end,
          case when p_type = 'promise' then amount end,
          nxt, today, coalesce(me.full_name, 'System'), me.id)
  returning * into row;
  return row;
end $$;
revoke all on function log_collection_action(bigint, text, text, text, date, numeric, date) from public;
grant execute on function log_collection_action(bigint, text, text, text, date, numeric, date) to authenticated;

-- 013's data-change trail covers the follow-up log too.
drop trigger if exists t_audit_row_change on collection_actions;
create trigger t_audit_row_change after insert or update or delete on collection_actions
  for each row execute function audit_row_change();

commit;

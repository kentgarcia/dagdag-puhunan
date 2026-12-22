-- 030 · "I need help paying" (R8-A6, 22 Dec 2026).
--
-- Why: a borrower who cannot pay had nowhere to say so except to wait for a call. Now the borrower page has a
-- button that sends the office a request: what kind of help (more time, smaller payments, cannot pay right
-- now, something else) and an optional message. An officer answers it, with a reason the borrower can read.
--
-- What this does NOT do: change the schedule. An approved request is a promise to arrange something with the
-- borrower, not a new schedule. Moving the due dates of instalments already missed is a restructuring decision
-- the City has not made (D-J), so nothing here touches payment_schedules or the penalty.
--
-- One request waits at a time per loan (a unique index). A request, once answered, stays on record: it cannot be
-- edited or removed (a trigger refuses it, the service key included), and the answer can only be written once,
-- by answer_hardship().
--
-- request_hardship() checks the person the session names (the service key acts for a named user, 013): it must
-- be the borrower the loan belongs to. answer_hardship() is for the Coop Officer or the LGU Admin.
--
-- Additive. Reversible while no request exists: see rollback/030_down.sql.
begin;

create table if not exists hardship_requests (
  id                   bigserial     primary key,
  repayment_id         bigint        not null references repayments(id) on delete restrict,
  help                 text          not null check (help in ('more_time', 'smaller_payments', 'cannot_pay_now', 'other')),
  message              text          check (message is null or length(btrim(message)) between 3 and 500),
  status               text          not null default 'Open' check (status in ('Open', 'Answered')),
  requested_on         date          not null default ((now() at time zone 'Asia/Manila')::date),
  requested_by         text          not null,
  requested_by_user_id bigint        references users(id) on delete set null,
  response             text          check (response in ('will_contact', 'agreed', 'declined')),
  response_note        text          check (response_note is null or length(btrim(response_note)) between 5 and 500),
  answered_on          date,
  answered_by          text,
  answered_by_user_id  bigint        references users(id) on delete set null,
  created_at           timestamptz   not null default now(),
  constraint hardship_other_needs_message check (help <> 'other' or message is not null),
  constraint hardship_answer_complete
    check ((status = 'Answered') = (response is not null and response_note is not null and answered_on is not null and answered_by is not null))
);
-- One request waits for the office at a time.
create unique index if not exists hardship_one_open on hardship_requests (repayment_id) where status = 'Open';
create index if not exists hardship_repayment_idx on hardship_requests (repayment_id, created_at desc);

alter table hardship_requests enable row level security;
-- Readable by whoever can read the loan (the subquery runs under repayments' own policy): the borrower sees their own
-- requests and the answers, staff see all.
drop policy if exists hardship_read on hardship_requests;
create policy hardship_read on hardship_requests for select
  using (exists (select 1 from repayments r where r.id = hardship_requests.repayment_id));
-- No insert, update or delete policy: written by request_hardship() and answer_hardship() only.

-- 022: each new table gives its own grant.
grant select on table hardship_requests to authenticated, service_role;
grant usage, select on sequence hardship_requests_id_seq to authenticated, service_role;

create or replace function hardship_requests_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A request for help is history and is not removed.' using errcode = '42501';
  end if;
  if old.status = 'Open' and new.status = 'Answered' and coalesce(current_setting('dp.answering_hardship', true), '') = 'on'
     and new.repayment_id = old.repayment_id and new.help = old.help and new.message is not distinct from old.message
     and new.requested_by_user_id is not distinct from old.requested_by_user_id and new.requested_on = old.requested_on then
    return new;
  end if;
  raise exception 'A request for help is answered once, with answer_hardship(), and is not otherwise changed.' using errcode = '42501';
end $$;
drop trigger if exists t_hardship_requests_guard on hardship_requests;
create trigger t_hardship_requests_guard before update or delete on hardship_requests
  for each row execute function hardship_requests_guard();

create or replace function request_hardship(p_repayment bigint, p_help text, p_message text)
returns hardship_requests
language plpgsql security definer set search_path = public as $$
declare
  r repayments; me users := audit_actor(); row hardship_requests;
  msg text := nullif(btrim(coalesce(p_message, '')), '');
begin
  if me.id is null or me.role::text <> 'msme_borrower' then
    raise exception 'Only the borrower can ask for help with their own loan.' using errcode = '42501';
  end if;
  if p_help is null or p_help not in ('more_time', 'smaller_payments', 'cannot_pay_now', 'other') then
    raise exception 'Choose the kind of help you need.' using errcode = 'check_violation';
  end if;
  if msg is not null and length(msg) > 500 then
    raise exception 'Keep the message to 500 characters.' using errcode = 'check_violation';
  end if;
  if p_help = 'other' and coalesce(length(msg), 0) < 3 then
    raise exception 'Tell the office what kind of help you need (at least 3 characters).' using errcode = 'check_violation';
  end if;

  select * into r from repayments where id = p_repayment for update;
  if r.id is null or not exists (select 1 from loan_applications a where a.ref = r.ref and a.borrower_user_id = me.id) then
    raise exception 'Only the borrower can ask for help with their own loan.' using errcode = '42501';
  end if;
  if r.status = 'Closed' or r.balance <= 0 then
    raise exception 'This loan is paid in full. There is nothing to ask help with.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from hardship_requests h where h.repayment_id = r.id and h.status = 'Open') then
    raise exception 'You already have a request waiting for the office. The answer will appear here.' using errcode = 'check_violation';
  end if;

  insert into hardship_requests (repayment_id, help, message, requested_by, requested_by_user_id)
  values (r.id, p_help, msg, coalesce(me.full_name, 'Borrower'), me.id)
  returning * into row;
  return row;
end $$;
revoke all on function request_hardship(bigint, text, text) from public;
grant execute on function request_hardship(bigint, text, text) to authenticated;

create or replace function answer_hardship(p_id bigint, p_response text, p_note text)
returns hardship_requests
language plpgsql security definer set search_path = public as $$
declare
  h hardship_requests; me users := audit_actor();
  note text := btrim(coalesce(p_note, ''));
begin
  if me.id is null or me.role::text not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can answer a request for help.' using errcode = '42501';
  end if;
  if p_response is null or p_response not in ('will_contact', 'agreed', 'declined') then
    raise exception 'Choose the answer: we will contact you, agreed, or not approved.' using errcode = 'check_violation';
  end if;
  if length(note) < 5 then
    raise exception 'Write the reason or the next step the borrower will read (at least 5 characters).' using errcode = 'check_violation';
  end if;
  if length(note) > 500 then
    raise exception 'Keep the answer to 500 characters.' using errcode = 'check_violation';
  end if;

  select * into h from hardship_requests where id = p_id for update;
  if h.id is null then raise exception 'Request not found.' using errcode = 'no_data_found'; end if;
  if h.status <> 'Open' then
    raise exception 'This request was already answered.' using errcode = 'check_violation';
  end if;

  perform set_config('dp.answering_hardship', 'on', true);
  update hardship_requests
     set status = 'Answered', response = p_response, response_note = note,
         answered_on = ((now() at time zone 'Asia/Manila')::date),
         answered_by = coalesce(me.full_name, 'System'), answered_by_user_id = me.id
   where id = h.id returning * into h;
  perform set_config('dp.answering_hardship', '', true);
  return h;
end $$;
revoke all on function answer_hardship(bigint, text, text) from public;
grant execute on function answer_hardship(bigint, text, text) to authenticated;

-- 013's data-change trail covers requests too.
drop trigger if exists t_audit_row_change on hardship_requests;
create trigger t_audit_row_change after insert or update or delete on hardship_requests
  for each row execute function audit_row_change();

commit;

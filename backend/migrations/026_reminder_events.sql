-- 026 · Payment reminders, raised when staff sign in (R8, 21 Dec 2026).
--
-- Why: nothing in the system warned anyone before a payment fell due, or told staff that a loan had
-- reached a worse stage of lateness. A daily job needs a scheduler this deployment does not have, so
-- the reminders are worked out when a Coop Officer or LGU Admin signs in (POST /api/loans/reminders).
--
-- Each thing a loan can say is an event with a kind and a key (src/lib/delinquency.js, reminderEventsOf):
--   due_soon / due_today  keyed by the due date;   stage  keyed by the stage and the first missed due date.
-- reminder_events holds one row per event, unique on (loan, kind, key). run_reminders() inserts the
-- events and, for the ones that were NEW, writes the notifications in the same transaction: the borrower's
-- own notice for a payment coming up, and one summary notice for each Coop Officer and LGU Admin.
-- So however many people sign in, and however often the browser retries, an event is announced once; a
-- gap of days between sign-ins gives one notice per event, not one per missed day. An event that was
-- recorded without a notice (a stage reached long ago) is never announced later.
--
-- Nothing is sent outside the system: no email, no text message.
--
-- Additive. Reversible: see rollback/026_down.sql.
begin;

create table if not exists reminder_events (
  id           bigserial   primary key,
  repayment_id bigint      not null references repayments(id) on delete cascade,
  kind         text        not null check (kind in ('due_soon', 'due_today', 'stage')),
  event_key    text        not null check (length(event_key) between 1 and 40),
  announced    boolean     not null,
  created_on   date        not null default ((now() at time zone 'Asia/Manila')::date),
  created_at   timestamptz not null default now(),
  unique (repayment_id, kind, event_key)
);

alter table reminder_events enable row level security;
-- Staff can read the log; nobody writes to it except run_reminders().
drop policy if exists reminder_events_read on reminder_events;
create policy reminder_events_read on reminder_events for select using (is_staff());

-- 022: each new table gives its own grant. The function that writes runs as the table's owner.
grant select on table reminder_events to authenticated, service_role;
grant usage, select on sequence reminder_events_id_seq to authenticated, service_role;

-- p_events: [{ repayment_id, kind, key, announce, bucket, borrower_user_id?, title?, message? }]
-- p_digest: { title, order: [bucket...], lines: { bucket: [one, many] } }  (the wording lives in the API)
create or replace function run_reminders(p_events jsonb, p_digest jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  e jsonb; new_id bigint; counts jsonb := '{}'::jsonb; b text; n int; line text;
  parts text[] := '{}'; recorded int := 0; announced int := 0; borrowers int := 0; staff int := 0; msg text;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can raise payment reminders.' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'Reminder events must be a list.' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_events) > 5000 then
    raise exception 'Too many reminder events in one run.' using errcode = 'check_violation';
  end if;

  for e in select * from jsonb_array_elements(p_events) loop
    insert into reminder_events (repayment_id, kind, event_key, announced)
    values ((e ->> 'repayment_id')::bigint, e ->> 'kind', e ->> 'key', coalesce((e ->> 'announce')::boolean, false))
    on conflict (repayment_id, kind, event_key) do nothing
    returning id into new_id;
    if new_id is null then continue; end if;               -- raised before
    recorded := recorded + 1;
    if coalesce((e ->> 'announce')::boolean, false) then
      announced := announced + 1;
      b := coalesce(e ->> 'bucket', e ->> 'kind');
      counts := jsonb_set(counts, array[b], to_jsonb(coalesce((counts ->> b)::int, 0) + 1));
      if (e ->> 'borrower_user_id') is not null and (e ->> 'title') is not null and (e ->> 'message') is not null then
        insert into notifications (user_id, type, title, message, module, record_id, record_label, priority)
        values ((e ->> 'borrower_user_id')::bigint, 'deadline', left(e ->> 'title', 120), left(e ->> 'message', 400), 'accounts',
                (e ->> 'repayment_id')::bigint, left(coalesce(e ->> 'ref', ''), 40), 'Normal');
        borrowers := borrowers + 1;
      end if;
    end if;
  end loop;

  -- one summary for each Coop Officer and LGU Admin, only when this run announced something
  for b in select jsonb_array_elements_text(p_digest -> 'order') loop
    n := coalesce((counts ->> b)::int, 0);
    if n > 0 then
      line := p_digest -> 'lines' -> b ->> (case when n = 1 then 0 else 1 end);
      parts := parts || replace(line, '{n}', n::text);
    end if;
  end loop;
  if cardinality(parts) > 0 then
    msg := array_to_string(parts, '; ') || '.';
    insert into notifications (user_id, type, title, message, module, priority)
    select u.id, 'deadline', left(coalesce(p_digest ->> 'title', 'Payment reminders'), 120), left(msg, 400), 'collections', 'Normal'
      from users u where u.role in ('coop_officer', 'lgu_admin') and u.status = 'Active';
    get diagnostics staff = row_count;
    insert into audit_logs (full_name, role, module, action)
    values ('System (reminders)', 'system', 'Collections', 'Payment reminders raised at sign-in: ' || msg);
  end if;
  return jsonb_build_object('recorded', recorded, 'announced', announced, 'borrowers', borrowers, 'staff', staff);
end $$;
revoke all on function run_reminders(jsonb, jsonb) from public;
grant execute on function run_reminders(jsonb, jsonb) to authenticated;

commit;

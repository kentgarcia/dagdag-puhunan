-- 012 · Usability audit implementation (IMP-01, IMP-02, IMP-08, IMP-09, IMP-22)
--
-- 1. IMP-01 · The credit investigation recommends; the LGU Admin decides.
--    Submitting a CI report no longer moves the application. The officer's
--    recommendation is kept on the application (who and when come from the
--    session, never the request), and only the LGU Admin may set Approved,
--    Rejected or Released. Approval also needs a recommendation on file: either
--    a completed ci_investigations row or the application's own ci_recommendation.
-- 2. IMP-09 · A release records how the money was given out. Non-cash releases
--    need a reference (3 to 60 characters). Checked on new and changed rows only
--    (NOT VALID), so no existing row is touched or re-checked.
-- 3. IMP-02 · Overdue follows the calendar. mark_overdue_loans() marks a loan
--    Overdue from the day after an instalment falls due unpaid, and returns it to
--    Active once nothing past is unpaid. Penalties stay manual. Each change is
--    written to the audit log as "System (due-date check)".
-- 4. IMP-08 · A replaced document is kept, marked superseded, with the reason.
--    supersede_document() is the only way to set those columns.
-- 5. IMP-22 · The System Administrator's message for first-time borrowers on the
--    sign-in page ("apply at the office"), readable before sign-in.
--
-- Who the rules apply to: client sessions (roles anon and authenticated). The
-- API's service connection, which acts after its own capability check, is not
-- re-checked here, the same way 008 treats it.
--
-- Additive and reversible: see rollback/012_down.sql. No existing row changes.
begin;

-- ─── 1. CI RECOMMENDATION AND THE DECISION ──────────────────────────────────
alter table loan_applications
  add column if not exists ci_recommendation  text check (ci_recommendation is null or length(btrim(ci_recommendation)) between 3 and 80),
  add column if not exists ci_recommended_by  text,
  add column if not exists ci_recommended_at  timestamptz;

-- Read from the session's role setting, not current_user: inside a SECURITY
-- DEFINER function current_user is the function's owner. PostgREST sets this
-- to anon or authenticated for client requests and to service_role for the API.
create or replace function is_client_session() returns boolean
language sql stable as $$ select coalesce(current_setting('role', true), 'none') in ('anon', 'authenticated') $$;

-- The recommendation is the investigating officer's. Who and when are taken from
-- the session so they cannot be typed in.
create or replace function ci_recommendation_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me users;
begin
  if new.ci_recommendation is not distinct from old.ci_recommendation then
    new.ci_recommended_by := old.ci_recommended_by;
    new.ci_recommended_at := old.ci_recommended_at;
    return new;
  end if;
  if is_client_session() and coalesce(current_role_name()::text, '') <> 'coop_officer' then
    raise exception 'Only the Coop Officer who investigates can record the CI recommendation.' using errcode = '42501';
  end if;
  if old.status::text <> 'Under CI' then
    raise exception 'A CI recommendation can only be recorded while the application is Under CI.' using errcode = 'check_violation';
  end if;
  select * into me from users where auth_uid = auth.uid();
  new.ci_recommended_by := coalesce(me.full_name, new.ci_recommended_by, 'System');
  new.ci_recommended_at := now();
  return new;
end $$;
drop trigger if exists t_ci_recommendation_guard on loan_applications;
create trigger t_ci_recommendation_guard before update of ci_recommendation, ci_recommended_by, ci_recommended_at on loan_applications
  for each row execute function ci_recommendation_guard();

create or replace function decision_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is not distinct from old.status
     or new.status::text not in ('Approved', 'Rejected', 'Released') then
    return new;
  end if;
  if is_client_session() and coalesce(current_role_name()::text, '') <> 'lgu_admin' then
    raise exception 'Only the LGU Admin can set an application to %.', new.status using errcode = '42501';
  end if;
  if new.status::text = 'Approved'
     and new.ci_recommendation is null
     and not exists (select 1 from ci_investigations i
                     where i.application_ref = new.ref and i.completed_at is not null and i.recommendation is not null) then
    raise exception 'Approve only after the credit investigation has been submitted with a recommendation.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists t_decision_guard on loan_applications;
create trigger t_decision_guard before update of status on loan_applications
  for each row execute function decision_guard();

-- ─── 2. HOW THE MONEY WAS RELEASED ──────────────────────────────────────────
alter table repayments add column if not exists disbursement_reference text;
alter table repayments drop constraint if exists disbursement_reference_shape;
alter table repayments add constraint disbursement_reference_shape check (
  (disbursement_reference is null or length(btrim(disbursement_reference)) between 3 and 60)
  and (coalesce(method, 'Cash') = 'Cash' or disbursement_reference is not null)
) not valid;

-- ─── 3. OVERDUE FOLLOWS THE CALENDAR ────────────────────────────────────────
-- The earliest instalment past its due date and not fully paid. A loan without
-- a schedule (recorded before 003) falls back to its single due date.
create or replace function first_missed_due(p_repayment bigint, p_today date default current_date) returns date
language sql stable security definer set search_path = public as $$
  select case
    when r.balance <= 0 or r.status = 'Closed' then null
    when exists (select 1 from payment_schedules s where s.repayment_id = r.id) then
      (select min(s.due_date) from payment_schedules s
        where s.repayment_id = r.id and s.due_date < p_today and s.status in ('Pending', 'Partial'))
    when r.due_date < p_today then r.due_date
    else null end
  from repayments r where r.id = p_repayment;
$$;

create or replace function mark_overdue_loans(p_today date default current_date) returns int
language plpgsql security definer set search_path = public as $$
declare r record; missed date; n int := 0;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('lgu_admin', 'coop_officer', 'super_admin') then
    raise exception 'Only programme staff can run the due-date check.' using errcode = '42501';
  end if;
  for r in select rp.id, rp.ref, rp.status, a.status as app_status
           from repayments rp join loan_applications a on a.ref = rp.ref
           where rp.status <> 'Closed' loop
    missed := first_missed_due(r.id, p_today);
    if missed is not null and r.status <> 'Overdue' then
      update repayments set status = 'Overdue' where id = r.id;
      -- Released moves to Active before Overdue: the transition rule (001) has no shortcut.
      if r.app_status = 'Released' then update loan_applications set status = 'Active' where ref = r.ref; end if;
      if r.app_status in ('Released', 'Active') then update loan_applications set status = 'Overdue' where ref = r.ref; end if;
      insert into audit_logs (full_name, role, module, action, record)
      values ('System (due-date check)', 'system', 'Collections', 'Marked overdue automatically — instalment due ' || missed || ' unpaid', r.ref);
      n := n + 1;
    elsif missed is null and r.status = 'Overdue' then
      update repayments set status = 'Active' where id = r.id;
      if r.app_status = 'Overdue' then update loan_applications set status = 'Active' where ref = r.ref; end if;
      insert into audit_logs (full_name, role, module, action, record)
      values ('System (due-date check)', 'system', 'Collections', 'Returned to Active automatically — no unpaid past instalment', r.ref);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function mark_overdue_loans(date) from public;
grant execute on function mark_overdue_loans(date) to authenticated;

-- ─── 4. REPLACED DOCUMENTS ARE KEPT ─────────────────────────────────────────
alter table documents
  add column if not exists superseded_by     bigint references documents(id),
  add column if not exists superseded_at     timestamptz,
  add column if not exists superseded_reason text;

-- documents has no update policy, so a client cannot set these columns directly.
create or replace function supersede_document(p_old bigint, p_new bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o documents; n documents; ref text; me users;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only programme staff can replace a document.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Say why the document is being replaced (at least 5 characters).' using errcode = 'check_violation';
  end if;
  select * into o from documents where id = p_old;
  select * into n from documents where id = p_new;
  if o.id is null or n.id is null or o.id = n.id or o.application_id is distinct from n.application_id or o.application_id is null then
    raise exception 'Both documents must belong to the same application.' using errcode = 'check_violation';
  end if;
  if o.superseded_by is not null then
    raise exception 'That document has already been replaced.' using errcode = 'check_violation';
  end if;
  if o.doc_type = 'Thumbmark Form' then
    raise exception 'The thumbmarked form cannot be replaced.' using errcode = 'check_violation';
  end if;
  select a.ref into ref from loan_applications a where a.id = o.application_id;
  if not file_changeable(ref) then
    raise exception 'This file is locked. Send an edit request to the approving officer to change it.' using errcode = '42501';
  end if;
  update documents set superseded_by = p_new, superseded_at = now(), superseded_reason = btrim(p_reason) where id = p_old;
  select * into me from users where auth_uid = auth.uid();
  insert into audit_logs (user_id, full_name, username, role, module, action, record, previous_value, updated_value)
  values (me.id, coalesce(me.full_name, 'System'), me.username, me.role::text, 'Applications',
          'Replaced document: ' || o.doc_type, ref, o.file_name, n.file_name || ' — ' || btrim(p_reason));
end $$;
revoke all on function supersede_document(bigint, bigint, text) from public;
grant execute on function supersede_document(bigint, bigint, text) to authenticated;

-- ─── 5. THE FIRST-TIME BORROWER MESSAGE ─────────────────────────────────────
insert into system_settings (key, value) values ('first_time_message', '""'::jsonb)
on conflict (key) do nothing;

drop policy if exists settings_public_read  on system_settings;
drop policy if exists settings_super_update on system_settings;
create policy settings_public_read on system_settings for select
  using (key in ('borrower_accounts_enabled', 'borrower_accounts_message', 'first_time_message'));
create policy settings_super_update on system_settings for update
  using (has_role('super_admin'))
  with check (has_role('super_admin') and key in ('borrower_accounts_enabled', 'borrower_accounts_message', 'first_time_message'));

create or replace function system_settings_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me users;
begin
  if new.key is distinct from old.key then
    raise exception 'A setting key cannot be renamed.' using errcode = 'check_violation';
  end if;
  if new.key = 'borrower_accounts_enabled' and jsonb_typeof(new.value) <> 'boolean' then
    raise exception 'Borrower online accounts must be set to on or off.' using errcode = 'check_violation';
  end if;
  if new.key in ('borrower_accounts_message', 'first_time_message') then
    if jsonb_typeof(new.value) <> 'string' or length(new.value #>> '{}') > 500 then
      raise exception 'The sign-in message must be text of at most 500 characters.' using errcode = 'check_violation';
    end if;
  end if;
  select * into me from users where auth_uid = auth.uid();
  new.updated_at := now();
  new.updated_by := coalesce(me.full_name, 'System');
  return new;
end $$;

create or replace function system_settings_audit() returns trigger
language plpgsql security definer set search_path = public as $$
declare me users;
begin
  if new.value is not distinct from old.value then return new; end if;
  select * into me from users where auth_uid = auth.uid();
  insert into audit_logs (user_id, full_name, username, role, module, action, record, previous_value, updated_value)
  values (me.id, coalesce(me.full_name, 'System'), me.username, me.role::text, 'System Settings',
          case new.key when 'borrower_accounts_enabled' then 'Changed borrower online accounts'
                       when 'first_time_message' then 'Edited the first-time borrower message'
                       else 'Edited the borrower sign-in message' end,
          new.key,
          case when new.key = 'borrower_accounts_enabled' then case when old.value = 'true'::jsonb then 'On' else 'Off' end
               else left(old.value #>> '{}', 200) end,
          case when new.key = 'borrower_accounts_enabled' then case when new.value = 'true'::jsonb then 'On' else 'Off' end
               else left(new.value #>> '{}', 200) end);
  return new;
end $$;

commit;

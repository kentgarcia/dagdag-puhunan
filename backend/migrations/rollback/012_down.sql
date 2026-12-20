-- Rolls back 012. Run by hand, before 011_down.
-- Removes the decision rule, the due-date check, the replace function and the
-- first-time message key, and restores 008's settings policies and functions.
--
-- KEPT on purpose, because they are records: the CI recommendation columns on
-- loan_applications, repayments.disbursement_reference and the superseded_*
-- columns on documents. Without the triggers they are plain columns. To drop
-- them as well, export them first, then run the three commented lines at the end.
begin;
drop trigger if exists t_decision_guard on loan_applications;
drop trigger if exists t_ci_recommendation_guard on loan_applications;
drop function if exists decision_guard();
drop function if exists ci_recommendation_guard();
drop function if exists mark_overdue_loans(date);
drop function if exists first_missed_due(bigint, date);
drop function if exists supersede_document(bigint, bigint, text);
alter table repayments drop constraint if exists disbursement_reference_shape;

-- The message text is kept in the audit log (every change was written there).
delete from system_settings where key = 'first_time_message';

drop policy if exists settings_public_read  on system_settings;
drop policy if exists settings_super_update on system_settings;
create policy settings_public_read on system_settings for select
  using (key in ('borrower_accounts_enabled', 'borrower_accounts_message'));
create policy settings_super_update on system_settings for update
  using (has_role('super_admin'))
  with check (has_role('super_admin') and key in ('borrower_accounts_enabled', 'borrower_accounts_message'));

-- system_settings_guard and system_settings_audit as they stood after 008.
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
  if new.key = 'borrower_accounts_message' then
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
                       else 'Edited the borrower sign-in message' end,
          new.key,
          case when new.key = 'borrower_accounts_enabled' then case when old.value = 'true'::jsonb then 'On' else 'Off' end
               else left(old.value #>> '{}', 200) end,
          case when new.key = 'borrower_accounts_enabled' then case when new.value = 'true'::jsonb then 'On' else 'Off' end
               else left(new.value #>> '{}', 200) end);
  return new;
end $$;

drop function if exists is_client_session();
commit;

-- Optional, after exporting the data:
-- alter table loan_applications drop column ci_recommendation, drop column ci_recommended_by, drop column ci_recommended_at;
-- alter table repayments drop column disbursement_reference;
-- alter table documents drop column superseded_by, drop column superseded_at, drop column superseded_reason;

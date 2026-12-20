-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 008 Borrower online accounts switch and assisted mode (R1)
--
-- 1. A system-wide setting turns borrower online accounts on or off for ALL
--    borrower accounts at once. It is a separate check: no account's own status
--    is ever changed, so turning it back on restores each borrower exactly as
--    they were (a deactivated borrower stays deactivated).
-- 2. While it is off, the database treats a borrower as having no role and no
--    visible user row, so every row-level-security policy that depends on them
--    returns nothing, even for a still-valid login token.
-- 3. Assisted mode: a Coop Officer can encode an application on a borrower's
--    behalf only through create_assisted_application(), which refuses unless a
--    thumbmarked paper form is attached in the same transaction. Direct staff
--    inserts into loan_applications are no longer permitted.
-- 4. Every change to the setting is written to the audit log by a trigger.
--
-- Additive and reversible: see rollback/008_down.sql. No existing row changes.
-- ─────────────────────────────────────────────────────────────────────────────
begin;

-- ─── SYSTEM SETTINGS ─────────────────────────────────────────────────────────
create table if not exists system_settings (
  key        text        primary key,
  value      jsonb       not null,
  updated_by text,
  updated_at timestamptz not null default now()
);

insert into system_settings (key, value) values
  ('borrower_accounts_enabled', 'true'::jsonb),
  ('borrower_accounts_message', '""'::jsonb)
on conflict (key) do nothing;

create or replace function borrower_accounts_enabled() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from system_settings
                   where key = 'borrower_accounts_enabled'), true);
$$;

alter table system_settings enable row level security;
drop policy if exists settings_public_read  on system_settings;
drop policy if exists settings_super_update on system_settings;
-- The sign-in page needs the state and the message before anyone signs in, so
-- these two keys are public. Nothing else is stored here yet.
create policy settings_public_read on system_settings for select
  using (key in ('borrower_accounts_enabled', 'borrower_accounts_message'));
create policy settings_super_update on system_settings for update
  using (has_role('super_admin'))
  with check (has_role('super_admin') and key in ('borrower_accounts_enabled', 'borrower_accounts_message'));
-- No insert or delete policy: the keys are seeded and cannot be removed.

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
  new.updated_by := coalesce(me.full_name, 'System');   -- from the session, never the request
  return new;
end $$;

drop trigger if exists t_system_settings_guard on system_settings;
create trigger t_system_settings_guard before update on system_settings
  for each row execute function system_settings_guard();

-- Every change is written to the audit log with who, the old and new values,
-- and the time. audit_logs refuses client inserts, so this runs as the owner.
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

drop trigger if exists t_system_settings_audit on system_settings;
create trigger t_system_settings_audit after update on system_settings
  for each row execute function system_settings_audit();

-- ─── THE SWITCH, ENFORCED WHERE EVERY POLICY CAN SEE IT ──────────────────────
-- While the setting is off a borrower resolves to no role, so has_role() fails.
create or replace function current_role_name() returns user_role
language sql stable security definer set search_path = public as $$
  select role from users
  where auth_uid = auth.uid() and status = 'Active'
    and (role <> 'msme_borrower' or borrower_accounts_enabled())
  limit 1;
$$;

-- Row-ownership policies find the caller with (select id from users where
-- auth_uid = auth.uid()). That subquery runs under users' own policy, so hiding
-- a borrower's own row here empties every one of those policies at once.
-- The same subquery ignored account status: a DEACTIVATED borrower whose token
-- had not expired could still read their own application straight from the
-- database. Own-row access now requires an Active account, for every role.
drop policy if exists users_self_read   on users;
drop policy if exists users_self_update on users;
create policy users_self_read on users for select
  using ((auth_uid = auth.uid() and status = 'Active'
          and (role <> 'msme_borrower' or borrower_accounts_enabled()))
         or is_staff() or has_role('super_admin'));
create policy users_self_update on users for update
  using (auth_uid = auth.uid() and status = 'Active'
         and (role <> 'msme_borrower' or borrower_accounts_enabled()))
  with check (auth_uid = auth.uid()
    and role   = (select u.role   from users u where u.auth_uid = auth.uid())
    and status = (select u.status from users u where u.auth_uid = auth.uid()));

-- ─── ASSISTED MODE ───────────────────────────────────────────────────────────
alter table loan_applications
  add column if not exists encoded_on_behalf  boolean     not null default false,
  add column if not exists encoded_by_user_id bigint      references users(id) on delete set null,
  add column if not exists encoded_at         timestamptz;
alter table documents add column if not exists witness_name text;

create table if not exists application_history (
  id             bigserial   primary key,
  application_id bigint      not null references loan_applications(id) on delete restrict,
  occurred_at    timestamptz not null default now(),
  actor_user_id  bigint      references users(id) on delete set null,
  actor_name     text        not null,
  on_behalf_of   text,
  event          text        not null
);
create index if not exists application_history_app_idx on application_history (application_id);
alter table application_history enable row level security;
drop policy if exists history_read on application_history;
create policy history_read on application_history for select
  using (is_staff() or exists (
    select 1 from loan_applications a
    where a.id = application_history.application_id
      and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));
-- No insert, update or delete policy: entries are written by the functions below.

-- Staff can no longer insert applications directly. A borrower still submits
-- their own; a Coop Officer goes through create_assisted_application(), which
-- is where the thumbmarked form is required.
drop policy if exists apps_borrower_submit on loan_applications;
create policy apps_borrower_submit on loan_applications for insert
  with check (has_role('msme_borrower')
    and borrower_user_id = (select id from users where auth_uid = auth.uid())
    and status = 'Pending'
    and encoded_on_behalf = false and encoded_by_user_id is null);

-- The thumbmarked form is consent evidence: the roles that can read the
-- application's other documents can read it, and nobody can delete it.
drop policy if exists docs_delete on documents;
create policy docs_delete on documents for delete
  using (has_role('coop_officer', 'lgu_admin') and doc_type <> 'Thumbmark Form');

-- A login, once linked to an application, cannot be re-pointed at someone else.
create or replace function application_owner_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.borrower_user_id is not null and new.borrower_user_id is distinct from old.borrower_user_id then
    raise exception 'This application is already linked to a borrower login.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists t_application_owner_guard on loan_applications;
create trigger t_application_owner_guard before update of borrower_user_id on loan_applications
  for each row execute function application_owner_guard();

-- Who may act on a borrower's behalf. The team decided on all three staff
-- roles. This is the one place the database names them; it mirrors the
-- app.encode capability, and verify-rls.js fails if the two differ.
create or replace function can_encode_on_behalf() returns boolean
language sql stable as $$
  select has_role('coop_officer', 'lgu_admin', 'city_councilor');
$$;

create or replace function create_assisted_application(p_app jsonb, p_thumbmark jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     users;
  a      loan_applications;
  mime   text := coalesce(p_thumbmark->>'mime_type', '');
  size   bigint;
begin
  select * into me from users where auth_uid = auth.uid() and status = 'Active';
  if me.id is null or not can_encode_on_behalf() then
    raise exception 'Your role cannot encode an application on a borrower''s behalf.' using errcode = '42501';
  end if;

  if p_thumbmark is null or coalesce(p_thumbmark->>'storage_path', '') = '' then
    raise exception 'Upload the scanned or photographed form with the borrower''s thumbmark before submitting.'
      using errcode = 'check_violation';
  end if;
  if mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then
    raise exception 'The thumbmarked form must be a JPG, PNG, WebP or PDF file.' using errcode = 'check_violation';
  end if;
  begin size := (p_thumbmark->>'byte_size')::bigint; exception when others then size := 0; end;
  if size is null or size < 1 or size > 8 * 1024 * 1024 then
    raise exception 'The thumbmarked form must be larger than 0 and no more than 8MB.' using errcode = 'check_violation';
  end if;

  -- Same table, same constraints and triggers as a self-submission, so the
  -- one-live-loan rule and every other business rule apply unchanged.
  insert into loan_applications (
    full_name, business, category_slug, category_other, house_no, street, subdivision,
    barangay, contact, email, amount, purpose, term_months,
    officer, status, encoded_on_behalf, encoded_by_user_id, encoded_at)
  values (
    p_app->>'full_name', p_app->>'business', p_app->>'category_slug', p_app->>'category_other',
    p_app->>'house_no', p_app->>'street', p_app->>'subdivision',
    p_app->>'barangay', p_app->>'contact', p_app->>'email',
    (p_app->>'amount')::numeric, p_app->>'purpose', (p_app->>'term_months')::int,
    me.full_name, 'Pending', true, me.id, now())
  returning * into a;

  insert into documents (application_id, doc_type, file_name, mime_type, byte_size, storage_path, uploaded_by, witness_name)
  values (a.id, 'Thumbmark Form', coalesce(nullif(p_thumbmark->>'file_name', ''), 'thumbmark-form'),
          mime, size::int, p_thumbmark->>'storage_path', me.full_name,
          nullif(btrim(coalesce(p_thumbmark->>'witness_name', '')), ''));

  insert into application_history (application_id, actor_user_id, actor_name, on_behalf_of, event)
  values (a.id, me.id, me.full_name, a.full_name,
          'Encoded by ' || me.full_name || ' on behalf of ' || a.full_name);

  -- The file name and storage path are deliberately left out of the log.
  insert into audit_logs (user_id, full_name, username, role, module, action, record, updated_value)
  values (me.id, me.full_name, me.username, me.role::text, 'Applications',
          'Encoded application on behalf of a borrower', a.ref, 'Thumbmark form attached');

  return to_jsonb(a);
end $$;

-- Later on-behalf actions (completing a form, attaching a document) are added
-- to the same history. The actor comes from the session, never the request.
create or replace function record_on_behalf(p_ref text, p_event text) returns void
language plpgsql security definer set search_path = public as $$
declare me users; a loan_applications;
begin
  select * into me from users where auth_uid = auth.uid() and status = 'Active';
  if me.id is null or not can_encode_on_behalf() then
    raise exception 'Your role cannot act on a borrower''s behalf.' using errcode = '42501';
  end if;
  select * into a from loan_applications where ref = p_ref;
  if a.id is null then raise exception 'That application does not exist.' using errcode = 'check_violation'; end if;
  insert into application_history (application_id, actor_user_id, actor_name, on_behalf_of, event)
  values (a.id, me.id, me.full_name, a.full_name,
          left(btrim(p_event), 120) || ' by ' || me.full_name || ' on behalf of ' || a.full_name);
end $$;

-- Completing the borrower's own application form for them: LGU Admin and
-- councilor may write that one form, before review starts, and never the
-- officer's section. The scorecard, BI/CI, officer result and routing slip are
-- unchanged from migration 005.
create or replace function forms_writable(p_ref text, p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when a.status in ('Closed','Rejected') then false
      when p_code in ('assessment','review','poverty','ci') and has_role('coop_officer') then true
      when p_code = 'routing' and has_role('coop_officer','lgu_admin') then true
      when p_code = 'assessment' and has_role('lgu_admin','city_councilor')
           and a.status in ('Pending','Under Verification') then true
      when p_code = 'assessment' and has_role('msme_borrower')
           and a.borrower_user_id = (select id from users where auth_uid = auth.uid())
           and a.status in ('Pending','Under Verification') then true
      else false end
    from loan_applications a where a.ref = p_ref), false);
$$;

create or replace function application_forms_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.application_ref <> old.application_ref or new.form_code <> old.form_code) then
    raise exception 'application_ref and form_code are fixed once written';
  end if;
  -- Only the Coop Officer writes the officer's section (it was "not a borrower").
  if not has_role('coop_officer') then new.data := new.data - 'officer'; end if;
  new.updated_by := (select id from users where auth_uid = auth.uid());
  new.updated_at := now();
  return new;
end $$;

revoke all on function create_assisted_application(jsonb, jsonb) from public;
revoke all on function record_on_behalf(text, text) from public;
grant execute on function create_assisted_application(jsonb, jsonb) to authenticated;
grant execute on function record_on_behalf(text, text) to authenticated;

commit;

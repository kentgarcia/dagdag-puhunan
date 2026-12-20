-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 004 System Administrator and staff-account approval
--
-- REV-P14, answering the panel's "hardened security". Gaps closed here:
--   1. users_self_update let an LGU admin or councilor write any value into any
--      user row, role included, so either could promote a borrower to LGU Admin
--      through the API. Role changes now belong to the System Administrator.
--   2. An account creator could mint an LGU Admin and act through it. Staff
--      accounts made by anyone but the System Administrator start Pending, and
--      only that role can activate them. The councilor keeps user.manage; what
--      it creates waits for a second person.
--   3. A reference code could carry a staff role and register straight into an
--      Active account. Codes now record who issued them, and staff codes not
--      issued by the System Administrator register as Pending.
--   4. has_role() ignored account status, so a deactivated user whose token had
--      not yet expired kept every database permission. It now requires Active.
--
-- If the office turns approval off (STAFF_ACCOUNTS_NEED_APPROVAL in the
-- frontend), relax the "status = 'Pending'" clause in users_manage_insert too.
-- ─────────────────────────────────────────────────────────────────────────────

-- Part 1. A new enum value cannot be used in the transaction that adds it, so
-- these commit on their own before Part 2 refers to them. Safe to re-run.
alter type user_role      add value if not exists 'super_admin';
alter type account_status add value if not exists 'Pending';
commit;

-- Part 2.
begin;

-- ─── ROLE RESOLUTION ─────────────────────────────────────────────────────────
-- Only an Active account holds a role. Pending, Inactive and Suspended accounts
-- resolve to none, so every has_role() check fails for them.
create or replace function current_role_name() returns user_role
language sql stable security definer set search_path = public as $$
  select role from users where auth_uid = auth.uid() and status = 'Active' limit 1;
$$;

-- is_staff() is deliberately unchanged: the System Administrator is not program
-- staff, so no policy that reads loans, payments or CI reports admits it.

-- ─── USERS ───────────────────────────────────────────────────────────────────
drop policy if exists users_self_read     on users;
drop policy if exists users_manage_insert on users;
drop policy if exists users_self_update   on users;
drop policy if exists users_admin_update  on users;
drop policy if exists users_super_update  on users;

create policy users_self_read on users for select
  using (auth_uid = auth.uid() or is_staff() or has_role('super_admin'));

-- Nothing mints a city_councilor or a super_admin: both are seeded.
create policy users_manage_insert on users for insert
  with check (
    (has_role('super_admin') and role in ('lgu_admin','coop_officer','msme_borrower'))
    or (has_role('lgu_admin','city_councilor') and (role = 'msme_borrower'
        or (role in ('lgu_admin','coop_officer') and status = 'Pending')))
  );

-- Own row: profile and password, never own role or status.
create policy users_self_update on users for update
  using (auth_uid = auth.uid())
  with check (auth_uid = auth.uid()
    and role   = (select u.role   from users u where u.auth_uid = auth.uid())
    and status = (select u.status from users u where u.auth_uid = auth.uid()));

-- LGU admin and councilor: activate and deactivate others. Not a role change,
-- not a System Administrator's row, not a Pending or Suspended account.
create policy users_admin_update on users for update
  using (has_role('lgu_admin','city_councilor') and auth_uid is distinct from auth.uid()
         and role <> 'super_admin' and status not in ('Pending','Suspended'))
  with check (has_role('lgu_admin','city_councilor') and auth_uid is distinct from auth.uid()
    and role = (select u.role from users u where u.id = users.id)
    and status in ('Active','Inactive'));

-- System Administrator: approve, decline, suspend, restore, correct a role.
-- It cannot promote anyone to super_admin or city_councilor, and it cannot
-- change its own row through this policy.
create policy users_super_update on users for update
  using (has_role('super_admin') and auth_uid is distinct from auth.uid())
  with check (has_role('super_admin') and auth_uid is distinct from auth.uid()
    and (role = (select u.role from users u where u.id = users.id)
         or role in ('lgu_admin','coop_officer','msme_borrower')));

-- ─── REFERENCE NUMBERS ───────────────────────────────────────────────────────
alter table reference_numbers add column if not exists issued_by_role user_role;

drop policy if exists refs_staff_read  on reference_numbers;
drop policy if exists refs_staff_write on reference_numbers;
create policy refs_staff_read on reference_numbers for select
  using (is_staff() or has_role('super_admin'));
-- The issuer's role is recorded truthfully; registration reads it to decide
-- whether a staff account starts Pending.
create policy refs_staff_write on reference_numbers for insert
  with check (has_role('lgu_admin','city_councilor','coop_officer','super_admin')
    and issued_by_role = current_role_name()
    and role in ('lgu_admin','coop_officer','msme_borrower'));

-- ─── AUDIT LOG ───────────────────────────────────────────────────────────────
drop policy if exists audit_read on audit_logs;
create policy audit_read on audit_logs for select
  using (has_role('lgu_admin','city_councilor','super_admin'));

commit;

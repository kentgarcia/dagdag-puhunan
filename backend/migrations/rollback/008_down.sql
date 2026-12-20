-- Rolls back 008. Run by hand; it is not picked up by npm run migrate.
-- Application rows and uploaded documents stay. The encoding record lives in
-- application_history and the encoded_* columns, which this drops: export them
-- first if they must be kept.
begin;
-- forms_writable and application_forms_guard go back to their 005 definitions.
create or replace function forms_writable(p_ref text, p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when a.status in ('Closed','Rejected') then false
      when p_code in ('assessment','review','poverty','ci') and has_role('coop_officer') then true
      when p_code = 'routing' and has_role('coop_officer','lgu_admin') then true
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
  if has_role('msme_borrower') then new.data := new.data - 'officer'; end if;
  new.updated_by := (select id from users where auth_uid = auth.uid());
  new.updated_at := now();
  return new;
end $$;
drop function if exists record_on_behalf(text, text);
drop function if exists create_assisted_application(jsonb, jsonb);
drop trigger  if exists t_application_owner_guard on loan_applications;
drop function if exists application_owner_guard();
drop function if exists can_encode_on_behalf();

drop policy if exists docs_delete on documents;
create policy docs_delete on documents for delete using (has_role('coop_officer','lgu_admin'));
drop policy if exists apps_borrower_submit on loan_applications;
create policy apps_borrower_submit on loan_applications for insert
  with check (
    (has_role('msme_borrower') and borrower_user_id = (select id from users where auth_uid = auth.uid())
     and status = 'Pending')
    or has_role('coop_officer','lgu_admin')
  );

drop table if exists application_history;
alter table documents         drop column if exists witness_name;
alter table loan_applications drop column if exists encoded_at,
                              drop column if exists encoded_by_user_id,
                              drop column if exists encoded_on_behalf;

drop policy if exists users_self_read   on users;
drop policy if exists users_self_update on users;
create policy users_self_read on users for select
  using (auth_uid = auth.uid() or is_staff() or has_role('super_admin'));
create policy users_self_update on users for update
  using (auth_uid = auth.uid())
  with check (auth_uid = auth.uid()
    and role   = (select u.role   from users u where u.auth_uid = auth.uid())
    and status = (select u.status from users u where u.auth_uid = auth.uid()));

create or replace function current_role_name() returns user_role
language sql stable security definer set search_path = public as $$
  select role from users where auth_uid = auth.uid() and status = 'Active' limit 1;
$$;

drop trigger if exists t_system_settings_audit on system_settings;
drop trigger if exists t_system_settings_guard on system_settings;
drop function if exists system_settings_audit();
drop function if exists system_settings_guard();
drop table if exists system_settings;
drop function if exists borrower_accounts_enabled();
commit;

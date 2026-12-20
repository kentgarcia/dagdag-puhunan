-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 005 Program forms (Vivid Vision Credit Cooperative)
--
-- The cooperative's paper forms, stored with the application they belong to:
--   assessment  Pagtatasa sa Antas ng Kabuhayan ng May Negosyo (applicant part)
--   review      the Monitoring Officer's remarks and Kuwalipikado / Di Kuwalipikado
--   poverty     household poverty scorecard
--   ci          Background / Credit Investigation Checklist (MU-2)
--   routing     New Form with Routing Slip (sign-offs, requirements, note)
-- The officer's review is its own row so the borrower's read policy can leave
-- it out; a column inside the applicant's JSON could not be hidden that way.
-- Write rules mirror FORM_EDIT_CAPS / canEditForm in the frontend.
-- ─────────────────────────────────────────────────────────────────────────────
begin;

create table if not exists application_forms (
  -- The frontend's REST client orders every select by id, so the table has one;
  -- without it PostgREST rejects the read and saved forms never load back.
  id              bigint      generated always as identity unique,
  application_ref text        not null references loan_applications(ref) on delete restrict,
  form_code       text        not null check (form_code in ('assessment','review','poverty','ci','routing')),
  data            jsonb       not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  updated_by      bigint      references users(id) on delete set null,
  updated_at      timestamptz not null default now(),
  primary key (application_ref, form_code)
);

-- Who may write which form. Closed and rejected files are frozen for everyone.
-- The councilor appears nowhere here: oversight reads, it does not write.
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

-- The writer and time are the database's, not the client's. A borrower's save
-- can never carry an officer section, and a row never moves to another file.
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

drop trigger if exists application_forms_guard on application_forms;
create trigger application_forms_guard before insert or update on application_forms
  for each row execute function application_forms_guard();

alter table application_forms enable row level security;

drop policy if exists forms_read   on application_forms;
drop policy if exists forms_insert on application_forms;
drop policy if exists forms_update on application_forms;

-- Staff read every form. A borrower reads only their own application form and
-- routing slip: never the review, the scorecard or the neighbor interviews.
create policy forms_read on application_forms for select using (
  is_staff()
  or (form_code in ('assessment','routing') and exists (
        select 1 from loan_applications a
        where a.ref = application_ref
          and a.borrower_user_id = (select id from users where auth_uid = auth.uid() and status = 'Active'))));
create policy forms_insert on application_forms for insert
  with check (forms_writable(application_ref, form_code));
create policy forms_update on application_forms for update
  using (forms_writable(application_ref, form_code))
  with check (forms_writable(application_ref, form_code));
-- No delete policy: once written, a form stays on the file.

commit;

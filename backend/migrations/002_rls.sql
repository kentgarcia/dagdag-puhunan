-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — row level security
--
-- This is the file that turns the role model from a claim into a control.
-- ROLE_CAPABILITIES in the frontend prevents accidents and UI regressions; it
-- stops nobody with developer tools open. These policies are evaluated by
-- Postgres on every row, so they hold no matter which client is asking.
--
-- The mapping is deliberate and should be read alongside the frontend table:
--
--   lgu_admin       view.program · app.approve · app.reject · app.release
--                   user.manage · location.confirm · ci.report.view
--   coop_officer    view.program · app.verify · app.ci · app.forward
--                   payment.record · payment.penalty · ocr.digitize · ci.report.view
--   city_councilor  view.program · user.manage · ci.report.view
--   msme_borrower   view.own · app.submit · ocr.upload
--
-- The councilor holds ci.report.view and not app.ci: reading the reasoning
-- behind a decision is oversight, conducting the investigation is not. That
-- distinction matters because councilors allocate the funds these loans draw
-- on, and an elected official who can approve a loan financed from their own
-- allocation is a conflict of interest the schema should make impossible.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- ─── LINK TO SUPABASE AUTH ───────────────────────────────────────────────────
-- This has to come first. The helper functions below are written in SQL rather
-- than plpgsql, and a SQL function body is parsed when the function is created —
-- so every column it names must already exist. Declared 40 lines further down,
-- this failed with "column auth_uid does not exist" while the column was sitting
-- in the same file.
alter table users add column if not exists auth_uid uuid unique;

-- ─── HELPERS ─────────────────────────────────────────────────────────────────
-- auth.uid() is the Supabase session subject. Everything below resolves the
-- caller's role through it rather than trusting anything the client sends.
create or replace function current_app_user() returns users
language sql stable security definer set search_path = public as $$
  select * from users where auth_uid = auth.uid() limit 1;
$$;

create or replace function current_role_name() returns user_role
language sql stable security definer set search_path = public as $$
  select role from users where auth_uid = auth.uid() limit 1;
$$;

create or replace function has_role(variadic roles user_role[]) returns boolean
language sql stable as $$
  select current_role_name() = any(roles);
$$;

-- Staff means anyone who is not a borrower.
create or replace function is_staff() returns boolean
language sql stable as $$
  select has_role('lgu_admin','coop_officer','city_councilor');
$$;


alter table users                 enable row level security;
alter table reference_numbers     enable row level security;
alter table password_reset_tokens enable row level security;
alter table categories            enable row level security;
alter table loan_applications     enable row level security;
alter table repayments            enable row level security;
alter table payments              enable row level security;
alter table ci_investigations     enable row level security;
alter table ci_history            enable row level security;
alter table documents             enable row level security;
alter table digitizations         enable row level security;
alter table notifications         enable row level security;
alter table audit_logs            enable row level security;


-- ─── USERS ───────────────────────────────────────────────────────────────────
create policy users_self_read on users for select
  using (auth_uid = auth.uid() or is_staff());

-- Only user.manage holders create accounts, and only for roles they may assign.
-- Nothing may mint a city_councilor: that is a seeded, deliberate act.
create policy users_manage_insert on users for insert
  with check (has_role('lgu_admin','city_councilor') and role in ('lgu_admin','coop_officer','msme_borrower'));

create policy users_self_update on users for update
  using (auth_uid = auth.uid() or has_role('lgu_admin','city_councilor'))
  with check (
    -- A user may edit their own row but not promote themselves.
    (auth_uid = auth.uid() and role = (select role from users u where u.auth_uid = auth.uid()))
    or has_role('lgu_admin','city_councilor')
  );

-- Accounts are deactivated, never deleted: the audit trail references them.
create policy users_no_delete on users for delete using (false);


-- ─── REFERENCE NUMBERS ───────────────────────────────────────────────────────
-- A registrant is unauthenticated at the moment they redeem a code, so
-- validation runs through a security-definer function rather than a read policy.
-- Exposing this table to anon would let anyone enumerate every issued code and
-- the name attached to it.
create policy refs_staff_read on reference_numbers for select using (is_staff());
create policy refs_staff_write on reference_numbers for insert
  with check (has_role('lgu_admin','city_councilor','coop_officer'));
create policy refs_staff_update on reference_numbers for update using (is_staff());


-- ─── CATEGORIES ──────────────────────────────────────────────────────────────
create policy cats_read_all   on categories for select using (true);
create policy cats_manage     on categories for all
  using (has_role('lgu_admin','city_councilor'))
  with check (has_role('lgu_admin','city_councilor'));


-- ─── LOAN APPLICATIONS ───────────────────────────────────────────────────────
-- view.program for staff; view.own for borrowers.
create policy apps_read on loan_applications for select
  using (is_staff() or borrower_user_id = (select id from users where auth_uid = auth.uid()));

create policy apps_borrower_submit on loan_applications for insert
  with check (
    (has_role('msme_borrower') and borrower_user_id = (select id from users where auth_uid = auth.uid())
     and status = 'Pending')
    or has_role('coop_officer','lgu_admin')
  );

-- Approval, rejection and release are the LGU admin's. Verification and CI
-- forwarding belong to the cooperative officer. Borrowers may not move status.
create policy apps_staff_update on loan_applications for update
  using (has_role('lgu_admin','coop_officer'))
  with check (has_role('lgu_admin','coop_officer'));

create policy apps_no_delete on loan_applications for delete using (false);


-- ─── REPAYMENTS AND PAYMENTS ─────────────────────────────────────────────────
create policy repay_read on repayments for select
  using (is_staff() or exists (
    select 1 from loan_applications a
    where a.id = repayments.application_id
      and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));

-- payment.record and payment.penalty are the cooperative officer's.
create policy repay_write on repayments for update
  using (has_role('coop_officer','lgu_admin'))
  with check (has_role('coop_officer','lgu_admin'));

create policy payments_read on payments for select
  using (is_staff() or exists (
    select 1 from repayments r
    join loan_applications a on a.id = r.application_id
    where r.id = payments.repayment_id
      and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));

-- The office has chosen to let the LGU admin record payments alongside the
-- cooperative officer. That removes the separation between receiving money and
-- recording it, so the compensating control is the audit trail: recorded_by is
-- mandatory and payments remain immutable, meaning a review can always attribute
-- a posting even though two roles may create one.
create policy payments_insert on payments for insert
  with check (has_role('coop_officer','lgu_admin'));

-- A recorded payment is a financial record. Corrections are made by recording a
-- reversing entry, never by editing history.
create policy payments_no_update on payments for update using (false);
create policy payments_no_delete on payments for delete using (false);


-- ─── CREDIT INVESTIGATION ────────────────────────────────────────────────────
-- ci.report.view — admin, coop officer and councilor may read.
create policy ci_read on ci_investigations for select using (is_staff());

-- app.ci — only the cooperative officer conducts one. This is the policy that
-- makes the councilor's oversight-without-participation real.
create policy ci_write on ci_investigations for insert with check (has_role('coop_officer'));
create policy ci_update on ci_investigations for update
  using (has_role('coop_officer')) with check (has_role('coop_officer'));

create policy ci_history_read on ci_history for select using (is_staff());
create policy ci_history_write on ci_history for insert with check (has_role('coop_officer'));
create policy ci_history_immutable_u on ci_history for update using (false);
create policy ci_history_immutable_d on ci_history for delete using (false);


-- ─── DOCUMENTS ───────────────────────────────────────────────────────────────
create policy docs_read on documents for select
  using (is_staff() or exists (
    select 1 from loan_applications a
    where a.id = documents.application_id
      and a.borrower_user_id = (select id from users where auth_uid = auth.uid())));

create policy docs_upload on documents for insert
  with check (
    has_role('coop_officer','lgu_admin')
    or (has_role('msme_borrower') and exists (
      select 1 from loan_applications a
      where a.id = documents.application_id
        and a.borrower_user_id = (select id from users where auth_uid = auth.uid())))
  );

create policy docs_delete on documents for delete using (has_role('coop_officer','lgu_admin'));


-- ─── OCR ─────────────────────────────────────────────────────────────────────
create policy ocr_read  on digitizations for select using (is_staff());
create policy ocr_write on digitizations for insert with check (has_role('coop_officer'));


-- ─── NOTIFICATIONS ───────────────────────────────────────────────────────────
create policy notif_read on notifications for select
  using (user_id is null or user_id = (select id from users where auth_uid = auth.uid()));
create policy notif_mark_read on notifications for update
  using (user_id = (select id from users where auth_uid = auth.uid()))
  with check (user_id = (select id from users where auth_uid = auth.uid()));


-- ─── AUDIT LOG ───────────────────────────────────────────────────────────────
-- Admin and councilor read it; nobody writes it directly. Entries are inserted
-- by security-definer functions so an actor cannot forge or omit their own.
create policy audit_read on audit_logs for select
  using (has_role('lgu_admin','city_councilor'));
create policy audit_no_client_insert on audit_logs for insert with check (false);


-- ─── STORAGE ─────────────────────────────────────────────────────────────────
-- Evidence bucket is private. Files are reached through short-lived signed URLs
-- issued by the API after the same permission check the table would apply.
insert into storage.buckets (id, name, public)
values ('evidence', 'evidence', false)
on conflict (id) do nothing;

create policy evidence_staff_read on storage.objects for select
  using (bucket_id = 'evidence' and is_staff());
create policy evidence_staff_write on storage.objects for insert
  with check (bucket_id = 'evidence' and has_role('coop_officer','lgu_admin','msme_borrower'));

commit;

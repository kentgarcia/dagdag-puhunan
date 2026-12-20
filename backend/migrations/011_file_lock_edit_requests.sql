-- 011 · Locked application files and edit requests (revision items 5.1, 5.2)
--
-- Once an application is Approved, Released, Active or Overdue, the records it
-- was decided on are read-only: its forms, the credit investigation (home
-- visit notes, character assessment, scores), the evidence and the attached
-- requirements. Closed and Rejected were already final (005, 008).
--
-- To change a locked file the Coop Officer files an edit request. Only the
-- approving officer (LGU Admin) decides it. An approval opens the file to the
-- requesting officer alone for 24 hours; every change made in that time is
-- written to edit_request_changes by the database itself. Nothing here can be
-- deleted or rewritten by a client.
--
-- Additive and reversible: see rollback/011_down.sql. No existing row changes.
begin;

create or replace function file_locked(p_ref text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select status::text in ('Approved','Released','Active','Overdue')
                   from loan_applications where ref = p_ref), false);
$$;

create table if not exists edit_requests (
  id              bigserial primary key,
  code            text unique,
  application_ref text not null references loan_applications(ref) on update cascade,
  reason          text not null check (length(btrim(reason)) between 10 and 500),
  status          text not null default 'Pending'
                  check (status in ('Pending','Approved','Denied','Completed','Revoked')),
  requested_by    bigint not null references users(id),
  requested_at    timestamptz not null default now(),
  decided_by      bigint references users(id),
  decided_at      timestamptz,
  decision_note   text not null default '' check (length(decision_note) <= 500),
  expires_at      timestamptz,
  closed_at       timestamptz,
  constraint denial_has_reason check (status <> 'Denied' or length(btrim(decision_note)) >= 5),
  constraint decided_is_recorded check (status = 'Pending' or (decided_by is not null and decided_at is not null))
);
create index if not exists edit_requests_app_idx on edit_requests (application_ref, status);
create unique index if not exists edit_requests_one_pending
  on edit_requests (application_ref, requested_by) where status = 'Pending';
create sequence if not exists edit_request_code_seq;

-- The audit trail of what was changed under an approved request. Written only
-- by the triggers below; no client policy allows insert, update or delete.
create table if not exists edit_request_changes (
  id          bigserial primary key,
  request_id  bigint not null references edit_requests(id),
  occurred_at timestamptz not null default now(),
  actor       text not null,
  what        text not null
);
create index if not exists edit_request_changes_idx on edit_request_changes (request_id, occurred_at);

-- True when the caller holds an approved, unexpired request for this file.
create or replace function edit_open(p_ref text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from edit_requests r
    where r.application_ref = p_ref and r.status = 'Approved' and r.expires_at > now()
      and r.requested_by = (select id from users where auth_uid = auth.uid() and status = 'Active'));
$$;

create or replace function file_changeable(p_ref text) returns boolean
language sql stable security definer set search_path = public as $$
  select not file_locked(p_ref) or edit_open(p_ref);
$$;

create or replace function edit_requests_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me users;
begin
  select * into me from users where auth_uid = auth.uid() and status = 'Active';
  if me.id is null then
    raise exception 'Sign in to file or decide an edit request.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if me.role <> 'coop_officer' then
      raise exception 'Only the officer who keeps the file can request an edit.' using errcode = '42501';
    end if;
    if not file_locked(new.application_ref) then
      raise exception 'This file is not locked, or it is Closed or Rejected and final.' using errcode = 'check_violation';
    end if;
    if exists (select 1 from edit_requests r where r.application_ref = new.application_ref
               and r.requested_by = me.id and r.status = 'Approved' and r.expires_at > now()) then
      raise exception 'You already have an edit request open for this file.' using errcode = 'check_violation';
    end if;
    new.requested_by := me.id;  new.requested_at := now();  new.status := 'Pending';
    new.decided_by := null;     new.decided_at := null;     new.decision_note := '';
    new.expires_at := null;     new.closed_at := null;
    new.code := 'ER-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('edit_request_code_seq')::text, 4, '0');
    return new;
  end if;

  if new.application_ref <> old.application_ref or new.reason <> old.reason or new.code is distinct from old.code
     or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at then
    raise exception 'An edit request cannot be rewritten.' using errcode = 'check_violation';
  end if;

  if old.status = 'Pending' and new.status in ('Approved','Denied') then
    if me.role <> 'lgu_admin' or me.id = old.requested_by then
      raise exception 'Only the approving officer can decide an edit request.' using errcode = '42501';
    end if;
    if new.status = 'Approved' and not file_locked(old.application_ref) then
      raise exception 'This file can no longer be opened for editing.' using errcode = 'check_violation';
    end if;
    new.decided_by := me.id;  new.decided_at := now();  new.closed_at := null;
    new.expires_at := case when new.status = 'Approved' then now() + interval '24 hours' else null end;
    return new;
  end if;

  if old.status = 'Approved' and new.status = 'Completed' and me.id = old.requested_by then
    new.closed_at := now();
  elsif old.status = 'Approved' and new.status = 'Revoked' and me.role = 'lgu_admin' then
    new.closed_at := now();
  else
    raise exception 'That change to an edit request is not allowed.' using errcode = '42501';
  end if;
  new.decided_by := old.decided_by;  new.decided_at := old.decided_at;
  new.decision_note := old.decision_note;  new.expires_at := old.expires_at;
  return new;
end $$;

drop trigger if exists edit_requests_guard on edit_requests;
create trigger edit_requests_guard before insert or update on edit_requests
  for each row execute function edit_requests_guard();

alter table edit_requests        enable row level security;
alter table edit_request_changes enable row level security;

drop policy if exists edit_requests_read on edit_requests;
create policy edit_requests_read on edit_requests for select using (is_staff());
drop policy if exists edit_requests_file on edit_requests;
create policy edit_requests_file on edit_requests for insert with check (has_role('coop_officer'));
drop policy if exists edit_requests_decide on edit_requests;
create policy edit_requests_decide on edit_requests for update
  using (has_role('lgu_admin') or (has_role('coop_officer')
         and requested_by = (select id from users where auth_uid = auth.uid())))
  with check (true);
-- No delete policy: a request, once filed, stays on record.

drop policy if exists edit_request_changes_read on edit_request_changes;
create policy edit_request_changes_read on edit_request_changes for select using (is_staff());
-- No insert, update or delete policy: only the triggers below write here.

-- Writes one line onto the caller's open request for this file, if there is one.
create or replace function note_authorized_edit(p_ref text, p_what text) returns void
language plpgsql security definer set search_path = public as $$
declare me users; rid bigint;
begin
  if not file_locked(p_ref) then return; end if;
  select * into me from users where auth_uid = auth.uid() and status = 'Active';
  if me.id is null then return; end if;
  select r.id into rid from edit_requests r
   where r.application_ref = p_ref and r.status = 'Approved' and r.expires_at > now() and r.requested_by = me.id
   order by r.decided_at desc limit 1;
  if rid is not null then
    insert into edit_request_changes (request_id, actor, what) values (rid, me.full_name, p_what);
  end if;
end $$;
revoke all on function note_authorized_edit(text, text) from public;

-- ── Forms: locked with the file ─────────────────────────────────────────────
-- Same rules as 008, with one line added. The LGU Admin's routing-slip write
-- stays open because the "Approved by" line is written at approval.
create or replace function forms_writable(p_ref text, p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when a.status in ('Closed','Rejected') then false
      when file_locked(p_ref) and not edit_open(p_ref) then (p_code = 'routing' and has_role('lgu_admin'))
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

create or replace function forms_note_edit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform note_authorized_edit(new.application_ref, 'Saved form: ' || new.form_code);
  return null;
end $$;
drop trigger if exists forms_note_edit on application_forms;
create trigger forms_note_edit after insert or update on application_forms
  for each row execute function forms_note_edit();

-- ── Credit investigation: home visit notes, character assessment, scores ────
-- The write that completes an investigation is always let through: the system
-- marks the application Approved first and completes the investigation second.
create or replace function ci_lock_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;            -- server-side maintenance, not a user session
  if file_locked(old.application_ref) and not edit_open(old.application_ref)
     and not (old.completed_at is null and new.completed_at is not null) then
    raise exception 'This file is locked. Send an edit request to the approving officer to change it.'
      using errcode = '42501';
  end if;
  if old.completed_at is not null then
    perform note_authorized_edit(old.application_ref, 'Changed the credit investigation record');
  end if;
  return new;
end $$;
drop trigger if exists ci_lock_guard on ci_investigations;
create trigger ci_lock_guard before update on ci_investigations
  for each row execute function ci_lock_guard();

-- ── Documents: evidence and attached requirements ──────────────────────────
create or replace function document_app_ref(p_application_id bigint, p_investigation_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select ref from loan_applications where id = p_application_id),
                  (select application_ref from ci_investigations where id = p_investigation_id));
$$;

create or replace function documents_lock_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text; d documents;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then d := old; else d := new; end if;
  r := document_app_ref(d.application_id, d.investigation_id);
  -- A CI report file may be added to a locked file: it adds a record, changes none.
  if file_locked(r) and not edit_open(r) and not (tg_op = 'INSERT' and d.doc_type = 'CI Report') then
    raise exception 'This file is locked. Send an edit request to the approving officer to change it.'
      using errcode = '42501';
  end if;
  if not (tg_op = 'INSERT' and d.doc_type = 'CI Report') then
    perform note_authorized_edit(r, case tg_op when 'DELETE' then 'Removed document: ' else 'Attached document: ' end || d.doc_type);
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists documents_lock_guard on documents;
create trigger documents_lock_guard before insert or delete on documents
  for each row execute function documents_lock_guard();

-- Only investigation evidence can be removed, and never the thumbmarked form.
-- A document attached to the application itself (the scanned application form,
-- IDs, certificates) is part of the application's record and stays.
drop policy if exists docs_delete on documents;
create policy docs_delete on documents for delete
  using (has_role('coop_officer','lgu_admin') and doc_type <> 'Thumbmark Form' and investigation_id is not null);

commit;

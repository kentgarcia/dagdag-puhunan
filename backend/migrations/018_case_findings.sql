-- 018 · Katuwang case verifier (N2, approved 23 Nov 2026).
--
-- Why: the verifier (src/lib/verify.js) compares what the system holds about an
-- application — intake, assessment form, credit investigation, scanned form,
-- online account, map pin, other applications — and lists disagreements. The
-- findings themselves are worked out fresh each time from the records, so they
-- are never stale and are not stored.
--
-- What IS stored here: a person's note that they checked a finding ("ID shows
-- 'Mariah'; intake corrected"). The note is tied to the finding's fingerprint,
-- a hash of the values it compared: if those values change later, the finding
-- reopens on its own and the old note stays as history.
--
-- Advice only. Nothing here can approve, reject or block an application.
-- Additive and reversible: see rollback/018_down.sql.
begin;

create table if not exists case_findings (
  id                  bigserial   primary key,
  application_id      bigint      not null references loan_applications(id) on delete cascade,
  check_code          text        not null check (check_code ~ '^[A-Z]{2}[0-9]$'),
  fingerprint         text        not null check (length(fingerprint) between 1 and 20),
  title               text        not null check (length(title) between 5 and 160),
  note                text        not null check (length(btrim(note)) between 5 and 300),
  checked_by          text        not null,
  checked_by_user_id  bigint      not null references users(id),
  checked_at          timestamptz not null default now(),
  unique (application_id, check_code, fingerprint)
);
create index if not exists case_findings_app_idx on case_findings (application_id);

alter table case_findings enable row level security;
-- Staff who work applications read the notes (the Councilor too, read-only).
drop policy if exists case_findings_read on case_findings;
create policy case_findings_read on case_findings for select using (is_staff());
-- The Coop Officer (Chief Investigator) and the LGU Admin mark findings as checked, as themselves.
drop policy if exists case_findings_insert on case_findings;
create policy case_findings_insert on case_findings for insert
  with check (has_role('coop_officer', 'lgu_admin') and checked_by_user_id = (current_app_user()).id);
-- No update or delete policy: a note is history. A changed finding gets a new note.

drop trigger if exists t_audit_row_change on case_findings;
create trigger t_audit_row_change after insert or update or delete on case_findings
  for each row execute function audit_row_change();

commit;

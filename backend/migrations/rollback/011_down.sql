-- Rolls back 011. Run by hand, before 010_down.
-- Removes the lock and the edit-request rules. The edit_requests and
-- edit_request_changes tables are KEPT, read-only: they are audit records, and
-- dropping them would destroy the trail of who was allowed to change what.
-- To remove them as well, drop the two tables yourself after exporting them.
begin;
drop trigger if exists documents_lock_guard on documents;
drop trigger if exists ci_lock_guard on ci_investigations;
drop trigger if exists forms_note_edit on application_forms;
drop trigger if exists edit_requests_guard on edit_requests;
drop policy if exists edit_requests_file on edit_requests;
drop policy if exists edit_requests_decide on edit_requests;

drop policy if exists docs_delete on documents;
create policy docs_delete on documents for delete
  using (has_role('coop_officer', 'lgu_admin') and doc_type <> 'Thumbmark Form');

-- forms_writable as it stood after 008.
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

drop function if exists documents_lock_guard();
drop function if exists ci_lock_guard();
drop function if exists forms_note_edit();
drop function if exists edit_requests_guard();
drop function if exists note_authorized_edit(text, text);
drop function if exists document_app_ref(bigint, bigint);
drop function if exists file_changeable(text);
drop function if exists edit_open(text);
drop function if exists file_locked(text);
commit;

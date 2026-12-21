-- 027 · "Same person" or "a different person" (R11, 21 Dec 2026).
--
-- Why: a returning applicant was joined to an earlier borrower by their name alone, so two people called
-- Maria Santos became one record, and one person spelled two ways became two. The credit and payment
-- history is built from a person's loans, so a wrong join puts one person's late payments on another.
--
-- Now the system only SUGGESTS (src/lib/creditHistory.js, personMatch: a name plus a second thing such as
-- the birth date, the contact number or the email), and a Coop Officer or the LGU Admin answers where it is
-- not certain: the same person, or a different one. The answer is kept here, one row for each pair of
-- applications, and can be changed by answering again; every answer and change is in the audit trail.
--
-- "Same" also links the new application to the earlier borrower record (loan_applications.borrower_id), so
-- the approval step finds that record instead of searching by name. Records that already differ (two
-- borrower records) are never merged here.
--
-- Additive. Reversible: see rollback/027_down.sql. The borrower links it made stay.
begin;

create table if not exists identity_decisions (
  id                 bigserial   primary key,
  application_ref    text        not null references loan_applications(ref) on update cascade on delete cascade,
  other_ref          text        not null references loan_applications(ref) on update cascade on delete cascade,
  decision           text        not null check (decision in ('same', 'different')),
  decided_by         text        not null,
  decided_by_user_id bigint      references users(id) on delete set null,
  decided_at         timestamptz not null default now(),
  constraint identity_pair_distinct check (application_ref <> other_ref)
);
-- One answer for a pair, whichever way round it was asked.
create unique index if not exists identity_decisions_pair_idx
  on identity_decisions (least(application_ref, other_ref), greatest(application_ref, other_ref));
create index if not exists identity_decisions_app_idx on identity_decisions (application_ref);
create index if not exists identity_decisions_other_idx on identity_decisions (other_ref);

alter table identity_decisions enable row level security;
-- Staff read them (the Councilor too, read-only). Borrowers do not: it is the City's working record.
drop policy if exists identity_decisions_read on identity_decisions;
create policy identity_decisions_read on identity_decisions for select using (is_staff());
-- No insert, update or delete policy: answers are written by decide_identity() only.

-- 022: each new table gives its own grant.
grant select on table identity_decisions to authenticated, service_role;
grant usage, select on sequence identity_decisions_id_seq to authenticated, service_role;

create or replace function decide_identity(p_ref text, p_other text, p_decision text)
returns identity_decisions
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  a loan_applications; o loan_applications; row identity_decisions;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('coop_officer', 'lgu_admin') then
    raise exception 'Only the Coop Officer or the LGU Admin can say whether two applications are the same person.' using errcode = '42501';
  end if;
  if me.id is null then
    raise exception 'The answer is given by a named person.' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('same', 'different') then
    raise exception 'Choose same person or different person.' using errcode = 'check_violation';
  end if;
  if p_ref is null or p_other is null or p_ref = p_other then
    raise exception 'Choose two different applications.' using errcode = 'check_violation';
  end if;
  select * into a from loan_applications where ref = p_ref for update;
  if a.id is null then raise exception 'Application not found.' using errcode = 'no_data_found'; end if;
  select * into o from loan_applications where ref = p_other for update;
  if o.id is null then raise exception 'The earlier application was not found.' using errcode = 'no_data_found'; end if;
  -- It is asked about an earlier loan, so the other application must have one.
  if not exists (select 1 from repayments where ref = p_other) then
    raise exception 'Only an application that became a loan can be linked to this one.' using errcode = 'check_violation';
  end if;

  if p_decision = 'same' then
    if a.borrower_id is not null and o.borrower_id is not null and a.borrower_id <> o.borrower_id then
      raise exception 'These applications already belong to two different borrower records. Merging records is not done here.' using errcode = 'check_violation';
    end if;
    if a.borrower_id is null and o.borrower_id is not null then
      update loan_applications set borrower_id = o.borrower_id where id = a.id;
    end if;
  elsif a.borrower_id is not null and a.borrower_id = o.borrower_id then
    raise exception 'Both applications are already on the same borrower record, so they cannot be marked as different people.' using errcode = 'check_violation';
  end if;

  update identity_decisions
     set decision = p_decision, decided_by = coalesce(me.full_name, 'System'), decided_by_user_id = me.id, decided_at = now()
   where least(application_ref, other_ref) = least(p_ref, p_other) and greatest(application_ref, other_ref) = greatest(p_ref, p_other)
   returning * into row;
  if row.id is null then
    insert into identity_decisions (application_ref, other_ref, decision, decided_by, decided_by_user_id)
    values (p_ref, p_other, p_decision, coalesce(me.full_name, 'System'), me.id) returning * into row;
  end if;
  return row;
end $$;
revoke all on function decide_identity(text, text, text) from public;
grant execute on function decide_identity(text, text, text) to authenticated;

-- 013's data-change trail covers the answers too.
drop trigger if exists t_audit_row_change on identity_decisions;
create trigger t_audit_row_change after insert or update or delete on identity_decisions
  for each row execute function audit_row_change();

commit;

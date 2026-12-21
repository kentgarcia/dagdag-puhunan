-- 028 · A co-maker and a trusted contact on an application (R9, 21 Dec 2026).
--
-- Why: the City asked whether a co-maker or a trusted contact should affect the borrower, and the
-- application had nowhere to put one. Now an application can carry up to two people, one of each kind:
--   comaker          a person who vouches for the borrower and who the Coop Officer checks;
--   trusted_contact  a person to reach if the borrower cannot be reached (a reference only).
-- The Coop Officer then checks them (up to 3 tries, whether they were reached, what they said) and rates
-- the effect on this application: strengthens, neutral, weakens or blocks until resolved.
--
-- IMPORTANT: this does not make a co-maker responsible for repayment. The City has not decided that
-- (spec D-G); nothing here records a promise to pay and no screen asks this person to pay.
--
-- Two tables, so a borrower can read what they entered about the person but never the officer's check:
--   application_contacts   who the person is and that they agreed to be named (staff and the owner read);
--   contact_checks         the officer's check and rating (staff only read).
-- Writes go through three functions that check who is asking and what stage the file is at.
--
-- The data-change trail (013) records WHICH columns changed on these tables, never their values: a
-- third party's phone number and address do not belong in a trail that cannot be edited. The borrower's
-- erasure (anonymise_borrower) now erases these people too.
--
-- Additive. Reversible: see rollback/028_down.sql.
begin;

create table if not exists application_contacts (
  id                    bigserial   primary key,
  application_ref       text        not null references loan_applications(ref) on update cascade on delete cascade,
  role                  text        not null check (role in ('comaker', 'trusted_contact')),
  full_name             text        not null check (char_length(btrim(full_name)) between 3 and 120),
  relationship          text        not null check (char_length(btrim(relationship)) between 2 and 80),
  phone                 text        not null check (phone ~ '^0[0-9]{10}$'),
  barangay              text,
  address               text,
  occupation            text,
  monthly_income        numeric(12,2) check (monthly_income is null or monthly_income >= 0),
  consent_given         boolean     not null default false check (consent_given),
  consent_on            date        not null,
  consent_how           text        not null check (consent_how in ('signed_paper', 'in_person', 'declared_by_borrower')),
  consent_recorded_by   text        not null,
  consent_recorded_by_user_id bigint references users(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- Income is something a co-maker is asked about; a trusted contact is not.
  constraint contact_income_comaker_only check (role = 'comaker' or monthly_income is null)
);
-- At most one of each kind on an application: 0, 1 or 2 people.
create unique index if not exists application_contacts_role_idx on application_contacts (application_ref, role);
create index if not exists application_contacts_phone_idx on application_contacts (phone);

create table if not exists contact_checks (
  contact_id          bigint      primary key references application_contacts(id) on delete cascade,
  -- [{ "on": "2026-12-21", "how": "call|visit|message", "reached": true|false, "note": "..." }], at most 3.
  attempts            jsonb       not null default '[]'::jsonb
                        check (jsonb_typeof(attempts) = 'array' and jsonb_array_length(attempts) <= 3),
  knows_borrower      boolean,
  willing             boolean,
  capacity_seen       boolean,
  -- Any relation to program staff the person declared, in their words; "none" when there is none.
  conflict            text        check (conflict is null or char_length(conflict) <= 200),
  standing            text        check (standing is null or char_length(standing) <= 200),
  consent_confirmed   boolean,
  effect              text        check (effect is null or effect in ('strengthens', 'neutral', 'weakens', 'blocks')),
  effect_note         text        check (effect_note is null or char_length(effect_note) <= 300),
  suggested_effect    text        check (suggested_effect is null or suggested_effect in ('strengthens', 'neutral', 'weakens', 'blocks')),
  checked_by          text,
  checked_by_user_id  bigint      references users(id) on delete set null,
  checked_at          timestamptz,
  updated_at          timestamptz not null default now(),
  -- A rating that departs from what the rules suggested says why.
  constraint effect_explained check (
    effect is null or suggested_effect is null or effect = suggested_effect
    or char_length(btrim(coalesce(effect_note, ''))) >= 5)
);

alter table application_contacts enable row level security;
alter table contact_checks       enable row level security;

drop policy if exists application_contacts_read on application_contacts;
create policy application_contacts_read on application_contacts for select using (
  is_staff()
  or exists (select 1 from loan_applications a
             where a.ref = application_ref
               and a.borrower_user_id = (select id from users where auth_uid = auth.uid() and status = 'Active')));

-- The officer's check: staff only. The borrower never sees it.
drop policy if exists contact_checks_read on contact_checks;
create policy contact_checks_read on contact_checks for select using (is_staff());
-- No insert, update or delete policy on either table: they are written by the functions below only.

-- 022: each new table gives its own grant.
grant select on table application_contacts, contact_checks to authenticated, service_role;
grant usage, select on sequence application_contacts_id_seq to authenticated, service_role;

-- ─── who may write ──────────────────────────────────────────────────────────
-- A Coop Officer may add or change a person on any open file until the credit investigation is done.
-- The borrower may do it on their own file while it is still being filled in and verified.
create or replace function save_application_contact(p_ref text, p_role text, p_data jsonb)
returns application_contacts
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  role_name text := coalesce(current_role_name()::text, '');
  a loan_applications;
  prev application_contacts; row application_contacts;
  how text; recorder text; recorder_id bigint;
  details_changed boolean := false;
begin
  if p_role is null or p_role not in ('comaker', 'trusted_contact') then
    raise exception 'Choose co-maker or trusted contact.' using errcode = 'check_violation';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'The person''s details are missing.' using errcode = 'check_violation';
  end if;
  select * into a from loan_applications where ref = p_ref for update;
  if a.id is null then raise exception 'Application not found.' using errcode = 'no_data_found'; end if;
  if me.id is null then
    raise exception 'The person is added by a named user.' using errcode = '42501';
  end if;

  if is_client_session() then
    if role_name = 'coop_officer' then
      if a.status in ('Closed', 'Rejected') then
        raise exception 'This application is closed, so its references can no longer change.' using errcode = 'check_violation';
      end if;
      how := coalesce(nullif(p_data ->> 'consent_how', ''), 'signed_paper');
      if how not in ('signed_paper', 'in_person') then
        raise exception 'An officer records that the person agreed on paper or in person.' using errcode = 'check_violation';
      end if;
    elsif role_name = 'msme_borrower' then
      if a.borrower_user_id is distinct from me.id then
        raise exception 'You can add a reference only to your own application.' using errcode = '42501';
      end if;
      if a.status not in ('Pending', 'Under Verification') then
        raise exception 'This application is already being reviewed. Ask the Coop Officer to change the reference.' using errcode = '42501';
      end if;
      how := 'declared_by_borrower';
    else
      raise exception 'Only the Coop Officer or the applicant can add this person.' using errcode = '42501';
    end if;
  else
    how := coalesce(nullif(p_data ->> 'consent_how', ''), 'signed_paper');
  end if;

  if exists (select 1 from ci_investigations where application_id = a.id and completed_at is not null) then
    raise exception 'The credit investigation is already submitted. References are closed for this application.' using errcode = 'check_violation';
  end if;

  if nullif(p_data ->> 'consent_on', '') is not null and (p_data ->> 'consent_on')::date > current_date + 1 then
    raise exception 'The date the person agreed cannot be in the future.' using errcode = 'check_violation';
  end if;
  if coalesce((p_data ->> 'consent_given')::boolean, false) is not true then
    raise exception 'Record that the person agreed to be named before saving.' using errcode = 'check_violation';
  end if;
  recorder := coalesce(me.full_name, 'System');
  recorder_id := me.id;
  select * into prev from application_contacts where application_ref = p_ref and role = p_role for update;

  if prev.id is null then
    insert into application_contacts (application_ref, role, full_name, relationship, phone, barangay, address,
                                      occupation, monthly_income, consent_given, consent_on, consent_how,
                                      consent_recorded_by, consent_recorded_by_user_id)
    values (p_ref, p_role, btrim(p_data ->> 'full_name'), btrim(p_data ->> 'relationship'), p_data ->> 'phone',
            nullif(btrim(p_data ->> 'barangay'), ''), nullif(btrim(p_data ->> 'address'), ''),
            nullif(btrim(p_data ->> 'occupation'), ''),
            case when p_role = 'comaker' then nullif(p_data ->> 'monthly_income', '')::numeric end,
            coalesce((p_data ->> 'consent_given')::boolean, false),
            coalesce(nullif(p_data ->> 'consent_on', '')::date, current_date),
            how, recorder, recorder_id)
    returning * into row;
  else
    details_changed := (prev.full_name, prev.relationship, prev.phone, prev.address, prev.barangay,
                        prev.occupation, prev.monthly_income)
      is distinct from (btrim(p_data ->> 'full_name'), btrim(p_data ->> 'relationship'), p_data ->> 'phone',
                        nullif(btrim(p_data ->> 'address'), ''), nullif(btrim(p_data ->> 'barangay'), ''),
                        nullif(btrim(p_data ->> 'occupation'), ''),
                        case when p_role = 'comaker' then nullif(p_data ->> 'monthly_income', '')::numeric end);
    update application_contacts set
      full_name = btrim(p_data ->> 'full_name'), relationship = btrim(p_data ->> 'relationship'),
      phone = p_data ->> 'phone', barangay = nullif(btrim(p_data ->> 'barangay'), ''),
      address = nullif(btrim(p_data ->> 'address'), ''), occupation = nullif(btrim(p_data ->> 'occupation'), ''),
      monthly_income = case when p_role = 'comaker' then nullif(p_data ->> 'monthly_income', '')::numeric end,
      consent_given = coalesce((p_data ->> 'consent_given')::boolean, false),
      consent_on = coalesce(nullif(p_data ->> 'consent_on', '')::date, prev.consent_on),
      consent_how = how, consent_recorded_by = recorder, consent_recorded_by_user_id = recorder_id,
      updated_at = now()
    where id = prev.id returning * into row;
    -- A check was made on the person as they were. Change who they are and the check no longer applies.
    if details_changed then delete from contact_checks where contact_id = row.id; end if;
  end if;
  return row;
end $$;
revoke all on function save_application_contact(text, text, jsonb) from public;
grant execute on function save_application_contact(text, text, jsonb) to authenticated;

create or replace function remove_application_contact(p_ref text, p_role text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  role_name text := coalesce(current_role_name()::text, '');
  a loan_applications;
begin
  select * into a from loan_applications where ref = p_ref for update;
  if a.id is null then raise exception 'Application not found.' using errcode = 'no_data_found'; end if;
  if me.id is null then raise exception 'The person is removed by a named user.' using errcode = '42501'; end if;
  if is_client_session() then
    if role_name = 'coop_officer' then
      if a.status in ('Closed', 'Rejected') then
        raise exception 'This application is closed, so its references can no longer change.' using errcode = 'check_violation';
      end if;
    elsif role_name = 'msme_borrower' then
      if a.borrower_user_id is distinct from me.id then
        raise exception 'You can change only your own application.' using errcode = '42501';
      end if;
      if a.status not in ('Pending', 'Under Verification') then
        raise exception 'This application is already being reviewed. Ask the Coop Officer to remove the reference.' using errcode = '42501';
      end if;
    else
      raise exception 'Only the Coop Officer or the applicant can remove this person.' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from ci_investigations where application_id = a.id and completed_at is not null) then
    raise exception 'The credit investigation is already submitted. References are closed for this application.' using errcode = 'check_violation';
  end if;
  delete from application_contacts where application_ref = p_ref and role = p_role;
  if not found then raise exception 'There is no such reference on this application.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function remove_application_contact(text, text) from public;
grant execute on function remove_application_contact(text, text) to authenticated;

-- The check and the rating. The Coop Officer only, while the file is being checked.
create or replace function record_contact_check(p_ref text, p_role text, p_check jsonb)
returns contact_checks
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  a loan_applications;
  c application_contacts;
  row contact_checks;
  att jsonb := coalesce(p_check -> 'attempts', '[]'::jsonb);
  one jsonb;
  eff text := nullif(p_check ->> 'effect', '');
  sug text := nullif(p_check ->> 'suggested_effect', '');
  note text := nullif(btrim(coalesce(p_check ->> 'effect_note', '')), '');
begin
  if is_client_session() and coalesce(current_role_name()::text, '') <> 'coop_officer' then
    raise exception 'Only the Coop Officer checks a co-maker or trusted contact.' using errcode = '42501';
  end if;
  if me.id is null then raise exception 'The check is recorded by a named officer.' using errcode = '42501'; end if;
  select * into a from loan_applications where ref = p_ref for update;
  if a.id is null then raise exception 'Application not found.' using errcode = 'no_data_found'; end if;
  if a.status not in ('Under Verification', 'Under CI') then
    raise exception 'References are checked while the application is under verification or credit investigation.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from ci_investigations where application_id = a.id and completed_at is not null) then
    raise exception 'The credit investigation is already submitted. References are closed for this application.' using errcode = 'check_violation';
  end if;
  select * into c from application_contacts where application_ref = p_ref and role = p_role for update;
  if c.id is null then raise exception 'There is no such reference on this application.' using errcode = 'no_data_found'; end if;

  if jsonb_typeof(att) <> 'array' or jsonb_array_length(att) > 3 then
    raise exception 'A reference is tried at most 3 times.' using errcode = 'check_violation';
  end if;
  for one in select * from jsonb_array_elements(att) loop
    if jsonb_typeof(one) <> 'object' or coalesce(one ->> 'how', '') not in ('call', 'visit', 'message')
       or coalesce(one ->> 'reached', '') not in ('true', 'false') or coalesce(one ->> 'on', '') !~ '^\d{4}-\d{2}-\d{2}$'
       or (one ->> 'on')::date > current_date + 1 then
      raise exception 'Each try needs a date that is not in the future, how it was tried and whether the person was reached.' using errcode = 'check_violation';
    end if;
  end loop;
  if eff is not null and eff not in ('strengthens', 'neutral', 'weakens', 'blocks') then
    raise exception 'Choose strengthens, neutral, weakens or blocks.' using errcode = 'check_violation';
  end if;
  if eff is not null and sug is not null and eff <> sug and (note is null or char_length(note) < 5) then
    raise exception 'The rating differs from what the rules suggested. Say why in a short note.' using errcode = 'check_violation';
  end if;
  if p_role = 'trusted_contact' and (p_check ->> 'capacity_seen') is not null then
    raise exception 'Capacity is asked of a co-maker only.' using errcode = 'check_violation';
  end if;

  insert into contact_checks (contact_id, attempts, knows_borrower, willing, capacity_seen, conflict, standing,
                              consent_confirmed, effect, effect_note, suggested_effect, checked_by, checked_by_user_id, checked_at)
  values (c.id, att, (p_check ->> 'knows_borrower')::boolean, (p_check ->> 'willing')::boolean,
          (p_check ->> 'capacity_seen')::boolean, nullif(p_check ->> 'conflict', ''), nullif(btrim(coalesce(p_check ->> 'standing', '')), ''),
          (p_check ->> 'consent_confirmed')::boolean, eff, note, sug, coalesce(me.full_name, 'System'), me.id, now())
  on conflict (contact_id) do update set
    attempts = excluded.attempts, knows_borrower = excluded.knows_borrower, willing = excluded.willing,
    capacity_seen = excluded.capacity_seen, conflict = excluded.conflict, standing = excluded.standing,
    consent_confirmed = excluded.consent_confirmed, effect = excluded.effect, effect_note = excluded.effect_note,
    suggested_effect = excluded.suggested_effect, checked_by = excluded.checked_by,
    checked_by_user_id = excluded.checked_by_user_id, checked_at = excluded.checked_at, updated_at = now()
  returning * into row;
  return row;
end $$;
revoke all on function record_contact_check(text, text, jsonb) from public;
grant execute on function record_contact_check(text, text, jsonb) to authenticated;

-- ─── the data-change trail: which columns, never the values ─────────────────
create or replace function audit_contact_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  k text; changed text[] := '{}';
  who text := case tg_table_name when 'application_contacts' then (r ->> 'role') else 'check' end;
  ref text := case tg_table_name when 'application_contacts' then r ->> 'application_ref'
                else (select ac.application_ref from application_contacts ac where ac.id = (r ->> 'contact_id')::bigint) end;
begin
  if tg_op = 'UPDATE' then
    for k in select key from jsonb_each(n) loop
      if k not in ('updated_at') and (o -> k) is distinct from (n -> k) then changed := changed || k; end if;
    end loop;
    if cardinality(changed) = 0 then return null; end if;
  end if;
  insert into audit_logs (user_id, full_name, username, role, module, action, record,
                          previous_value, updated_value, outcome, source, table_name)
  values (me.id, coalesce(me.full_name, case when is_client_session() then 'Unknown session' else 'Server (no user named)' end),
          me.username, me.role::text, 'Co-maker and trusted contact',
          case tg_op when 'INSERT' then 'Added ' || who when 'DELETE' then 'Removed ' || who
                     else 'Changed ' || who || ': ' || array_to_string(changed, ', ') end,
          ref, null, null, 'Success', 'database', tg_table_name);
  return null;
end $$;

drop trigger if exists t_audit_contact on application_contacts;
create trigger t_audit_contact after insert or update or delete on application_contacts
  for each row execute function audit_contact_change();
drop trigger if exists t_audit_contact on contact_checks;
create trigger t_audit_contact after insert or update or delete on contact_checks
  for each row execute function audit_contact_change();

-- ─── erasure: a borrower's retention ends, so do their references' details ──
-- Replaces 003's function and adds one step: the people named on this borrower's applications.
create or replace function anonymise_borrower(p_borrower_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update borrowers set
    full_name = 'Anonymised borrower ' || borrower_ref,
    house_no = null, street = null, subdivision = null,
    contact = null, email = null, business = null,
    status = 'Archived', anonymised_at = now()
  where id = p_borrower_id and anonymised_at is null;

  update loan_applications set
    full_name = 'Anonymised', house_no = null, street = null,
    subdivision = null, contact = null, email = null,
    latitude = null, longitude = null
  where borrower_id = p_borrower_id;

  -- The co-maker and trusted contact never agreed to be kept for ever. Their details go; that a
  -- reference existed, and how it was rated, stays for the record.
  update application_contacts set
    full_name = 'Erased', relationship = 'Erased', phone = '00000000000',
    barangay = null, address = null, occupation = null, monthly_income = null
  where application_ref in (select ref from loan_applications where borrower_id = p_borrower_id);
  update contact_checks set standing = null
  where contact_id in (select c.id from application_contacts c
                       join loan_applications l on l.ref = c.application_ref where l.borrower_id = p_borrower_id);
  update contact_checks set attempts = coalesce((select jsonb_agg(e - 'note') from jsonb_array_elements(attempts) e), '[]'::jsonb)
  where contact_id in (select c.id from application_contacts c
                       join loan_applications l on l.ref = c.application_ref where l.borrower_id = p_borrower_id);
end $$;

commit;

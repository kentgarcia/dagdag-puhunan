-- Rolls back 028. Run by hand, before 027_down.
-- The people named as a co-maker or trusted contact, and the officer's checks of them, go with the tables.
-- anonymise_borrower() goes back to the version in 003 (it no longer erases references, because there are none).
begin;
drop trigger if exists t_audit_contact on contact_checks;
drop trigger if exists t_audit_contact on application_contacts;
drop function if exists audit_contact_change();
drop function if exists record_contact_check(text, text, jsonb);
drop function if exists remove_application_contact(text, text);
drop function if exists save_application_contact(text, text, jsonb);
drop table if exists contact_checks;
drop table if exists application_contacts;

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
end $$;
commit;

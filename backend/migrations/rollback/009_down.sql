-- Rolls back 009. Run by hand; it is not picked up by npm run migrate.
-- New rows have their barangay text rewritten to the list's spelling; existing
-- rows' text was never changed. Only the standardized id and the reference
-- tables are removed.
begin;
drop trigger if exists t_borrower_barangay    on borrowers;
drop trigger if exists t_application_barangay on loan_applications;
drop function if exists borrower_barangay_fill();
drop function if exists application_barangay_guard();
drop view     if exists barangay_review;
alter table borrowers         drop column if exists barangay_id;
alter table loan_applications drop column if exists barangay_id;
drop trigger if exists t_barangays_guard on barangays;
drop function if exists barangays_guard();
drop table if exists barangay_aliases;
drop table if exists barangays;
drop function if exists resolve_barangay(text);
drop function if exists barangay_key(text);
commit;

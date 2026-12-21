-- Rolls back 027. Run by hand, before 026_down.
-- The answers go. Borrower links that a "same person" answer made on an application stay: they are
-- ordinary loan_applications.borrower_id values, and a wrong one is corrected on the record itself.
begin;
drop function if exists decide_identity(text, text, text);
drop table if exists identity_decisions;
commit;

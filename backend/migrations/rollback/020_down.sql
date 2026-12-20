-- Rolls back 020. Run by hand, before 019_down.
-- Drops every stored PIN hash. Staff then sign in with the password only until
-- 020 is applied again, when each sets a new PIN at the next sign-in.
begin;
drop table if exists user_pins;
commit;

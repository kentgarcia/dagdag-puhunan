-- Rolls back 021. Run by hand, before 020_down. Drops any open PIN reset codes.
begin;
drop table if exists pin_reset_codes;
commit;

-- Rolls back 017. Run by hand, before 016_down.
-- Everyone returns to the device setting; nothing else is affected.
begin;
alter table users drop constraint if exists users_theme_check;
alter table users drop column if exists theme;
commit;

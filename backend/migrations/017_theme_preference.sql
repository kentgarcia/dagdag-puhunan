-- 017 · Theme preference (dark mode, approved 23 Nov 2026: "A. pls").
--
-- Why: each person chooses Light, Dark or Match my device, and the choice
-- follows them to any computer they sign in on. It is stored on their own
-- users row, so the existing users_self_update policy already limits who can
-- change it: a person changes only their own (role and status stay locked by
-- that policy's check).
--
-- A change is recorded by the database audit trail like any other users column.
-- Additive and reversible: see rollback/017_down.sql.
begin;

alter table users
  add column if not exists theme text not null default 'system';

alter table users drop constraint if exists users_theme_check;
alter table users add constraint users_theme_check check (theme in ('system', 'light', 'dark'));

comment on column users.theme is
  'Screen appearance chosen by this person: system (match the device), light or dark. Printing is always light.';

commit;

-- 020 · Sign-in PIN for staff accounts (P-A, approved 25 Nov 2026).
--
-- Why: the sign-in code step was simulated (the code was shown on screen, and
-- skipped with the API). It is replaced by a real second check: each staff
-- member (LGU Admin, Coop Officer, City Councilor, System Administrator)
-- chooses their own 6-digit PIN at first sign-in and enters it after the
-- password from then on.
--
-- What is stored: a scrypt hash of the PIN (never the PIN), when it was set,
-- and the wrong-PIN count and lock time. The table is closed to every account:
-- row level security is on with no policy, so only the API's service role
-- reads or writes it. There is deliberately NO audit_row_change trigger: that
-- trigger copies row values into the activity log, and the hash must not be
-- copied anywhere. The API writes its own log entries (PIN set, wrong PIN,
-- locked, reset) without the hash.
--
-- Additive and reversible: see rollback/020_down.sql.
begin;

create table if not exists user_pins (
  user_id       bigint      primary key references users(id) on delete cascade,
  pin_hash      text        not null check (pin_hash like 'scrypt$%'),
  set_at        timestamptz not null default now(),
  failed_count  integer     not null default 0 check (failed_count between 0 and 10),
  locked_until  timestamptz
);

alter table user_pins enable row level security;
-- No policies: no signed-in account can select, insert, update or delete a row.
-- The service role used by the API bypasses RLS.

commit;

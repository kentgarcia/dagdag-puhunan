-- 021 · Forgot your PIN? (F1, approved 26 Nov 2026).
--
-- A staff member who forgot their sign-in PIN asks for a 6-digit code by email
-- (after re-entering their password), then sets a new PIN with it. Only a
-- SHA-256 hash of the code is kept. A code lasts 5 minutes, allows 5 tries, works
-- once, and asking for a new one cancels the old. Closed to every account (RLS
-- on, no policy): only the API's service role reads or writes it. No row trigger
-- into the activity log; the API logs each step without the code.
--
-- Additive and reversible: see rollback/021_down.sql.
begin;

create table if not exists pin_reset_codes (
  id          bigserial   primary key,
  user_id     bigint      not null references users(id) on delete cascade,
  code_hash   text        not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  attempts    integer     not null default 0 check (attempts between 0 and 10),
  used_at     timestamptz,
  request_ip  inet,
  constraint pin_code_expiry_after_issue check (expires_at > created_at)
);
create index if not exists pin_reset_codes_open_idx on pin_reset_codes (user_id) where used_at is null;

alter table pin_reset_codes enable row level security;
-- No policies: no signed-in account can read or change a code row.

commit;

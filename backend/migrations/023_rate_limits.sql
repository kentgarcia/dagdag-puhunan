-- 023 · Sign-in and reset limits that hold on every server (docs/SPEC.md SEC-05, T4.3).
--
-- The limits used to be counted in each server instance's memory. On Vercel there are many
-- instances and each restarts often, so the counts reset and a guesser was barely slowed
-- down. They now live here, shared by all instances:
--
--   rate_limits       one row per counter. The key is a SHA-256 of "<bucket>:<ip>:<identifier>",
--                     so no email address or IP is stored in the clear.
--   rate_limit_hit    adds one hit in a single atomic statement and returns the count and the
--                     time the window ends. Concurrent requests cannot both read "4 of 5".
--   rate_limit_miss   takes one hit back (used when a successful sign-in must not count).
--   rate_limit_clear  forgets a counter.
--   reset_token_try   counts one attempt at the user's open password-reset code and returns
--                     the number of attempts so far, so a code can be guessed only a few times.
--
-- Closed to every account (RLS on, no policy) and to every role except the API's service role.
-- Additive and reversible: see rollback/023_down.sql.
begin;

create table if not exists rate_limits (
  key        text        primary key check (key ~ '^[0-9a-f]{64}$'),
  hits       integer     not null check (hits >= 0),
  reset_at   timestamptz not null
);
create index if not exists rate_limits_expiry_idx on rate_limits (reset_at);

alter table rate_limits enable row level security;
-- No policies: no signed-in account can read or change a counter.
grant select, insert, update, delete on rate_limits to service_role;

create or replace function rate_limit_hit(p_key text, p_window_ms integer)
returns table (total_hits integer, window_ends timestamptz)
language plpgsql security definer set search_path = public
as $$
begin
  -- Housekeeping: now and then, drop counters that ended long ago.
  if random() < 0.02 then
    delete from rate_limits r where r.reset_at < now() - interval '1 day';
  end if;

  return query
  insert into rate_limits as r (key, hits, reset_at)
  values (p_key, 1, now() + (p_window_ms || ' milliseconds')::interval)
  on conflict (key) do update
    set hits     = case when r.reset_at <= now() then 1 else r.hits + 1 end,
        reset_at = case when r.reset_at <= now() then now() + (p_window_ms || ' milliseconds')::interval
                        else r.reset_at end
  returning r.hits, r.reset_at;
end $$;

create or replace function rate_limit_miss(p_key text)
returns void
language sql security definer set search_path = public
as $$
  update rate_limits set hits = greatest(hits - 1, 0) where key = p_key and reset_at > now();
$$;

create or replace function rate_limit_clear(p_key text)
returns void
language sql security definer set search_path = public
as $$
  delete from rate_limits where key = p_key;
$$;

-- Password-reset codes: how many times has this user's open code been tried?
alter table password_reset_tokens add column if not exists attempts integer not null default 0;

create or replace function reset_token_try(p_user_id bigint)
returns integer
language sql security definer set search_path = public
as $$
  update password_reset_tokens set attempts = attempts + 1
   where user_id = p_user_id and used_at is null and expires_at > now()
  returning attempts;
$$;

revoke all on function rate_limit_hit(text, integer) from public, anon, authenticated;
revoke all on function rate_limit_miss(text)         from public, anon, authenticated;
revoke all on function rate_limit_clear(text)        from public, anon, authenticated;
revoke all on function reset_token_try(bigint)       from public, anon, authenticated;
grant execute on function rate_limit_hit(text, integer) to service_role;
grant execute on function rate_limit_miss(text)         to service_role;
grant execute on function rate_limit_clear(text)        to service_role;
grant execute on function reset_token_try(bigint)       to service_role;

commit;

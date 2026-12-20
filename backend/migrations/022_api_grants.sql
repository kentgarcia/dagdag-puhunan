-- 022 · Explicit table and sequence grants for the API's database roles.
--
-- Supabase projects created from late 2026 no longer hand `select/insert/update/delete`
-- on new tables (or `usage` on new sequences) to the API roles automatically. Tables made
-- by migrations 001-021 then exist, with row level security and policies in place, but the
-- API gets "permission denied for table ..." on every query, the service key included.
-- Older projects were granted these by default, so there this migration changes nothing.
--
-- Who gets what, and why:
--   service_role   the API's server connection (admin()): read and write every app table.
--   authenticated  a signed-in user's own connection (forUser(token)): row level security
--                  decides which rows. Reads v_arrears, which the payments and reports
--                  routes query on the user's behalf.
--   anon           nothing. The browser never calls the Data API; it signs in through the
--                  API, which uses Supabase Auth, not these tables.
--
-- Left out on purpose: schema_migrations (it has no row level security; only the
-- migration runner, connecting as the owner, touches it).
--
-- Only tables with row level security on are granted, so a table added later without it
-- is never exposed by re-running this file. Give each new table its grant in the migration
-- that creates it.
--
-- Idempotent. Reversible: see rollback/022_down.sql.
begin;

do $$
declare t record;
begin
  for t in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('grant select, insert, update, delete on table public.%I to authenticated, service_role', t.relname);
  end loop;
end $$;

grant select on public.v_arrears to authenticated, service_role;
grant select on public.barangay_review to service_role;

-- Inserts that take their id from a sequence need usage on it.
grant usage, select on all sequences in schema public to authenticated, service_role;

commit;

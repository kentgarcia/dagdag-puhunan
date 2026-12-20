-- Rolls back 022. Run by hand, before 021_down.
-- Only for a project where 022 supplied these grants. On an older project they came from
-- Supabase's defaults, and revoking them would lock the API out of every table.
begin;

do $$
declare t record;
begin
  for t in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('revoke select, insert, update, delete on table public.%I from authenticated, service_role', t.relname);
  end loop;
end $$;

revoke select on public.v_arrears from authenticated, service_role;
revoke select on public.barangay_review from service_role;
revoke usage, select on all sequences in schema public from authenticated, service_role;

commit;

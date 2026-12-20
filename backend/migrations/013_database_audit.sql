-- 013 · IMP-03 · The activity log is written by the database, and tampering shows.
--
-- 1. Every insert, change and removal on the programme's main tables is logged
--    by a trigger, with who did it taken from the session:
--      · a client session (anon / authenticated): the user whose auth.uid() it is;
--      · the API's service connection: the user the API names in the request
--        header x-dp-actor (PostgREST passes headers as request.headers). The
--        header is honoured only for the service connection, never for a client.
--    These rows carry source 'database'. The API's own descriptive entries
--    (source 'api') stay as they are.
-- 2. The log stays append-only (001's rules turn UPDATE and DELETE into no-ops)
--    and every new row is chained to the one before it: chain_seq is the order,
--    prev_hash the previous row's hash, row_hash a SHA-256 of this row's content
--    and prev_hash. A row edited or removed by someone able to bypass the rules
--    breaks the chain, and verify_audit_chain() reports where.
-- 3. Rows written before 013 are left exactly as they are (no backfill, no
--    update): they have no chain_seq and are reported as "not chained".
--
-- What is not copied into the log: password hashes and salts, reset-token
-- hashes, storage paths, and the contents of long or structured fields (form
-- answers, OCR text). For those the log records that the field changed.
--
-- Additive and reversible: see rollback/013_down.sql.
begin;

alter table audit_logs
  add column if not exists source     text not null default 'api' check (source in ('api', 'database')),
  add column if not exists table_name text,
  add column if not exists chain_seq  bigint unique,
  add column if not exists prev_hash  text,
  add column if not exists row_hash   text;

-- ─── who is acting ──────────────────────────────────────────────────────────
create or replace function audit_actor() returns users
language plpgsql stable security definer set search_path = public as $$
declare me users; hdr text;
begin
  if auth.uid() is not null then
    select * into me from users where auth_uid = auth.uid();
    return me;
  end if;
  if not is_client_session() then
    begin
      hdr := (nullif(current_setting('request.headers', true), '')::json) ->> 'x-dp-actor';
    exception when others then hdr := null; end;
    if hdr ~ '^\d{1,18}$' then
      select * into me from users where id = hdr::bigint;
    end if;
  end if;
  return me;
end $$;

-- ─── the chain ──────────────────────────────────────────────────────────────
create or replace function audit_row_hash(a audit_logs) returns text
language sql immutable as $$
  select encode(sha256(convert_to(jsonb_build_array(
    a.chain_seq, a.prev_hash, a.id, to_char(a.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    a.user_id, a.full_name, a.username, a.role, a.module, a.action, a.record,
    a.previous_value, a.updated_value, a.device, host(a.ip_address), a.outcome, a.source, a.table_name
  )::text, 'UTF8')), 'hex')
$$;

create or replace function audit_chain() returns trigger
language plpgsql security definer set search_path = public as $$
declare last audit_logs;
begin
  -- One writer at a time, so chain_seq has no gaps and each row names the true previous one.
  perform pg_advisory_xact_lock(hashtext('audit_logs_chain'));
  select * into last from audit_logs where chain_seq is not null order by chain_seq desc limit 1;
  new.chain_seq := coalesce(last.chain_seq, 0) + 1;
  new.prev_hash := coalesce(last.row_hash, 'genesis');
  new.row_hash  := null;
  new.row_hash  := audit_row_hash(new);
  return new;
end $$;
drop trigger if exists t_audit_chain on audit_logs;
create trigger t_audit_chain before insert on audit_logs
  for each row execute function audit_chain();

-- Checks every chained row in order. ok is false at the first row whose hash or
-- link does not match; first_bad_id names it (null when the row is missing).
create or replace function verify_audit_chain()
returns table (ok boolean, checked bigint, first_bad_seq bigint, first_bad_id bigint, not_chained bigint)
language plpgsql stable security definer set search_path = public as $$
declare r audit_logs; expect_prev text := 'genesis'; n bigint := 0; seq bigint := 0;
begin
  if is_client_session() and coalesce(current_role_name()::text, '') not in ('super_admin', 'lgu_admin') then
    raise exception 'Only the System Administrator or the LGU Admin can check the activity log.' using errcode = '42501';
  end if;
  not_chained := (select count(*) from audit_logs where chain_seq is null);
  for r in select * from audit_logs where chain_seq is not null order by chain_seq loop
    seq := seq + 1;
    if r.chain_seq <> seq or r.prev_hash is distinct from expect_prev or r.row_hash is distinct from audit_row_hash(r) then
      ok := false; checked := n;
      first_bad_seq := seq;
      first_bad_id := case when r.chain_seq = seq then r.id end;
      return next; return;
    end if;
    expect_prev := r.row_hash; n := n + 1;
  end loop;
  ok := true; checked := n; first_bad_seq := null; first_bad_id := null;
  return next;
end $$;
revoke all on function verify_audit_chain() from public;
grant execute on function verify_audit_chain() to authenticated;

-- ─── the data-change trail ──────────────────────────────────────────────────
create or replace function audit_value(col text, v jsonb) returns text
language sql immutable as $$
  select case
    when v is null or v = 'null'::jsonb then null
    when col in ('password_hash', 'password_salt', 'token_hash', 'storage_path', 'auth_uid') then '(hidden)'
    when jsonb_typeof(v) in ('object', 'array') then '(changed)'
    when length(v #>> '{}') > 200 then '(changed)'
    else v #>> '{}' end
$$;

create or replace function audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me users := audit_actor();
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  k text; changed text[] := '{}'; prev text := ''; upd text := '';
  module text := case tg_table_name
    when 'loan_applications' then 'Applications' when 'repayments' then 'Loan Accounts'
    when 'payments' then 'Collections' when 'users' then 'User Management'
    when 'documents' then 'Documents' when 'application_forms' then 'Application Forms'
    when 'system_settings' then 'System Settings' when 'edit_requests' then 'Edit Requests'
    when 'ci_investigations' then 'Credit Investigation' else tg_table_name end;
begin
  if tg_op = 'UPDATE' then
    for k in select key from jsonb_each(n) loop
      if k not in ('updated_at', 'updated_by', 'last_login_at') and (o -> k) is distinct from (n -> k) then
        changed := changed || k;
        prev := prev || case when prev = '' then '' else '; ' end || k || ': ' || coalesce(audit_value(k, o -> k), '—');
        upd  := upd  || case when upd  = '' then '' else '; ' end || k || ': ' || coalesce(audit_value(k, n -> k), '—');
      end if;
    end loop;
    if cardinality(changed) = 0 then return null; end if;
  end if;
  insert into audit_logs (user_id, full_name, username, role, module, action, record,
                          previous_value, updated_value, outcome, source, table_name)
  values (me.id, coalesce(me.full_name, case when is_client_session() then 'Unknown session' else 'Server (no user named)' end),
          me.username, me.role::text, module,
          case tg_op when 'INSERT' then 'Record added' when 'DELETE' then 'Record removed'
                     else 'Changed ' || array_to_string(changed, ', ') end,
          coalesce(r ->> 'ref', r ->> 'application_ref', r ->> 'username', r ->> 'key', r ->> 'id'),
          left(nullif(prev, ''), 2000), left(nullif(upd, ''), 2000), 'Success', 'database', tg_table_name);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['loan_applications', 'repayments', 'payments', 'users', 'documents',
                           'application_forms', 'system_settings', 'edit_requests', 'ci_investigations'] loop
    execute format('drop trigger if exists t_audit_row_change on %I', t);
    execute format('create trigger t_audit_row_change after insert or update or delete on %I
                    for each row execute function audit_row_change()', t);
  end loop;
end $$;

commit;

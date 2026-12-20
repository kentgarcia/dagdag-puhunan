-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 010 Application fields (revision list items 1.1 and 1.3)
--
-- 1.1  The borrower's name is kept in parts (surname, first name, middle
--      initial) as well as the one-line full_name every list, search and
--      duplicate check already uses. Existing rows keep full_name only: a full
--      name cannot be split reliably ("Maria Dela Cruz"), so none is guessed.
-- 1.3  The minimum loan becomes 2,000 (it was 10,000). The maximum stays 50,000.
--
-- Additive and reversible: see rollback/010_down.sql.
-- ─────────────────────────────────────────────────────────────────────────────
begin;

alter table loan_applications
  add column if not exists surname        text,
  add column if not exists first_name     text,
  add column if not exists middle_initial text;
alter table loan_applications drop constraint if exists middle_initial_is_short;
alter table loan_applications add constraint middle_initial_is_short
  check (middle_initial is null or middle_initial ~ '^[A-Za-zÑñ]{1,2}$');

alter table loan_applications drop constraint if exists loan_applications_amount_check;
alter table loan_applications add constraint loan_applications_amount_check
  check (amount between 2000 and 50000);

-- The assisted route carries the name parts too.
create or replace function create_assisted_application(p_app jsonb, p_thumbmark jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     users;
  a      loan_applications;
  mime   text := coalesce(p_thumbmark->>'mime_type', '');
  size   bigint;
begin
  select * into me from users where auth_uid = auth.uid() and status = 'Active';
  if me.id is null or not can_encode_on_behalf() then
    raise exception 'Your role cannot encode an application on a borrower''s behalf.' using errcode = '42501';
  end if;

  if p_thumbmark is null or coalesce(p_thumbmark->>'storage_path', '') = '' then
    raise exception 'Upload the scanned or photographed form with the borrower''s thumbmark before submitting.'
      using errcode = 'check_violation';
  end if;
  if mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then
    raise exception 'The thumbmarked form must be a JPG, PNG, WebP or PDF file.' using errcode = 'check_violation';
  end if;
  begin size := (p_thumbmark->>'byte_size')::bigint; exception when others then size := 0; end;
  if size is null or size < 1 or size > 8 * 1024 * 1024 then
    raise exception 'The thumbmarked form must be larger than 0 and no more than 8MB.' using errcode = 'check_violation';
  end if;

  -- Same table, same constraints and triggers as a self-submission, so the
  -- one-live-loan rule and every other business rule apply unchanged.
  insert into loan_applications (
    full_name, surname, first_name, middle_initial, business, category_slug, category_other, house_no, street, subdivision,
    barangay, contact, email, amount, purpose, term_months,
    officer, status, encoded_on_behalf, encoded_by_user_id, encoded_at)
  values (
    p_app->>'full_name', p_app->>'surname', p_app->>'first_name', p_app->>'middle_initial', p_app->>'business', p_app->>'category_slug', p_app->>'category_other',
    p_app->>'house_no', p_app->>'street', p_app->>'subdivision',
    p_app->>'barangay', p_app->>'contact', p_app->>'email',
    (p_app->>'amount')::numeric, p_app->>'purpose', (p_app->>'term_months')::int,
    me.full_name, 'Pending', true, me.id, now())
  returning * into a;

  insert into documents (application_id, doc_type, file_name, mime_type, byte_size, storage_path, uploaded_by, witness_name)
  values (a.id, 'Thumbmark Form', coalesce(nullif(p_thumbmark->>'file_name', ''), 'thumbmark-form'),
          mime, size::int, p_thumbmark->>'storage_path', me.full_name,
          nullif(btrim(coalesce(p_thumbmark->>'witness_name', '')), ''));

  insert into application_history (application_id, actor_user_id, actor_name, on_behalf_of, event)
  values (a.id, me.id, me.full_name, a.full_name,
          'Encoded by ' || me.full_name || ' on behalf of ' || a.full_name);

  -- The file name and storage path are deliberately left out of the log.
  insert into audit_logs (user_id, full_name, username, role, module, action, record, updated_value)
  values (me.id, me.full_name, me.username, me.role::text, 'Applications',
          'Encoded application on behalf of a borrower', a.ref, 'Thumbmark form attached');

  return to_jsonb(a);
end $$;

commit;

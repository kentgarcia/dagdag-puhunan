-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 009 Standardized barangays (R3)
--
-- One reference table holds the barangays of the City of San Pedro, Laguna.
-- Applications and borrowers keep their original text AND gain a barangay_id.
--   - Existing rows are mapped only where the text matches one barangay
--     unambiguously (case, spacing, punctuation and listed variant spellings
--     ignored). Anything else keeps barangay_id empty and appears in
--     barangay_review for a person to decide. Nothing is overwritten.
--   - New applications must name a barangay on the list; the database rejects
--     anything else.
--
-- THE LIST STILL NEEDS THE TEAM'S CONFIRMATION. The 27 names are the ones the
-- system already used; public directories of the city list the same 27.
-- psgc_code is left empty until the team copies the codes from the Philippine
-- Statistics Authority's PSGC publication; no code is guessed here. Sources
-- differ on two spellings ("G.S.I.S." / "GSIS", "Sampaguita Village" /
-- "Sampaguita"); both forms resolve to the same row until the team decides.
--
-- Additive and reversible: see rollback/009_down.sql.
-- ─────────────────────────────────────────────────────────────────────────────
begin;

-- Reduces a barangay name to letters and digits so "G.S.I.S.", "GSIS" and
-- "g s i s" compare equal; a leading "Brgy."/"Barangay" is ignored.
create or replace function barangay_key(t text) returns text
language sql immutable as $$
  select regexp_replace(
           regexp_replace(translate(lower(coalesce(t, '')), 'ñáéíóúü', 'naeiouu'),
                          '\m(brgy|bgy|barangay)\M\.?', '', 'g'),
           '[^a-z0-9]', '', 'g');
$$;

create table if not exists barangays (
  id           smallint    generated always as identity primary key,
  name         text        not null unique,
  key          text        generated always as (barangay_key(name)) stored unique,
  psgc_code    text        unique,                      -- empty until the team confirms it from the PSA file
  sort_order   smallint    not null,
  active       boolean     not null default true,
  confirmed    boolean     not null default false,      -- the team has verified this row
  confirmed_by text,
  confirmed_at timestamptz,
  source       text        not null default 'In use by the system before 009; confirm against the PSA PSGC list'
);

insert into barangays (name, sort_order) values
  ('Bagong Silang', 1), ('Calendola', 2), ('Chrysanthemum', 3), ('Cuyab', 4), ('Estrella', 5),
  ('Fatima', 6), ('G.S.I.S.', 7), ('Landayan', 8), ('Langgam', 9), ('Laram', 10),
  ('Magsaysay', 11), ('Maharlika', 12), ('Narra', 13), ('Nueva', 14), ('Pacita 1', 15),
  ('Pacita 2', 16), ('Poblacion', 17), ('Riverside', 18), ('Rosario', 19), ('Sampaguita Village', 20),
  ('San Antonio', 21), ('San Lorenzo Ruiz', 22), ('San Roque', 23), ('San Vicente', 24),
  ('Santo Niño', 25), ('United Bayanihan', 26), ('United Better Living', 27)
on conflict (name) do nothing;

-- Variant spellings that point at exactly one barangay. Area names such as
-- "Pacita Complex" are NOT listed: they are ambiguous, so they are flagged.
create table if not exists barangay_aliases (
  alias_key   text     primary key,
  barangay_id smallint not null references barangays(id),
  note        text
);
insert into barangay_aliases (alias_key, barangay_id, note)
select a.k, b.id, a.note from (values
  ('stonino',    'Santo Niño',         'Sto. Niño'),
  ('pacitai',    'Pacita 1',           'Pacita I'),
  ('pacitaii',   'Pacita 2',           'Pacita II'),
  ('sampaguita', 'Sampaguita Village', 'Sampaguita, as some directories list it')
) as a(k, n, note) join barangays b on b.name = a.n
on conflict (alias_key) do nothing;

-- The barangay id for a text value, or null when it matches none or several.
create or replace function resolve_barangay(t text) returns smallint
language sql stable as $$
  with k as (select barangay_key(t) as k),
  hits as (
    select b.id from barangays b, k where b.key = k.k and b.active
    union
    select a.barangay_id from barangay_aliases a join barangays b on b.id = a.barangay_id, k
    where a.alias_key = k.k and b.active)
  select case when count(*) = 1 then min(id) end from hits;
$$;

-- ─── REFERENCE TABLE ACCESS ──────────────────────────────────────────────────
alter table barangays        enable row level security;
alter table barangay_aliases enable row level security;
drop policy if exists barangays_read   on barangays;
drop policy if exists barangays_update on barangays;
drop policy if exists aliases_read     on barangay_aliases;
create policy barangays_read on barangays for select using (true);   -- reference data, public
create policy barangays_update on barangays for update
  using (has_role('super_admin')) with check (has_role('super_admin'));
create policy aliases_read on barangay_aliases for select using (true);
-- No insert or delete policy: names are never removed, only set inactive.

create or replace function barangays_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me users;
begin
  if new.name is distinct from old.name or new.id is distinct from old.id then
    raise exception 'A barangay cannot be renamed here. Set it inactive and add the corrected name.'
      using errcode = 'check_violation';
  end if;
  if new.confirmed and not old.confirmed then
    select * into me from users where auth_uid = auth.uid();
    new.confirmed_by := coalesce(me.full_name, 'System');
    new.confirmed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists t_barangays_guard on barangays;
create trigger t_barangays_guard before update on barangays
  for each row execute function barangays_guard();

-- ─── STANDARDIZED REFERENCE ON THE RECORDS ───────────────────────────────────
alter table loan_applications add column if not exists barangay_id smallint references barangays(id);
alter table borrowers         add column if not exists barangay_id smallint references barangays(id);
create index if not exists loan_applications_barangay_idx on loan_applications (barangay_id);
create index if not exists borrowers_barangay_idx         on borrowers (barangay_id);

-- Map existing rows only when the match is unambiguous. The text column is not touched.
update loan_applications set barangay_id = resolve_barangay(barangay) where barangay_id is null;
update borrowers         set barangay_id = resolve_barangay(barangay) where barangay_id is null;

-- Rows that could not be mapped, for a person to review. The view runs with the
-- caller's rights, so row-level security still applies.
create or replace view barangay_review with (security_invoker = on) as
  select 'loan_applications'::text as source, id, ref as record, barangay as value
    from loan_applications where barangay_id is null
  union all
  select 'borrowers'::text, id, borrower_ref, barangay
    from borrowers where barangay_id is null;

-- Applications: the server rejects a barangay that is not on the list, and
-- keeps the text and the id in agreement.
create or replace function application_barangay_guard() returns trigger
language plpgsql set search_path = public as $$
declare rid smallint; canonical text;
begin
  if tg_op = 'UPDATE' and new.barangay is not distinct from old.barangay
                      and new.barangay_id is not distinct from old.barangay_id then
    return new;                      -- untouched rows (legacy values included) are left alone
  end if;

  if new.barangay_id is not null and (tg_op = 'INSERT' or new.barangay_id is distinct from old.barangay_id) then
    select name into canonical from barangays where id = new.barangay_id and active;
    if canonical is null then
      raise exception 'That barangay is not in the City of San Pedro list.' using errcode = 'check_violation';
    end if;
    if tg_op = 'INSERT' and new.barangay is not null and btrim(new.barangay) <> ''
       and resolve_barangay(new.barangay) is distinct from new.barangay_id then
      raise exception 'The barangay name and barangay code do not match.' using errcode = 'check_violation';
    end if;
    new.barangay := canonical;
    return new;
  end if;

  rid := resolve_barangay(new.barangay);
  if rid is null then
    raise exception 'Barangay "%" is not in the City of San Pedro list. Choose one from the list.', new.barangay
      using errcode = 'check_violation';
  end if;
  select name into canonical from barangays where id = rid;
  new.barangay_id := rid;
  new.barangay := canonical;          -- one spelling in the table, whatever was typed
  return new;
end $$;
drop trigger if exists t_application_barangay on loan_applications;
create trigger t_application_barangay before insert or update of barangay, barangay_id on loan_applications
  for each row execute function application_barangay_guard();

-- Borrowers copy their application's barangay; a legacy value that cannot be
-- mapped must not block approval, so it is left flagged instead of rejected.
create or replace function borrower_barangay_fill() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.barangay_id is null or (tg_op = 'UPDATE' and new.barangay is distinct from old.barangay) then
    new.barangay_id := resolve_barangay(new.barangay);
  end if;
  return new;
end $$;
drop trigger if exists t_borrower_barangay on borrowers;
create trigger t_borrower_barangay before insert or update of barangay on borrowers
  for each row execute function borrower_barangay_fill();

commit;

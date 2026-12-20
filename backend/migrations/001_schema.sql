-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — schema
--
-- Every table and column here is derived from what the frontend already reads
-- and writes, so the two cannot disagree on day one.
--
-- Several defects fixed in the interface are enforced again here, deliberately.
-- A rule that lives only in the client is a convention; a rule in the database
-- is a guarantee. Reference-number collisions, ledger drift, duplicate active
-- loans and invalid status transitions were all client-side bugs at some point
-- in this project — each now has a constraint behind it.
-- ─────────────────────────────────────────────────────────────────────────────

begin;

-- Every extension the schema depends on, created before anything uses it.
-- citext and pg_trgm were both used below without being created — the first
-- would have failed on the users table, twelve lines in.
create extension if not exists "pgcrypto";   -- gen_random_uuid, crypt
create extension if not exists "citext";     -- case-insensitive username and email
create extension if not exists "pg_trgm";    -- trigram index for name search

-- ─── ENUMS ───────────────────────────────────────────────────────────────────
-- Enumerated rather than free text: a typo in a status is a silent data fault
-- that surfaces weeks later as a record missing from every filter.
create type user_role      as enum ('lgu_admin','coop_officer','city_councilor','msme_borrower');
create type account_status as enum ('Active','Inactive','Suspended');
create type app_status     as enum ('Pending','Under Verification','Under CI','Approved',
                                    'Released','Active','Overdue','Closed','Rejected');
create type repay_status   as enum ('Active','Overdue','Closed');
create type ref_status     as enum ('Available','Consumed','Revoked');
create type ci_stage       as enum ('assigned','field','employment','scoring','completed');
create type fund_source    as enum ('LGU','City_Councilor');


-- ─── USERS ───────────────────────────────────────────────────────────────────
-- Accounts and credentials are one row. They were two structures in the client
-- for a while, and an account created without a credential could not sign in —
-- the single most reported fault in this project. A NOT NULL password_hash
-- makes that state unrepresentable.
create table users (
  id                   bigserial primary key,
  full_name            text        not null check (length(btrim(full_name)) between 2 and 120),
  username             citext      not null unique check (length(username) between 4 and 64),
  email                citext      not null unique,
  role                 user_role   not null,
  status               account_status not null default 'Active',
  office               text,
  cooperative          text,
  password_hash        text        not null,
  password_salt        text        not null,
  must_change_password boolean     not null default true,
  failed_attempts      int         not null default 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_by           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index users_role_idx   on users (role) where status = 'Active';
create index users_status_idx on users (status);


-- ─── REFERENCE NUMBERS ───────────────────────────────────────────────────────
-- Single-use by construction. Consumption is a status transition guarded by a
-- partial unique index, so two people cannot redeem the same code concurrently.
create table reference_numbers (
  code               text        primary key,
  issued_to_name     text        not null,
  role               user_role   not null default 'msme_borrower',
  issued_by          text        not null,
  issued_at          date        not null default current_date,
  status             ref_status  not null default 'Available',
  application_ref    text,
  consumed_at        timestamptz,
  consumed_by_user_id bigint     references users(id) on delete set null,
  -- A consumed code must say who consumed it and when; an available one must not.
  constraint consumption_is_complete check (
    (status = 'Consumed' and consumed_at is not null and consumed_by_user_id is not null)
    or (status <> 'Consumed' and consumed_at is null and consumed_by_user_id is null)
  )
);
create unique index reference_one_account_per_user
  on reference_numbers (consumed_by_user_id) where consumed_by_user_id is not null;
create index reference_status_idx on reference_numbers (status) where status = 'Available';


-- ─── PASSWORD RESET ──────────────────────────────────────────────────────────
create table password_reset_tokens (
  id          bigserial primary key,
  user_id     bigint      not null references users(id) on delete cascade,
  token_hash  text        not null,          -- the token itself is never stored
  issued_at   timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  request_ip  inet,
  constraint expiry_after_issue check (expires_at > issued_at)
);
create index reset_user_idx  on password_reset_tokens (user_id) where used_at is null;
create index reset_token_idx on password_reset_tokens (token_hash);


-- ─── CATEGORIES ──────────────────────────────────────────────────────────────
create table categories (
  id         bigserial primary key,
  slug       text    not null unique check (slug ~ '^[a-z0-9-]+$'),
  name       text    not null,
  active     boolean not null default true,
  archived   boolean not null default false,
  sort_order int     not null default 0
);


-- ─── LOAN APPLICATIONS ───────────────────────────────────────────────────────
-- The reference number comes from a sequence, not from counting rows. Deriving
-- it from a count is what produced duplicates: a rejected insert left the count
-- unchanged and the next attempt was handed the same number.
create sequence loan_ref_seq;

create or replace function next_loan_ref() returns text
language sql volatile as $$
  select 'DP-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('loan_ref_seq')::text, 4, '0');
$$;

create table loan_applications (
  id                bigserial primary key,
  ref               text        not null unique default next_loan_ref(),
  borrower_user_id  bigint      references users(id) on delete set null,
  full_name         text        not null,
  business          text        not null,
  category_slug     text        references categories(slug),
  category_other    text,
  -- Address in parts; the single line is generated so the two cannot drift.
  house_no          text,
  street            text,
  subdivision       text,
  barangay          text        not null,
  city              text        not null default 'City of San Pedro',
  province          text        not null default 'Laguna',
  postal_code       text        not null default '4023',
  -- Assembled with || and coalesce only. concat_ws sat here first and Postgres
  -- refused the column: concat_ws is STABLE rather than IMMUTABLE because it
  -- accepts any type and calls type-output functions, which can be
  -- locale-dependent. A generated column has to be immutable — its stored value
  -- must never change meaning under a different setting.
  --
  -- Each optional part contributes ", part" only when it has content; the
  -- leading separator is then stripped. That way a record with no house number
  -- reads "Brgy. Landayan, City of San Pedro, Laguna 4023" rather than
  -- ", , Brgy. Landayan, ...".
  address       text generated always as (
                  btrim(ltrim(
                    coalesce(', ' || nullif(btrim(coalesce(house_no, '') || ' ' || coalesce(street, '')), ''), '') ||
                    coalesce(', ' || nullif(btrim(coalesce(subdivision, '')), ''), '') ||
                    ', Brgy. ' || barangay ||
                    ', ' || city ||
                    ', ' || province || ' ' || postal_code
                  , ', '))
                ) stored,
  latitude          double precision check (latitude  between 14.30 and 14.42),
  longitude         double precision check (longitude between 120.98 and 121.12),
  location_verified boolean     not null default false,
  contact           text,
  email             citext,
  amount            numeric(12,2) not null check (amount between 10000 and 50000),
  purpose           text,
  term_months       int         not null check (term_months in (6,12,18,24)),
  status            app_status  not null default 'Pending',
  officer           text,
  submitted_on      date        not null default current_date,
  fund_source       fund_source not null default 'LGU',
  priority          text        not null default 'Normal' check (priority in ('Low','Normal','High')),
  remarks           text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- "Other" is meaningless without a description.
  constraint other_category_described check (
    category_slug is distinct from 'other' or length(btrim(coalesce(category_other,''))) >= 3
  ),
  -- Coordinates are meaningful only as a pair.
  constraint coordinates_paired check (
    (latitude is null and longitude is null) or (latitude is not null and longitude is not null)
  )
);
create index apps_status_idx    on loan_applications (status);
create index apps_barangay_idx  on loan_applications (barangay);
create index apps_submitted_idx on loan_applications (submitted_on desc);
create index apps_borrower_idx  on loan_applications (borrower_user_id);
create index apps_name_trgm     on loan_applications using gin (full_name gin_trgm_ops);

-- One live loan per borrower. Enforced as a partial unique index so the
-- database refuses the second application rather than trusting the client to.
create unique index one_active_loan_per_borrower
  on loan_applications (lower(btrim(full_name)))
  where status in ('Pending','Under Verification','Under CI','Approved','Released','Active','Overdue');


-- ─── REPAYMENTS ──────────────────────────────────────────────────────────────
-- paid + balance = principal, always. Ledger drift was a real defect here: the
-- balance was floored at zero while paid rose by the full instalment, so a final
-- payment could record more collected than was ever lent.
create table repayments (
  id             bigserial primary key,
  application_id bigint       not null unique references loan_applications(id) on delete cascade,
  ref            text         not null unique references loan_applications(ref) on update cascade,
  loaned         numeric(12,2) not null check (loaned > 0),
  paid           numeric(12,2) not null default 0 check (paid >= 0),
  balance        numeric(12,2) not null check (balance >= 0),
  instalment_due numeric(12,2) not null default 0 check (instalment_due >= 0),
  due_date       date,
  status         repay_status not null default 'Active',
  collector      text,
  created_at     timestamptz  not null default now(),
  updated_at     timestamptz  not null default now(),
  constraint ledger_balances check (paid + balance = loaned),
  constraint instalment_within_balance check (instalment_due <= balance or balance = 0)
);
create index repay_status_idx on repayments (status);
create index repay_due_idx    on repayments (due_date) where status <> 'Closed';


-- ─── PAYMENTS ────────────────────────────────────────────────────────────────
-- Payment history was a JSON array on the repayment row. As its own table it can
-- be queried, reconciled against receipts, and audited — which is what the LGU
-- monitoring dashboard actually needs.
create table payments (
  id             bigserial primary key,
  repayment_id   bigint        not null references repayments(id) on delete cascade,
  payment_ref    text          not null unique,
  receipt_no     text          not null,
  paid_on        date          not null default current_date,
  amount         numeric(12,2) not null check (amount > 0),
  method         text          not null default 'Cash' check (method in ('Cash','Bank Transfer','GCash','Cheque')),
  balance_after  numeric(12,2) not null check (balance_after >= 0),
  recorded_by    text          not null,
  recorded_at    timestamptz   not null default now()
);
create index payments_repayment_idx on payments (repayment_id, paid_on desc);
create index payments_date_idx      on payments (paid_on desc);


-- ─── CREDIT INVESTIGATION ────────────────────────────────────────────────────
create table ci_investigations (
  id                bigserial primary key,
  application_id    bigint    not null unique references loan_applications(id) on delete cascade,
  application_ref   text      not null references loan_applications(ref) on update cascade,
  officer_user_id   bigint    references users(id) on delete set null,
  officer_name      text      not null,
  stage             ci_stage  not null default 'assigned',
  employment_type   text,
  employer          text,
  monthly_income    numeric(12,2) check (monthly_income >= 0),
  income_frequency  text,
  income_verified   boolean   not null default false,
  score_financial   int check (score_financial between 1 and 10),
  score_character   int check (score_character between 1 and 10),
  score_viability   int check (score_viability between 1 and 10),
  weighted_total    numeric(4,2),
  recommendation    text,
  overridden        boolean   not null default false,
  override_reason   text,
  visit_notes       text,
  character_notes   text,
  started_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  completed_at      timestamptz,
  -- The weighting is the study's contribution; it is checked, not assumed.
  constraint weighted_total_matches check (
    weighted_total is null or score_financial is null or
    abs(weighted_total - (score_financial*0.40 + score_character*0.35 + score_viability*0.25)) < 0.01
  ),
  -- An override without a justification is an unexplained decision.
  constraint override_justified check (not overridden or length(btrim(coalesce(override_reason,''))) > 0),
  constraint completed_has_recommendation check (completed_at is null or recommendation is not null)
);
create index ci_stage_idx  on ci_investigations (stage) where completed_at is null;
create index ci_officer_idx on ci_investigations (officer_user_id);

create table ci_history (
  id               bigserial primary key,
  investigation_id bigint      not null references ci_investigations(id) on delete cascade,
  occurred_at      timestamptz not null default now(),
  actor            text        not null,
  event            text        not null
);
create index ci_history_idx on ci_history (investigation_id, occurred_at desc);


-- ─── DOCUMENTS ───────────────────────────────────────────────────────────────
-- Metadata lives here; bytes live in Supabase Storage. Keeping files out of the
-- row is what makes retrieval, previewing and permission checks tractable.
create table documents (
  id             bigserial primary key,
  application_id bigint      references loan_applications(id) on delete cascade,
  investigation_id bigint    references ci_investigations(id) on delete cascade,
  doc_type       text        not null,
  file_name      text        not null,
  mime_type      text        not null,
  byte_size      int         not null check (byte_size > 0),
  storage_path   text        not null unique,   -- bucket key, not a public URL
  width          int,
  height         int,
  uploaded_by    text        not null,
  uploaded_at    timestamptz not null default now(),
  constraint belongs_to_something check (application_id is not null or investigation_id is not null)
);
create index docs_app_idx on documents (application_id);
create index docs_inv_idx on documents (investigation_id);


-- ─── OCR ─────────────────────────────────────────────────────────────────────
create table digitizations (
  id             bigserial primary key,
  application_id bigint      references loan_applications(id) on delete set null,
  document_id    bigint      references documents(id) on delete set null,
  doc_type       text        not null,
  engine         text        not null default 'google-cloud-vision',
  fields         jsonb       not null,          -- {field: {value, confidence}}
  corrected      text[]      not null default '{}',
  capture_width  int,
  capture_height int,
  capture_blur   int,
  officer        text        not null,
  created_at     timestamptz not null default now()
);
create index ocr_created_idx on digitizations (created_at desc);
create index ocr_fields_idx  on digitizations using gin (fields);


-- ─── NOTIFICATIONS ───────────────────────────────────────────────────────────
create table notifications (
  id           bigserial primary key,
  user_id      bigint      references users(id) on delete cascade,  -- null = broadcast
  type         text        not null,
  title        text        not null,
  message      text        not null,
  module       text,
  record_id    bigint,
  record_label text,
  priority     text        not null default 'Normal' check (priority in ('Low','Normal','High')),
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index notif_user_idx on notifications (user_id, created_at desc);
create index notif_unread_idx on notifications (user_id) where read_at is null;


-- ─── AUDIT LOG ───────────────────────────────────────────────────────────────
-- Append-only. The interface described this as immutable while it sat in
-- localStorage where anyone could clear it; here the claim is enforced.
create table audit_logs (
  id             bigserial primary key,
  occurred_at    timestamptz not null default now(),
  user_id        bigint      references users(id) on delete set null,
  full_name      text        not null,
  username       text,
  role           text,
  module         text        not null,
  action         text        not null,
  record         text,
  previous_value text,
  updated_value  text,
  device         text,
  ip_address     inet,          -- server-observed only; never supplied by the client
  outcome        text        not null default 'Success' check (outcome in ('Success','Failed','Refused'))
);
create index audit_time_idx   on audit_logs (occurred_at desc);
create index audit_user_idx   on audit_logs (user_id, occurred_at desc);
create index audit_module_idx on audit_logs (module);

create rule audit_no_update as on update to audit_logs do instead nothing;
create rule audit_no_delete as on delete to audit_logs do instead nothing;


-- ─── TRIGGERS ────────────────────────────────────────────────────────────────
create or replace function touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create trigger t_users_touch  before update on users              for each row execute function touch_updated_at();
create trigger t_apps_touch   before update on loan_applications  for each row execute function touch_updated_at();
create trigger t_repay_touch  before update on repayments         for each row execute function touch_updated_at();
create trigger t_ci_touch     before update on ci_investigations  for each row execute function touch_updated_at();

-- Status transitions. Every invalid move the client once permitted — approving a
-- rejected application, approving twice, sending a released loan back to Pending
-- — is refused here regardless of which client attempts it.
create or replace function check_app_transition() returns trigger
language plpgsql as $$
declare allowed text[];
begin
  if new.status = old.status then return new; end if;
  allowed := case old.status
    when 'Pending'            then array['Under Verification','Rejected']
    when 'Under Verification' then array['Under CI','Rejected']
    when 'Under CI'           then array['Approved','Rejected']
    when 'Approved'           then array['Released','Rejected']
    when 'Released'           then array['Active']
    when 'Active'             then array['Overdue','Closed']
    when 'Overdue'            then array['Active','Closed']
    else array[]::text[]
  end;
  if not (new.status::text = any(allowed)) then
    raise exception 'Invalid status transition: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger t_app_transition before update of status on loan_applications
  for each row execute function check_app_transition();

commit;

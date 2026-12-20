-- 016 · ISO/IEC 25010 evaluation kit (P6 light, approved 23 Nov 2026).
--
-- Why: the system is evaluated with ISO/IEC 25010. Respondents rate it inside
-- the system, one answer per item per person, so the results page can report
-- the mean, standard deviation and verbal interpretation per quality
-- characteristic and per role from real responses, not retyped paper forms.
--
-- Response times are NOT stored here: the API keeps its recent timings in
-- memory (lib/timings.js), so measuring adds no database write per request.
--
-- Additive and reversible: see rollback/016_down.sql.
begin;

create table if not exists eval_responses (
  id             bigserial primary key,
  user_id        bigint      not null references users(id) on delete cascade,
  role           user_role   not null,
  characteristic text        not null check (length(characteristic) between 3 and 60),
  item_code      text        not null check (item_code ~ '^[A-Z]{2,4}[0-9]{1,2}$'),
  score          smallint    not null check (score between 1 and 5),
  comment        text        check (comment is null or length(comment) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, item_code)
);
create index if not exists eval_char_idx on eval_responses (characteristic, role);

alter table eval_responses enable row level security;
-- A respondent reads and writes only their own answers, as their own role.
drop policy if exists eval_own_read on eval_responses;
create policy eval_own_read on eval_responses for select
  using (user_id = (current_app_user()).id or has_role('lgu_admin', 'city_councilor', 'super_admin'));
drop policy if exists eval_own_insert on eval_responses;
create policy eval_own_insert on eval_responses for insert
  with check (user_id = (current_app_user()).id and role = current_role_name());
drop policy if exists eval_own_update on eval_responses;
create policy eval_own_update on eval_responses for update
  using (user_id = (current_app_user()).id)
  with check (user_id = (current_app_user()).id and role = current_role_name());
-- No delete policy: an answer is changed, not removed, so the count stays honest.

commit;

-- 019 · Kausap ratings and unanswered questions (K9, approved 24 Nov 2026).
--
-- Why: to measure the assistant on real use (ISO/IEC 25010 functional
-- suitability, user satisfaction): which kinds of question it answered, which
-- it was not sure about, and which answers a person rated helpful or not.
--
-- What is stored: the question TYPE only ("overdue_count", "unsure"), never the
-- question's words — a question can name a borrower. Who asked, their role,
-- which engine answered, and when.
--
-- Additive and reversible: see rollback/019_down.sql.
begin;

create table if not exists kausap_events (
  id          bigserial   primary key,
  user_id     bigint      not null references users(id),
  role        text        not null,
  intent      text        not null check (intent ~ '^[a-z_]{2,30}$'),
  outcome     text        not null check (outcome in ('answered', 'unsure', 'helpful', 'not_helpful')),
  engine      text        not null default 'built-in' check (engine in ('built-in', 'local-ai')),
  created_at  timestamptz not null default now()
);
create index if not exists kausap_events_time_idx on kausap_events (created_at);

alter table kausap_events enable row level security;
-- Staff read the counts (no question text is kept, so nothing here names a borrower).
drop policy if exists kausap_events_read on kausap_events;
create policy kausap_events_read on kausap_events for select using (is_staff());
-- Staff who may use Kausap add their own events, as themselves.
drop policy if exists kausap_events_insert on kausap_events;
create policy kausap_events_insert on kausap_events for insert
  with check (has_role('lgu_admin', 'coop_officer', 'city_councilor') and user_id = (current_app_user()).id);
-- No update or delete: a rating is history.

drop trigger if exists t_audit_row_change on kausap_events;
create trigger t_audit_row_change after insert or update or delete on kausap_events
  for each row execute function audit_row_change();

commit;

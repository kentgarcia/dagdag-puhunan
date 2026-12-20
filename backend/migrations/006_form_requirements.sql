-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 006 The program forms are requirements
--
-- An application moves forward only when the forms its next stage needs are
-- complete (REQ_STAGES in the frontend is the same rule):
--   → Under Verification  application form certified by the applicant
--   → Under CI            + poverty scorecard (10 answers, client certified),
--                           the four new-client documents, "Verified by"
--   → Approved            + BI/CI checklist recommending approval, the
--                           Monitoring Officer's "Kuwalipikado", the Prepared by,
--                           Conforme and BI/CI sign-offs, and a recommended amount
-- The database checks these checkpoints; field-by-field completeness is the
-- application's job (the screen lists every missing field). Rejection and the
-- later lifecycle steps are never gated here.
-- ─────────────────────────────────────────────────────────────────────────────
begin;

create or replace function application_requirements_unmet(p_ref text, p_to text) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  a jsonb; p jsonb; c jsonb; r jsonb; rv jsonb;
  unmet text[] := '{}';
begin
  select data into a  from application_forms where application_ref = p_ref and form_code = 'assessment';
  select data into p  from application_forms where application_ref = p_ref and form_code = 'poverty';
  select data into c  from application_forms where application_ref = p_ref and form_code = 'ci';
  select data into r  from application_forms where application_ref = p_ref and form_code = 'routing';
  select data into rv from application_forms where application_ref = p_ref and form_code = 'review';

  if p_to in ('Under Verification', 'Under CI', 'Approved') then
    if coalesce(a->>'applicantSigned', 'false') <> 'true' then
      unmet := unmet || 'application form (applicant certification)'::text; end if;
  end if;

  if p_to in ('Under CI', 'Approved') then
    if coalesce(p->>'clientSigned', 'false') <> 'true'
       or (select count(*) from jsonb_each_text(coalesce(p->'answers', '{}'::jsonb)) where value <> '') < 10 then
      unmet := unmet || 'poverty scorecard'::text; end if;
    if (select count(*) from jsonb_each(coalesce(r->'requirements', '{}'::jsonb)) where value = 'true'::jsonb) < 4 then
      unmet := unmet || 'new-client documents'::text; end if;
    if not coalesce(r->'signoffs' ? 'verified', false) then
      unmet := unmet || 'routing slip: verified by'::text; end if;
  end if;

  if p_to = 'Approved' then
    if coalesce(c->>'recommendation', '') <> 'approve' then
      unmet := unmet || 'BI/CI checklist recommending approval'::text; end if;
    -- The officer's result is its own row when saved through the API (005),
    -- inside the application form when saved from the browser.
    if coalesce(rv->'officer'->>'qualified', a->'officer'->>'qualified', '') <> 'yes' then
      unmet := unmet || 'Monitoring Officer result: Kuwalipikado'::text; end if;
    if not (coalesce(r->'signoffs' ? 'prepared', false) and coalesce(r->'signoffs' ? 'conforme', false)
            and coalesce(r->'signoffs' ? 'bici', false)) then
      unmet := unmet || 'routing slip sign-offs (prepared, conforme, BI/CI)'::text; end if;
    if coalesce(r->>'recommendedAmount', '') !~ '^[0-9]+(\.[0-9]+)?$'
       or (r->>'recommendedAmount')::numeric <= 0 then
      unmet := unmet || 'recommended loan amount'::text; end if;
  end if;

  return unmet;
end $$;

create or replace function application_requirements_gate() returns trigger
language plpgsql security definer set search_path = public as $$
declare missing text[];
begin
  if new.status is distinct from old.status
     and new.status::text in ('Under Verification', 'Under CI', 'Approved') then
    missing := application_requirements_unmet(new.ref, new.status::text);
    if coalesce(array_length(missing, 1), 0) > 0 then
      raise exception 'Requirements incomplete for %: %', new.status, array_to_string(missing, '; ')
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists application_requirements_gate on loan_applications;
create trigger application_requirements_gate before update of status on loan_applications
  for each row execute function application_requirements_gate();

commit;

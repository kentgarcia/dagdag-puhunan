-- ─────────────────────────────────────────────────────────────────────────────
-- DAGDAG PUHUNAN — 007 Privacy consent and loan terms before review (REV-P03)
--
-- Extends the 006 rule: an application form must also carry the applicant's
-- consent to the data privacy notice and acknowledgement of the loan terms
-- before the application can move to verification. The trigger from 006 is
-- unchanged; only the function it calls is replaced. Safe to re-run.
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
    -- 007 (REV-P03): consent to the privacy notice and the loan terms come
    -- before the application can be reviewed.
    if coalesce(a->>'privacyConsent', 'false') <> 'true' then
      unmet := unmet || 'data privacy consent'::text; end if;
    if coalesce(a->>'termsAcknowledged', 'false') <> 'true' then
      unmet := unmet || 'loan terms acknowledged'::text; end if;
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

commit;

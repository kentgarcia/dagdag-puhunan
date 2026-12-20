-- Rolls back 013. Run by hand, before 012_down.
-- Removes the data-change triggers, the chain trigger and the check function.
-- KEPT on purpose: every log row already written, with its source, table_name
-- and chain columns. The log is append-only and stays so (001's rules).
-- To drop the columns too, export the log first, then run the commented line.
begin;
do $$
declare t text;
begin
  foreach t in array array['loan_applications', 'repayments', 'payments', 'users', 'documents',
                           'application_forms', 'system_settings', 'edit_requests', 'ci_investigations'] loop
    execute format('drop trigger if exists t_audit_row_change on %I', t);
  end loop;
  -- 014 adds the same trigger to penalties; it goes too, so the function can be dropped.
  if to_regclass('public.penalties') is not null then
    drop trigger if exists t_audit_row_change on penalties;
  end if;
  -- 015 adds it to the sales and plan tables too.
  if to_regclass('public.sales_logs') is not null then
    drop trigger if exists t_audit_row_change on sales_logs;
  end if;
  if to_regclass('public.repayment_plans') is not null then
    drop trigger if exists t_audit_row_change on repayment_plans;
  end if;
  -- 018 adds it to the case-finding notes.
  if to_regclass('public.case_findings') is not null then
    drop trigger if exists t_audit_row_change on case_findings;
  end if;
end $$;
drop trigger if exists t_audit_chain on audit_logs;
drop function if exists audit_row_change();
drop function if exists audit_value(text, jsonb);
drop function if exists verify_audit_chain();
drop function if exists audit_chain();
drop function if exists audit_row_hash(audit_logs);
drop function if exists audit_actor();
commit;
-- alter table audit_logs drop column source, drop column table_name, drop column chain_seq, drop column prev_hash, drop column row_hash;

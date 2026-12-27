-- ===========================================================================
-- Test for report_convert.sql with made-up data. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "report_convert_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  tok text := 'rc-test-token-admin-0001';
  tok_hr text := 'rc-test-token-hr-0001';
  d date := private.today() - 2;
  pj uuid; rep uuid; rep2 uuid; v uuid; r jsonb;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST971', 'Test Admin Rc', 'x', 'Admin', 'Active', 'x'), ('TST972', 'Test HR Rc', 'x', 'HR', 'Active', 'x'),
    ('TST973', 'Test Sales Rc', 'x', 'Employee', 'Active', 'x');
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(tok, 'sha256'), 'hex'), 'TST971', now() + interval '1 hour'),
    (encode(extensions.digest(tok_hr, 'sha256'), 'hex'), 'TST972', now() + interval '1 hour');
  insert into projects (name) values ('Zz Rc Project') returning id into pj;
  insert into sales_reports (employee_id, report_date, report_type, leads, calls, submitted_by)
    values ('TST973', d, 'Normal', 7, 20, 'TST973') returning id into rep;
  insert into site_visits (employee_id, report_type, client_name, booked_on, booked_report_id, visit_date)
    values ('TST973', 'Normal', 'Fake Client', d, rep, d + 5) returning id into v;

  -- Only Admin.
  begin perform public.convert_sales_report(tok_hr, rep, pj, false); fails := fails || ' hr-allowed'; exception when insufficient_privilege then null; end;

  r := public.convert_sales_report(tok, rep, pj, true);
  if r ->> 'type' <> 'Sole Selling' or (r ->> 'projectId')::uuid <> pj or (r ->> 'leads')::int <> 7 then fails := fails || ' converted'; end if;
  if (select report_type from site_visits where id = v) <> 'Sole Selling' or (select project_id from site_visits where id = v) <> pj then fails := fails || ' visit-moved'; end if;
  if not exists (select 1 from employee_projects where employee_id = 'TST973' and project_id = pj)
     or not (select enabled from employee_permissions where employee_id = 'TST973' and module = 'soleSelling') then fails := fails || ' access'; end if;
  if not exists (select 1 from report_changes where report_id = rep and old_value = 'Normal') then fails := fails || ' history'; end if;

  -- Already Sole Selling; and a second Normal report clashing with the same day's Sole report.
  begin perform public.convert_sales_report(tok, rep, pj, false); fails := fails || ' twice'; exception when others then null; end;
  insert into sales_reports (employee_id, report_date, report_type, submitted_by) values ('TST973', d, 'Normal', 'TST973') returning id into rep2;
  begin perform public.convert_sales_report(tok, rep2, pj, false); fails := fails || ' clash'; exception when unique_violation then null; end;
  if (select report_type from sales_reports where id = rep2) <> 'Normal' then fails := fails || ' clash-changed'; end if;

  if fails <> '' then raise exception 'report_convert_test: FAILED:%', fails; end if;
  raise notice 'report_convert_test: PASSED';
end $$;

rollback;

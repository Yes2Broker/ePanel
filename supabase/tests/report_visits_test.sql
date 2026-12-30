-- ===========================================================================
-- Test for report_visits.sql with made-up people. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "report_visits_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  t_a text := 'rv-test-token-a-0001';
  t_b text := 'rv-test-token-b-0001';
  t_hr text := 'rv-test-token-hr-0001';
  t_x text := 'rv-test-token-x-0001';
  d date := private.today();
  pj uuid; ra uuid; rb uuid; rdel uuid;
  r jsonb;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST971', 'Test A Rv', 'x', 'Employee', 'Active', 'x'), ('TST972', 'Test B Rv', 'x', 'Employee', 'Active', 'x'),
    ('TST973', 'Test HR Rv', 'x', 'HR', 'Active', 'x'), ('TST974', 'Test X Rv', 'x', 'Employee', 'Active', 'x');
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(t_a, 'sha256'), 'hex'), 'TST971', now() + interval '1 hour'),
    (encode(extensions.digest(t_b, 'sha256'), 'hex'), 'TST972', now() + interval '1 hour'),
    (encode(extensions.digest(t_hr, 'sha256'), 'hex'), 'TST973', now() + interval '1 hour'),
    (encode(extensions.digest(t_x, 'sha256'), 'hex'), 'TST974', now() + interval '1 hour');
  insert into employee_permissions values ('TST971', 'normalReport', true), ('TST972', 'soleSelling', true);
  insert into projects (name) values ('Zz Rv Project') returning id into pj;

  insert into sales_reports (employee_id, report_date, report_type) values ('TST971', d - 1, 'Normal') returning id into ra;
  insert into sales_reports (employee_id, report_date, report_type, project_id) values ('TST972', d - 1, 'Sole Selling', pj) returning id into rb;
  insert into sales_reports (employee_id, report_date, report_type, deleted_at) values ('TST971', d - 2, 'Normal', now()) returning id into rdel;
  insert into visit_actions (report_id, employee_id, report_type, action_date, action, client_name, done_time) values
    (ra, 'TST971', 'Normal', d - 1, 'done', 'Zz Client One', '11:30'),
    (rdel, 'TST971', 'Normal', d - 2, 'done', 'Zz Deleted', '10:00'),
    (ra, 'TST971', 'Normal', d - 1, 'cancel', 'Zz Cancelled', null);
  insert into visit_actions (report_id, employee_id, report_type, project_id, action_date, action, client_name, done_time) values
    (rb, 'TST972', 'Sole Selling', pj, d - 1, 'done', 'Zz Client Two', '16:00');
  insert into walk_ins (report_id, client_name) values (rb, 'Zz Walker');

  -- Own only.
  r := public.report_visits_list(t_a, d - 7, d, null);
  if jsonb_array_length(r) <> 1 or r -> 0 ->> 'client' <> 'Zz Client One' or r -> 0 ->> 'type' <> 'Visit' or r -> 0 ->> 'time' <> '11:30'
     or (r -> 0 ->> 'reportId')::uuid <> ra then fails := fails || ' own-a'; end if;
  -- p_employee is ignored for non-managers.
  if jsonb_array_length(public.report_visits_list(t_a, d - 7, d, 'TST972')) <> 1 then fails := fails || ' a-cannot-see-b'; end if;
  r := public.report_visits_list(t_b, d - 7, d, null);
  if jsonb_array_length(r) <> 2 or not exists (select 1 from jsonb_array_elements(r) v where v ->> 'type' = 'Walk-in' and v ->> 'client' = 'Zz Walker' and v ->> 'report' = 'Sole Selling – Zz Rv Project')
    then fails := fails || ' own-b-walkin'; end if;
  -- HR: everyone, filter by person.
  r := public.report_visits_list(t_hr, d - 7, d, null);
  if (select count(*) from jsonb_array_elements(r) v where v ->> 'employeeId' in ('TST971','TST972')) <> 3 then fails := fails || ' hr-all'; end if;
  if jsonb_array_length(public.report_visits_list(t_hr, d - 7, d, 'TST972')) <> 2 then fails := fails || ' hr-filter'; end if;
  -- Date range.
  if jsonb_array_length(public.report_visits_list(t_a, d, d, null)) <> 0 then fails := fails || ' range'; end if;
  begin perform public.report_visits_list(t_a, d, d - 1, null); fails := fails || ' bad-range'; exception when invalid_parameter_value then null; end;
  -- No daily report permission.
  begin perform public.report_visits_list(t_x, d - 7, d, null); fails := fails || ' no-permission'; exception when insufficient_privilege then null; end;

  if fails <> '' then raise exception 'report_visits_test: FAILED:%', fails; end if;
  raise notice 'report_visits_test: PASSED';
end $$;

rollback;

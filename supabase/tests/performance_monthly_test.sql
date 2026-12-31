-- ===========================================================================
-- Test for performance_monthly.sql with made-up people. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "performance_monthly_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  t_adm text := 'pm-test-token-adm-0001';
  t_a text := 'pm-test-token-a-0001';
  m date := '2026-11-01';
  r jsonb; x jsonb;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST971', 'Test Adm Pm', 'x', 'Admin', 'Active', 'x');
  insert into employees (id, name, department, role, status, password_hash)
    select 'TST972', 'Zz Test Sales Pm', d.name, 'Employee', 'Active', 'x' from list_items d where d.kind = 'department' and d.role = 'sales' limit 1;
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(t_adm, 'sha256'), 'hex'), 'TST971', now() + interval '1 hour'),
    (encode(extensions.digest(t_a, 'sha256'), 'hex'), 'TST972', now() + interval '1 hour');
  -- Reports in both fortnights of November and one in October.
  insert into sales_reports (employee_id, report_date, report_type, leads, calls, done) values
    ('TST972', '2026-11-05', 'Normal', 4, 10, 2), ('TST972', '2026-11-20', 'Normal', 6, 20, 3), ('TST972', '2026-10-10', 'Normal', 1, 1, 1);

  begin perform public.performance_month_report(t_a, m); fails := fails || ' employee'; exception when insufficient_privilege then null; end;

  r := public.performance_month_report(t_adm, m);
  x := (select v from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = 'TST972');
  if x is null then fails := fails || ' no-row'; elsif (x ->> 'newLeads')::int <> 10 or (x ->> 'calls')::int <> 30 or (x ->> 'siteVisits')::int <> 5 then fails := fails || ' whole-month'; end if;
  if r -> 'period' ->> 'label' <> 'November 2026' or r -> 'previous' ->> 'start' <> '2026-10-01' or r ->> 'kind' <> 'month' then fails := fails || ' period'; end if;
  -- The fortnight report still counts only 1-15.
  x := (select v from jsonb_array_elements(private.perf_report('2026-11-01') -> 'rows') v where v ->> 'id' = 'TST972');
  if (x ->> 'newLeads')::int <> 4 then fails := fails || ' fortnight'; end if;
  -- Notes: the month's own, separate from the 1-15 fortnight note.
  perform public.performance_month_note_save(t_adm, '2026-11-17', 'Great month');
  perform public.performance_note_save(t_adm, '2026-11-01', 'Great fortnight');
  if public.performance_month_report(t_adm, m) ->> 'note' <> 'Great month' or private.perf_report('2026-11-01') ->> 'note' <> 'Great fortnight' then fails := fails || ' notes'; end if;

  if fails <> '' then raise exception 'performance_monthly_test: FAILED:%', fails; end if;
  raise notice 'performance_monthly_test: PASSED';
end $$;

rollback;

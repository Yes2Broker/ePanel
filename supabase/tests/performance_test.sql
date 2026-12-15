-- ===========================================================================
-- Test for performance.sql with made-up sample data (fake people, year 2001).
-- Runs in a transaction and ROLLS BACK: nothing is kept, safe on the live database.
-- Run:  psql ... -f supabase/tests/performance_test.sql   (prints "performance_test: PASSED")
-- ===========================================================================
begin;

do $$
declare
  g uuid; t_first uuid; t_rev uuid; r jsonb; rows jsonb; x jsonb;
  tok text := 'performance-test-token-0001';
begin
  -- Fake people (Active, not Admin) and a fake Admin with a session.
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST901', 'Test Alpha', 'Sales', 'Employee', 'Active', 'x'), ('TST902', 'Test Beta', 'Sales', 'Employee', 'Active', 'x'),
    ('TST903', 'Test Gamma', 'Sales', 'Employee', 'Active', 'x'), ('TST904', 'Test Inactive', 'Sales', 'Employee', 'Inactive', 'x'),
    ('TST999', 'Test Admin', 'Admin', 'Admin', 'Active', 'x');
  insert into sessions (token_hash, employee_id, expires_at) values (encode(extensions.digest(tok, 'sha256'), 'hex'), 'TST999', now() + interval '1 hour');
  insert into sv_groups (name, leader_id) values ('Test Group 2001', 'TST901') returning id into g;
  select id into t_first from list_items where kind = 'visit_type' and role = 'first';
  select id into t_rev from list_items where kind = 'visit_type' and role = 'revisit';

  -- Period under test: 16-31 Jan 2001 (previous: 1-15 Jan 2001).
  insert into sales_reports (employee_id, report_date, report_type, leads, calls) values
    ('TST901', '2001-01-20', 'Normal', 10, 80), ('TST902', '2001-01-20', 'Normal', 20, 50), ('TST902', '2001-01-21', 'Normal', 0, 0);
  insert into sales_reports (employee_id, report_date, report_type, leads, calls, deleted_at) values ('TST902', '2001-01-22', 'Normal', 900, 900, now());
  insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, type_id, imported)
  select g, 'Test Group 2001', '2001-01-17', e, 'x', 'C', '9000000000', t, true
  from (values ('TST901', t_first), ('TST901', t_first), ('TST901', t_first), ('TST901', t_first), ('TST901', t_first), ('TST901', t_rev),
               ('TST902', t_first), ('TST902', t_first), ('TST902', t_first), ('TST902', t_first), ('TST902', t_rev), ('TST902', t_rev), ('TST902', t_rev),
               ('TST903', t_first)) v(e, t);
  insert into closures (full_name, mobile, closure_date, owner_id) values
    ('A', '9000000001', '2001-01-20', 'TST901'), ('B', '9000000002', '2001-01-29', 'TST901'),
    ('C', '9000000003', '2001-01-16', 'TST902'), ('D', '9000000004', '2001-01-31', 'TST902'),
    ('E', '9000000005', '2001-01-05', 'TST903'),                                     -- previous period
    ('F', '9000000006', '2001-01-20', 'TST904');                                     -- inactive: not shown

  r := public.performance_report(tok, '2001-01-20');
  if r -> 'period' ->> 'label' <> '16–31 Jan 2001' then raise exception 'period %', r -> 'period'; end if;
  select jsonb_agg(e order by (e ->> 'rank')::int) into rows from jsonb_array_elements(r -> 'rows') e where e ->> 'id' like 'TST%';
  if jsonb_array_length(rows) <> 3 then raise exception 'rows % (inactive / Admin must not appear)', rows; end if;
  x := rows -> 0;
  if x ->> 'id' <> 'TST901' or (x ->> 'leads')::int <> 10 or (x ->> 'calls')::int <> 80 or (x ->> 'visits')::int <> 5 or (x ->> 'revisits')::int <> 1
     or (x ->> 'converted')::int <> 2 or x ->> 'visitRate' <> '50.0%' or x ->> 'revisitRate' <> '20.0%' or x ->> 'closureRate' <> '33.3%' then
    raise exception 'alpha %', x; end if;
  x := rows -> 1;
  if x ->> 'id' <> 'TST902' or (x ->> 'leads')::int <> 20 or (x ->> 'calls')::int <> 50 or x ->> 'visitRate' <> '20.0%'
     or x ->> 'revisitRate' <> '75.0%' or x ->> 'closureRate' <> '28.6%' or (x ->> 'rank')::int <> 2 then raise exception 'beta %', x; end if;
  x := rows -> 2;
  if x ->> 'id' <> 'TST903' or x ->> 'visitRate' <> '0.0%' or x ->> 'closureRate' <> '0.0%' or (x ->> 'rank')::int <> 3
     or (x ->> 'prevRank')::int <> 1 or (x ->> 'move')::int <> -2 then raise exception 'gamma %', x; end if;
  if (rows -> 0 ->> 'move')::int <= 0 then raise exception 'alpha should move up %', rows -> 0; end if;

  if (select string_agg(a ->> 'title' || '=' || (a ->> 'name') || ':' || (a ->> 'value'), ',' order by o)
      from jsonb_array_elements(r -> 'awards') with ordinality q(a, o))
     <> 'Top Closer=Test Alpha:2,Visit Champion=Test Alpha:5,Follow-up Star=Test Beta:3,Best Closure Rate=Test Alpha:33.3%,Most Calls=Test Alpha:80,Most Improved=Test Alpha:+' || (rows -> 0 ->> 'move') then
    raise exception 'awards %', r -> 'awards'; end if;

  -- An empty period: every award skipped.
  r := public.performance_report(tok, '2001-03-20');
  if jsonb_array_length(r -> 'awards') <> 0 then raise exception 'empty period awards %', r -> 'awards'; end if;

  -- Note per period.
  perform public.performance_note_save(tok, '2001-01-25', 'Well done');
  if (public.performance_report(tok, '2001-01-16')) ->> 'note' <> 'Well done' then raise exception 'note'; end if;
  raise notice 'performance_test: PASSED';
end $$;

rollback;

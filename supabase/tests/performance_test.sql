-- ===========================================================================
-- Test for performance.sql with made-up sample data (fake people, year 2001).
-- Runs in a transaction and ROLLS BACK: nothing is kept, safe on the live database.
-- Run:  psql ... -f supabase/tests/performance_test.sql   (prints "performance_test: PASSED")
-- ===========================================================================
begin;

do $$
declare
  g uuid; t_first uuid; t_rev uuid; r jsonb; rows jsonb; x jsonb;
  sales uuid := (select id from list_items where kind = 'department' and role = 'sales');
  hr uuid := (select id from list_items where kind = 'department' and role = 'hr');
  tok text := 'performance-test-token-0001';
begin
  -- Fake people: three in Sales, one inactive Sales, one active in HR (left out), and an Admin filed under Sales
  -- (left out too) with a session.
  insert into employees (id, name, department, department_id, role, status, password_hash) values
    ('TST901', 'Zalpha Testone', 'x', sales, 'Employee', 'Active', 'x'), ('TST902', 'Zbeta Testtwo', 'x', sales, 'Employee', 'Active', 'x'),
    ('TST903', 'Zgamma Testthree', 'x', sales, 'Employee', 'Active', 'x'), ('TST904', 'Test Inactive', 'x', sales, 'Employee', 'Inactive', 'x'),
    ('TST905', 'Test HR', 'x', hr, 'HR', 'Active', 'x'), ('TST999', 'Test Admin', 'x', sales, 'Admin', 'Active', 'x'),
    -- Tie-breakers (all 0 converted / site visits / revisits): hot clients, then calls, then active leads, then name.
    ('TST906', 'Zcalls One', 'x', sales, 'Employee', 'Active', 'x'), ('TST907', 'Zcalls Two', 'x', sales, 'Employee', 'Active', 'x'),
    ('TST908', 'Zact One', 'x', sales, 'Employee', 'Active', 'x'), ('TST909', 'Zact Two', 'x', sales, 'Employee', 'Active', 'x'),
    ('TST910', 'Zname Bee', 'x', sales, 'Employee', 'Active', 'x'), ('TST911', 'Zname Ant', 'x', sales, 'Employee', 'Active', 'x'),
    ('TST912', 'Zhot One', 'x', sales, 'Employee', 'Active', 'x');
  insert into sessions (token_hash, employee_id, expires_at) values (encode(extensions.digest(tok, 'sha256'), 'hex'), 'TST999', now() + interval '1 hour');
  insert into sv_groups (name, leader_id) values ('Test Group 2001', 'TST901') returning id into g;
  select id into t_first from list_items where kind = 'visit_type' and role = 'first';
  select id into t_rev from list_items where kind = 'visit_type' and role = 'revisit';

  -- Period under test: 16-31 Jan 2001 (previous: 1-15 Jan 2001).
  insert into sales_reports (employee_id, report_date, report_type, leads, calls, done, walk_in) values
    ('TST901', '2001-01-20', 'Normal', 10, 80, 4, 5), ('TST902', '2001-01-20', 'Normal', 20, 50, 6, 1), ('TST905', '2001-01-20', 'Normal', 99, 99, 99, 9),
    ('TST906', '2001-01-20', 'Normal', 0, 30, 0, 0), ('TST907', '2001-01-20', 'Normal', 0, 20, 0, 0), ('TST908', '2001-01-20', 'Normal', 0, 10, 0, 0),
    ('TST909', '2001-01-20', 'Normal', 0, 10, 0, 0), ('TST910', '2001-01-20', 'Normal', 0, 5, 0, 0), ('TST911', '2001-01-20', 'Normal', 0, 5, 0, 0);
  insert into sales_reports (employee_id, report_date, report_type, leads, calls, done, deleted_at) values ('TST902', '2001-01-22', 'Normal', 900, 900, 900, now());
  insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, type_id, imported)
  select g, 'Test Group 2001', '2001-01-17', e, 'x', 'C', '9000000000', t, true
  from (values ('TST901', t_rev), ('TST902', t_rev), ('TST902', t_rev), ('TST902', t_rev),
               ('TST901', t_first), ('TST903', t_first), ('TST905', t_rev)) v(e, t);     -- first visits don't count any more
  insert into closures (full_name, mobile, closure_date, owner_id) values
    ('A', '9000000001', '2001-01-20', 'TST901'), ('B', '9000000002', '2001-01-29', 'TST901'),
    ('C', '9000000003', '2001-01-16', 'TST902'), ('D', '9000000004', '2001-01-31', 'TST902'),
    ('E', '9000000005', '2001-01-05', 'TST903'),                                     -- previous period
    ('F', '9000000006', '2001-01-20', 'TST904'), ('G', '9000000007', '2001-01-20', 'TST905');

  -- Hot clients now: Alpha has one Active + Hot (a Warm one and a Lost one don't count).
  insert into hot_clients (employee_id, customer_name, customer_phone, expected_closure_date, status, temperature) values
    ('TST901', 'H1', '9000000011', '2001-02-01', 'Active', 'Hot'), ('TST901', 'H2', '9000000012', '2001-02-01', 'Active', 'Warm'),
    ('TST901', 'H3', '9000000013', '2001-02-01', 'Lost', 'Hot'), ('TST912', 'H4', '9000000014', '2001-02-01', 'Active', 'Hot');

  -- No CRM upload yet: Total / Active Leads are null ("-" on the page).
  delete from crm_snapshot where true;
  r := public.performance_report(tok, '2001-01-20');
  if r -> 'crm' <> 'null'::jsonb or (select e -> 'totalLeads' from jsonb_array_elements(r -> 'rows') e where e ->> 'id' = 'TST901') <> 'null'::jsonb then
    raise exception 'no crm %', r -> 'crm'; end if;

  -- CRM upload (counts only): full name, spaces/case ignored, first name, alias; Temp and unknown owners ignored.
  perform public.crm_settings_save(tok, array['Inactive', 'converted', 'BOOKED'], '[{"alias": " ZG ", "employeeId": "TST903"}]'::jsonb);
  x := public.crm_upload(tok, '[{"owner": "Zalpha Testone", "status": "Hot", "count": 5}, {"owner": "zalpha  testone", "status": "Inactive", "count": 3},
     {"owner": "ZBETA", "status": "Site Visit Done", "count": 4}, {"owner": "Zbeta", "status": "Booked", "count": 2},
     {"owner": "zg", "status": "Converted", "count": 1},
     {"owner": "Zact One", "status": "Cold", "count": 1}, {"owner": "zact two", "status": "New", "count": 3}, {"owner": "Temp", "status": "New", "count": 50}, {"owner": "Nobody Zz", "status": "New", "count": 7}]'::jsonb, 72);
  if (x ->> 'total')::int <> 72 or (select string_agg((m ->> 'employeeId') || ':' || (m ->> 'leads'), ',' order by m ->> 'employeeId')
       from jsonb_array_elements(x -> 'matched') m where m ->> 'employeeId' like 'TST%') <> 'TST901:8,TST902:6,TST903:1,TST908:1,TST909:3'
     or not (x -> 'unmatched') @> '[{"owner": "temp", "leads": 50}, {"owner": "nobody zz", "leads": 7}]'::jsonb then
    raise exception 'crm upload %', x; end if;

  r := public.performance_report(tok, '2001-01-20');
  if (r -> 'crm' ->> 'total')::int <> 72 then raise exception 'crm %', r -> 'crm'; end if;
  select jsonb_agg(e order by (e ->> 'rank')::int) into rows from jsonb_array_elements(r -> 'rows') e where e ->> 'id' like 'TST%';
  if jsonb_array_length(rows) <> 10 then raise exception 'rows % (only active Sales employees, no Admin / HR)', rows; end if;
  -- Unique ranks 1..n for everyone, and the full order: Converted, Site Visits, Revisits, Hot Clients, Calls, Active Leads, Name.
  if (select string_agg((e ->> 'rank'), ',' order by (e ->> 'rank')::int) from jsonb_array_elements(r -> 'rows') e)
     <> (select string_agg(n::text, ',' order by n) from generate_series(1, jsonb_array_length(r -> 'rows')) n) then
    raise exception 'ranks not unique: %', r -> 'rows'; end if;
  if (select string_agg(e ->> 'id', ',' order by (e ->> 'rank')::int) from jsonb_array_elements(rows) e)
     <> 'TST902,TST901,TST912,TST906,TST907,TST909,TST908,TST911,TST910,TST903' then
    raise exception 'order %', (select string_agg(e ->> 'name', ', ' order by (e ->> 'rank')::int) from jsonb_array_elements(rows) e); end if;
  -- Beta: 2 converted, Site Visits 6 beats Alpha's 4 (Alpha's walk-ins make Total Visits 9, which doesn't count) -> rank 1.
  x := rows -> 0;
  if x ->> 'id' <> 'TST902' or (x ->> 'newLeads')::int <> 20 or (x ->> 'totalLeads')::int <> 6 or (x ->> 'activeLeads')::int <> 4
     or (x ->> 'hotClients')::int <> 0 or (x ->> 'calls')::int <> 50 or (x ->> 'siteVisits')::int <> 6 or (x ->> 'walkIn')::int <> 1
     or (x ->> 'totalVisits')::int <> 7 or (x ->> 'revisits')::int <> 3 or (x ->> 'converted')::int <> 2
     or x ->> 'visitRate' <> '30.0%' or x ->> 'revisitRate' <> '33.3%' or x ->> 'closureRate' <> '28.6%' or (x ->> 'rank')::int <> 1 then
    raise exception 'beta %', x; end if;
  x := rows -> 1;
  if x ->> 'id' <> 'TST901' or (x ->> 'totalLeads')::int <> 8 or (x ->> 'activeLeads')::int <> 5 or (x ->> 'hotClients')::int <> 1
     or (x ->> 'totalVisits')::int <> 9 or x ->> 'visitRate' <> '40.0%' or x ->> 'revisitRate' <> '20.0%'
     or x ->> 'closureRate' <> '22.2%' or (x ->> 'rank')::int <> 2 then raise exception 'alpha %', x; end if;
  x := rows -> 9;
  if x ->> 'id' <> 'TST903' or (x ->> 'totalLeads')::int <> 1 or (x ->> 'activeLeads')::int <> 0 or (x ->> 'totalVisits')::int <> 0
     or x ->> 'visitRate' <> '0.0%' or x ->> 'revisitRate' <> '0.0%'
     or x ->> 'closureRate' <> '0.0%' or (x ->> 'prevRank')::int <> 1 or (x ->> 'move')::int <> 1 - (x ->> 'rank')::int then
    raise exception 'gamma %', x; end if;

  if (select string_agg(a ->> 'title' || '=' || (a ->> 'name') || ':' || (a ->> 'value'), ',' order by o)
      from jsonb_array_elements(r -> 'awards') with ordinality q(a, o))
     <> 'Top Closer=Zbeta Testtwo:2,Visit Champion=Zbeta Testtwo:6,Follow-up Star=Zbeta Testtwo:3' then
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

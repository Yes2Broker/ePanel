-- ===========================================================================
-- Test for ta_extra_km.sql with made-up people. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "ta_extra_km_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  t_adm text := 'tx-test-token-adm-0001';
  t_hr text := 'tx-test-token-hr-0001';
  t_a text := 'tx-test-token-a-0001';
  d date := private.today();
  pj uuid; v_id uuid; r jsonb; x jsonb;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash, km_rate) values
    ('TST981', 'Test Adm Tx', 'x', 'Admin', 'Active', 'x', 5), ('TST982', 'Test HR Tx', 'x', 'HR', 'Active', 'x', 4),
    ('TST983', 'Test A Tx', 'x', 'Employee', 'Active', 'x', 6), ('TST984', 'Test B Tx', 'x', 'Employee', 'Active', 'x', 8);
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(t_adm, 'sha256'), 'hex'), 'TST981', now() + interval '1 hour'),
    (encode(extensions.digest(t_hr, 'sha256'), 'hex'), 'TST982', now() + interval '1 hour'),
    (encode(extensions.digest(t_a, 'sha256'), 'hex'), 'TST983', now() + interval '1 hour');
  insert into lists_projects (name) values ('Zz Tx Project') returning id into pj;

  -- Employees can't add.
  begin perform public.ta_extra_save(t_a, jsonb_build_object('date', d, 'employeeId', 'TST983', 'projectId', pj, 'km', 10, 'reason', 'x'));
    fails := fails || ' employee-add'; exception when insufficient_privilege then null; end;
  -- Checks.
  begin perform public.ta_extra_save(t_hr, jsonb_build_object('date', d, 'employeeId', 'TST983', 'km', 10, 'reason', 'Builder meeting'));
    fails := fails || ' no-project'; exception when invalid_parameter_value then null; end;
  begin perform public.ta_extra_save(t_hr, jsonb_build_object('date', d, 'employeeId', 'TST983', 'projectId', pj, 'km', 10, 'reason', ' '));
    fails := fails || ' no-reason'; exception when invalid_parameter_value then null; end;
  begin perform public.ta_extra_save(t_hr, jsonb_build_object('date', d, 'employeeId', 'TST983', 'projectId', pj, 'km', 0, 'reason', 'x'));
    fails := fails || ' zero-km'; exception when invalid_parameter_value then null; end;
  begin perform public.ta_extra_save(t_hr, jsonb_build_object('date', d + 1, 'employeeId', 'TST983', 'projectId', pj, 'km', 5, 'reason', 'x'));
    fails := fails || ' future'; exception when invalid_parameter_value then null; end;

  -- HR adds for A: 12.5 km x 6 = 75.
  v_id := public.ta_extra_save(t_hr, jsonb_build_object('date', d, 'employeeId', 'TST983', 'projectId', pj, 'km', 12.5, 'reason', 'Builder meeting'));
  if (select amount from ta_extra_km where id = v_id) <> 75 then fails := fails || ' amount'; end if;

  -- A sees it in their own travel allowance, with the amount, in the total.
  r := public.travel_allowance(t_a, d, null);
  x := (select v from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = v_id::text);
  if x is null or x ->> 'kind' <> 'Extra' or x ->> 'reason' <> 'Builder meeting' or (x ->> 'amount')::numeric <> 75 or x -> 'projects' ->> 0 <> 'Zz Tx Project'
    then fails := fails || ' own-row'; end if;
  if (r ->> 'total')::numeric < 75 or (r ->> 'canAddKm')::boolean or jsonb_array_length(r -> 'extras') <> 0 then fails := fails || ' own-total'; end if;

  -- HR: sees everyone's, with rate and amount, and can filter by person.
  r := public.travel_allowance(t_hr, d, null);
  x := (select v from jsonb_array_elements(r -> 'extras') v where v ->> 'id' = v_id::text);
  if x is null or (x ->> 'amount')::numeric <> 75 or (x ->> 'rate')::numeric <> 6 or not (r ->> 'canAddKm')::boolean or not (r ->> 'admin')::boolean then fails := fails || ' hr-list'; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = v_id::text) then fails := fails || ' hr-rows'; end if;
  r := public.travel_allowance(t_hr, d, 'TST984');
  if exists (select 1 from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = v_id::text) then fails := fails || ' hr-filter'; end if;
  -- An employee asking for someone else still gets only their own.
  r := public.travel_allowance(t_a, d, 'TST984');
  if not exists (select 1 from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = v_id::text) then fails := fails || ' emp-own'; end if;
  r := public.travel_allowance(t_hr, d, null);
  if jsonb_array_length(r -> 'projects') < 1 or jsonb_array_length(r -> 'employees') < 1 then fails := fails || ' hr-pickers'; end if;

  -- Admin sees amount; filter by person.
  r := public.travel_allowance(t_adm, d, 'TST983');
  if (select (v ->> 'amount')::numeric from jsonb_array_elements(r -> 'extras') v where v ->> 'id' = v_id::text) <> 75 then fails := fails || ' admin-amount'; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'rows') v where v ->> 'id' = v_id::text) then fails := fails || ' admin-rows'; end if;

  -- Edit: km keeps the rate; another employee takes their rate.
  perform public.ta_extra_save(t_adm, jsonb_build_object('id', v_id, 'date', d, 'employeeId', 'TST983', 'projectId', pj, 'km', 10, 'reason', 'Builder meeting'));
  if (select amount from ta_extra_km where id = v_id) <> 60 then fails := fails || ' edit-km'; end if;
  perform public.ta_extra_save(t_hr, jsonb_build_object('id', v_id, 'date', d, 'employeeId', 'TST984', 'projectId', pj, 'km', 10, 'reason', 'Builder meeting'));
  if (select amount from ta_extra_km where id = v_id) <> 80 then fails := fails || ' edit-person'; end if;

  -- Delete.
  begin perform public.ta_extra_delete(t_a, v_id); fails := fails || ' employee-delete'; exception when insufficient_privilege then null; end;
  perform public.ta_extra_delete(t_hr, v_id);
  if exists (select 1 from ta_extra_km where id = v_id) then fails := fails || ' delete'; end if;

  if fails <> '' then raise exception 'ta_extra_km_test: FAILED:%', fails; end if;
  raise notice 'ta_extra_km_test: PASSED';
end $$;

rollback;

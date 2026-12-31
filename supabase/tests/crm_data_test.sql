-- ===========================================================================
-- Test for crm_data.sql with made-up data. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "crm_data_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  t_adm text := 'cd-test-token-adm-0001';
  t_hr text := 'cd-test-token-hr-0001';
  r jsonb;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST991', 'Test Adm Cd', 'x', 'Admin', 'Active', 'x'), ('TST992', 'Test HR Cd', 'x', 'HR', 'Active', 'x');
  insert into employee_permissions values ('TST991', 'lists', true) on conflict (employee_id, module) do update set enabled = true;
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(t_adm, 'sha256'), 'hex'), 'TST991', now() + interval '1 hour'),
    (encode(extensions.digest(t_hr, 'sha256'), 'hex'), 'TST992', now() + interval '1 hour');

  -- Only Admin (Lists).
  begin perform public.crm_data_upload(t_hr, '[{"owner":"a","status":"new","count":1}]', 1, '[{"source":"x","project":"p","date":"2026-12-01","count":1}]', 1, true);
    fails := fails || ' hr-upload'; exception when insufficient_privilege then null; end;

  -- First upload.
  r := public.crm_data_upload(t_adm, '[{"owner":"Zz Old Owner","status":"New","count":5}]', 5,
                              '[{"source":"Zz Old Src","project":"P1","date":"2026-12-01","count":5}]', 5, true);
  if (r ->> 'cplTotal')::int <> 5 then fails := fails || ' first'; end if;

  -- Second upload replaces everything (old rows gone).
  perform public.crm_data_upload(t_adm, '[{"owner":"Zz New Owner","status":"New","count":3}]', 3,
                                 '[{"source":"Zz New Src","project":"P2","date":"2026-12-02","count":3}]', 3, true);
  if exists (select 1 from crm_lead_counts where owner_name ilike 'zz old%') or exists (select 1 from cpl_lead_counts where source_name = 'Zz Old Src') then fails := fails || ' not-replaced'; end if;
  if (select sum(lead_count) from crm_lead_counts) <> 3 or (select sum(lead_count) from cpl_lead_counts) <> 3 then fails := fails || ' new-counts'; end if;
  r := public.crm_data_info(t_adm);
  if (r -> 'perf' ->> 'total')::int <> 3 or (r -> 'cpl' ->> 'total')::int <> 3 or r -> 'perf' ->> 'by' <> 'Test Adm Cd' then fails := fails || ' info'; end if;

  -- A file missing one part changes nothing.
  begin perform public.crm_data_upload(t_adm, '[{"owner":"Zz Bad","status":"New","count":9}]', 9, '[]', 0, true);
    fails := fails || ' half-upload'; exception when invalid_parameter_value then null; end;
  if exists (select 1 from crm_lead_counts where owner_name ilike 'zz bad%') then fails := fails || ' half-kept'; end if;

  if fails <> '' then raise exception 'crm_data_test: FAILED:%', fails; end if;
  raise notice 'crm_data_test: PASSED';
end $$;

rollback;

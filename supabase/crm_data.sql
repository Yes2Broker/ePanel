-- ===========================================================================
-- One CRM data upload (Lists page, Admin) for Performance and Cost Per Lead.
--   * crm_data_upload: in ONE transaction, deletes all the old lead counts of both pages and
--     saves the new file's counts (Performance: owner x status; Cost Per Lead: source x
--     project x created date). If anything fails, nothing changes. Only counts arrive here:
--     the file is read in the browser (no names, phones or emails).
--   * crm_data_info: when each was last uploaded, and by whom.
-- Admin with the Lists permission (the Lists page). Run after performance.sql and
-- cost_per_lead.sql. Safe to re-run; it only replaces lead counts when someone uploads.
-- ===========================================================================

create or replace function private.crm_data_require(p_token text) returns public.employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role is distinct from 'Admin' or not coalesce((private.permissions_json(me) ->> 'lists')::boolean, false) then
    raise exception 'Only Admin (Lists) can upload the CRM data.' using errcode = '42501';
  end if;
  return me;
end $$;

create or replace function public.crm_data_upload(p_token text, p_perf jsonb, p_perf_total int, p_cpl jsonb, p_cpl_total int, p_dated boolean) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.crm_data_require(p_token);
begin
  if jsonb_typeof(p_perf) <> 'array' or jsonb_array_length(p_perf) = 0 or jsonb_array_length(p_perf) > 20000 then
    raise exception 'The file has no "Owner Name" / "Status Name" leads. Upload the CRM Lead Tracking Report.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_cpl) <> 'array' or jsonb_array_length(p_cpl) = 0 or jsonb_array_length(p_cpl) > 100000 then
    raise exception 'The file has no "Source Name" leads. Upload the CRM Lead Tracking Report.' using errcode = '22023';
  end if;

  -- Performance: replace everything.
  delete from crm_lead_counts where true;
  insert into crm_lead_counts (owner_name, status_lower, lead_count)
  select private.crm_norm(r ->> 'owner'), private.crm_norm(r ->> 'status'), sum(greatest(coalesce((r ->> 'count')::int, 0), 0))
  from jsonb_array_elements(p_perf) r
  where private.crm_norm(r ->> 'owner') <> ''
  group by 1, 2;
  insert into crm_snapshot (id, uploaded_at, total_rows, uploaded_by) values (1, now(), greatest(coalesce(p_perf_total, 0), 0), me.id)
  on conflict (id) do update set uploaded_at = excluded.uploaded_at, total_rows = excluded.total_rows, uploaded_by = excluded.uploaded_by;

  -- Cost Per Lead: replace everything.
  delete from cpl_lead_counts where true;
  insert into cpl_lead_counts (source_name, project_name, lead_date, lead_count)
  select left(regexp_replace(trim(r ->> 'source'), '\s+', ' ', 'g'), 200), left(regexp_replace(trim(coalesce(r ->> 'project', '')), '\s+', ' ', 'g'), 200),
         case when coalesce(r ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$' then (r ->> 'date')::date end,
         sum(greatest(coalesce((r ->> 'count')::int, 0), 0))
  from jsonb_array_elements(p_cpl) r
  where trim(coalesce(r ->> 'source', '')) <> ''
  group by 1, 2, 3;
  insert into cpl_snapshot (id, uploaded_at, total_rows, dated, uploaded_by) values (1, now(), greatest(coalesce(p_cpl_total, 0), 0), coalesce(p_dated, false), me.id)
  on conflict (id) do update set uploaded_at = excluded.uploaded_at, total_rows = excluded.total_rows, dated = excluded.dated, uploaded_by = excluded.uploaded_by;
  perform private.cpl_resolve();

  return private.crm_match_report() || jsonb_build_object('cplTotal', greatest(coalesce(p_cpl_total, 0), 0), 'cplDated', coalesce(p_dated, false));
end $$;

create or replace function public.crm_data_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.crm_data_require(p_token);
begin
  return jsonb_build_object(
    'perf', (select jsonb_build_object('at', s.uploaded_at, 'total', s.total_rows, 'by', (select name from employees where id = s.uploaded_by)) from crm_snapshot s where s.id = 1),
    'cpl', (select jsonb_build_object('at', s.uploaded_at, 'total', s.total_rows, 'dated', s.dated, 'by', (select name from employees where id = s.uploaded_by)) from cpl_snapshot s where s.id = 1));
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('crm_data_upload', 'crm_data_info')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

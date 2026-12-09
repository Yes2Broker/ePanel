-- ===========================================================================
-- Site Visits: back-dated visits up to 3 months.
--   * A visit's date may be from (today minus 3 months, India time) to today; never in
--     the future. On 9 Dec: 9 Sep to 9 Dec. Same rule for new, uploaded and edited visits.
--   * Admin: no limit (still no future dates).
--   * Imported visits, and visits dated before the 3-month window, can be changed or
--     deleted by Admin only (a leader sees them read-only).
-- Run after closures.sql (re-run this file after re-running any older Site Visits file).
-- Safe to re-run; deletes nothing.
-- ===========================================================================

-- The earliest visit date a non-Admin may save (today minus 3 months, IST; 31 May -> 28/29 Feb).
create or replace function private.sv_min_date() returns date
language sql stable set search_path = public, private as $$
  select (private.today() - interval '3 months')::date
$$;

-- May this person change / delete this visit? Admin: any. The group's leader: not imported and
-- dated inside the 3-month window.
create or replace function private.sv_leader_may_change(me employees, v sv_visits) returns boolean
language sql stable set search_path = public, private as $$
  select private.sv_admin(me)
      or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id)
          and not coalesce(v.imported, false) and v.visit_date >= private.sv_min_date())
$$;

create or replace function private.sv_row(me employees, v sv_visits) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', v.id, 'groupId', v.group_id, 'group', v.group_name, 'date', v.visit_date,
    'doneById', v.done_by_id, 'doneBy', private.person_label(v.done_by_id, v.done_by_name), 'imported', v.imported, 'customer', v.customer_name,
    'mobile', case when private.sv_phone_visible(me, v) then v.mobile else private.sv_mask(v.mobile) end,
    'phoneVisible', private.sv_phone_visible(me, v),
    'locationId', v.location_id, 'locality', coalesce((select name from list_items where id = v.location_id), v.locality, ''),
    'projectIds', to_jsonb(v.project_ids),
    'projects', coalesce((select jsonb_agg(p.name order by x.n) from unnest(v.project_ids) with ordinality x(id, n) join lists_projects p on p.id = x.id), '[]'::jsonb) || to_jsonb(v.projects),
    'sourceId', v.source_id, 'source', coalesce((select name from list_items where id = v.source_id), v.source, ''),
    'typeId', v.type_id, 'type', coalesce((select name from list_items where id = v.type_id), v.visit_type, ''),
    'typeRole', coalesce((select role from list_items where id = v.type_id), ''),
    -- Old text that isn't in Lists yet (amber tag).
    'notInLists', to_jsonb(array_remove(array[
        case when v.location_id is null and v.locality is not null then v.locality end,
        case when v.source_id is null and v.source is not null then v.source end,
        case when v.type_id is null and v.visit_type is not null then v.visit_type end] || v.projects, null)),
    'remarks', coalesce(v.remarks, ''),
    'km', v.km, 'ratePerKm', v.rate_per_km, 'amount', v.amount,
    'canEdit', private.sv_leader_may_change(me, v))
$$;

create or replace function public.sv_visit_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v sv_visits;
begin
  select * into v from sv_visits where id = p_id;
  if not found then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
  if not private.sv_leader_may_change(me, v) then
    raise exception 'Only the group leader or Admin can delete visits.' using errcode = '42501';
  end if;
  delete from sv_visits where id = p_id;
end $$;

create or replace function public.sv_visits_save(p_token text, p_group uuid, p_rows jsonb, p_bulk boolean) returns int
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  g sv_groups;
  r jsonb;
  n int := 0;
  i int := 0;
  v_id uuid; v_date date; v_mobile text; v_by text; v_byname text; v_src uuid; v_type uuid; v_cust text; v_loc uuid; v_pids uuid[];
  v_today date := private.today();
  v_km numeric;
  v_old sv_visits;
begin
  select * into g from sv_groups where id = p_group;
  if not found then raise exception 'Choose a group.' using errcode = '22023'; end if;
  if not (private.sv_admin(me) or g.leader_id = me.id) then
    raise exception 'Only the group leader or Admin can add or change visits.' using errcode = '42501';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    i := i + 1;
    v_id := nullif(r ->> 'id', '')::uuid;
    v_old := null;
    if v_id is not null then select * into v_old from sv_visits where id = v_id; end if;
    begin v_date := (r ->> 'date')::date; exception when others then v_date := null; end;
    if v_date is null then raise exception 'Row %: pick the date.', i using errcode = '22023'; end if;
    if v_date > v_today then raise exception 'Row %: the date can''t be in the future.', i using errcode = '22023'; end if;
    -- Back-dated visits: up to 3 months (Admin: no limit). Same for new, uploaded and edited visits.
    if not private.sv_admin(me) and v_date < private.sv_min_date() then
      raise exception 'Row %: the date can''t be before % (3 months back).', i, to_char(private.sv_min_date(), 'FMDD Mon YYYY') using errcode = '22023';
    end if;
    v_cust := trim(coalesce(r ->> 'customer', ''));
    if v_cust = '' then raise exception 'Row %: enter the customer name.', i using errcode = '22023'; end if;
    v_mobile := regexp_replace(coalesce(r ->> 'mobile', ''), '\D', '', 'g');
    if length(v_mobile) = 12 and v_mobile like '91%' then v_mobile := substr(v_mobile, 3); end if;
    if length(v_mobile) = 11 and v_mobile like '0%' then v_mobile := substr(v_mobile, 2); end if;
    if v_mobile !~ '^[0-9]{10}$' then raise exception 'Row % (%): enter a 10-digit mobile number.', i, v_cust using errcode = '22023'; end if;
    v_by := nullif(r ->> 'doneById', '');
    if v_by is not null and not exists (select 1 from sv_group_members where group_id = g.id and employee_id = v_by) then
      raise exception 'Row % (%): the person who did the visit isn''t in this group.', i, v_cust using errcode = '22023';
    end if;
    v_byname := coalesce((select name from employees where id = v_by), nullif(trim(coalesce(r ->> 'doneByName', '')), ''));
    -- An imported visit without an employee keeps its "Others".
    if v_by is null and v_byname is null and coalesce(v_old.imported, false) then v_byname := v_old.done_by_name; end if;
    if v_byname is null then raise exception 'Row % (%): choose who did the visit.', i, v_cust using errcode = '22023'; end if;
    -- Lists ids only.
    v_loc := (select id from list_items where kind = 'location' and id::text = nullif(r ->> 'locationId', ''));
    if v_loc is null and nullif(r ->> 'locationId', '') is not null then raise exception 'Row % (%): pick the location from Lists.', i, v_cust using errcode = '22023'; end if;
    v_src := (select id from list_items where kind = 'source' and id::text = nullif(r ->> 'sourceId', ''));
    if v_src is null and nullif(r ->> 'sourceId', '') is not null then raise exception 'Row % (%): pick the source from Lists.', i, v_cust using errcode = '22023'; end if;
    v_type := coalesce((select id from list_items where kind = 'visit_type' and id::text = nullif(r ->> 'typeId', '')),
                       case when nullif(r ->> 'typeId', '') is null then (select id from list_items where kind = 'visit_type' and role = 'first') end);
    if v_type is null and nullif(r ->> 'typeId', '') is not null then raise exception 'Row % (%): pick the visit type from Lists.', i, v_cust using errcode = '22023'; end if;
    v_pids := array(select distinct p.id from jsonb_array_elements_text(coalesce(r -> 'projectIds', '[]'::jsonb)) x join lists_projects p on p.id::text = x);
    if cardinality(v_pids) <> (select count(distinct x) from jsonb_array_elements_text(coalesce(r -> 'projectIds', '[]'::jsonb)) x) then
      raise exception 'Row % (%): pick the projects from Lists.', i, v_cust using errcode = '22023';
    end if;
    -- Kilometres: required in groups with "Kilometre input" (0.1 to 500, one decimal); not used elsewhere.
    v_km := null;
    if g.km_enabled and not coalesce(v_old.imported, false) then
      begin v_km := round(nullif(trim(coalesce(r ->> 'km', '')), '')::numeric, 1); exception when others then v_km := null; end;
      if v_km is null or v_km < 0.1 or v_km > 500 then
        raise exception 'Row % (%): enter the kilometres (0.1 to 500).', i, v_cust using errcode = '22023';
      end if;
    end if;
    if v_id is null then
      insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, location_id, project_ids, source_id, type_id, remarks, km, created_by)
      values (g.id, g.name, v_date, v_by, v_byname, v_cust, v_mobile, v_loc, v_pids, v_src, v_type, nullif(trim(coalesce(r ->> 'remarks', '')), ''), v_km, me.id);
    else
      if v_old.id is null or not (private.sv_admin(me) or v_old.group_id = g.id) then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
      -- Imported visits and visits older than 3 months: Admin only.
      if not private.sv_leader_may_change(me, v_old) then
        raise exception 'Row % (%): only Admin can change % visits.', i, v_cust, case when v_old.imported then 'imported' else 'older' end using errcode = '42501';
      end if;
      -- Old text not in Lists stays until a Lists value replaces it.
      update sv_visits set visit_date = v_date, done_by_id = v_by, done_by_name = v_byname, customer_name = v_cust, mobile = v_mobile,
        location_id = v_loc, locality = case when v_loc is null then locality end,
        project_ids = v_pids, projects = case when coalesce(r ->> 'keepOldProjects', 'true') = 'true' then projects else '{}' end,
        source_id = v_src, source = case when v_src is null then source end,
        type_id = v_type, visit_type = case when v_type is null then visit_type end,
        remarks = nullif(trim(coalesce(r ->> 'remarks', '')), ''),
        km = case when g.km_enabled and not coalesce(v_old.imported, false) then v_km
                  when g.km_enabled then coalesce(round(nullif(trim(coalesce(r ->> 'km', '')), '')::numeric, 1), km) else km end,   -- amount follows (trigger), with the visit's saved rate
        updated_by = me.id, updated_at = now()
      where id = v_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('sv_visit_delete','sv_visits_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

-- ===========================================================================
-- Site Visits kilometres (groups with "Kilometre input" only, e.g. Yes2Broker):
--   * Km is required on Add visits, edit and bulk upload: 0 is allowed, empty is not (0 to 500).
--   * "Travelled by" (optional, an employee; defaults to "Visit done by"). The visit still counts
--     for "Visit done by" everywhere (counts, reports, ranking). The km, the rate per km and the
--     travel allowance belong to "Travelled by" (rate taken from that person; a new traveller
--     takes the new person's rate).
--   * Visits saved before this keep "Visit done by" as the traveller (travelled_by_id null).
-- Run after sv_backdate.sql (re-run this file after re-running any older Site Visits file).
-- Safe to re-run; deletes nothing.
-- ===========================================================================

alter table sv_visits add column if not exists travelled_by_id text references employees(id) on update cascade;
create index if not exists sv_visits_travel_idx on sv_visits (travelled_by_id, visit_date) where amount is not null;

-- 0 km is now allowed (was 0.1 to 500). Existing rows already satisfy the new rule.
alter table sv_visits drop constraint if exists sv_visits_km_check;
alter table sv_visits add constraint sv_visits_km_check check (km is null or (km >= 0 and km <= 500));

-- Rate snapshot + amount: the rate comes from "Travelled by" (else "Visit done by") the first time
-- a visit gets kilometres, then is kept; amount = km x that saved rate.
create or replace function private.sv_visit_amount() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.km is null then new.amount := null; return new; end if;
  if new.rate_per_km is null then
    new.rate_per_km := coalesce((select km_rate from employees where id = coalesce(new.travelled_by_id, new.done_by_id)), 5);
  end if;
  new.amount := round(new.km * new.rate_per_km, 2);
  return new;
end $$;
drop trigger if exists sv_visit_amount on sv_visits;
create trigger sv_visit_amount before insert or update of km, done_by_id, travelled_by_id, rate_per_km on sv_visits
  for each row execute function private.sv_visit_amount();

-- Groups: + the "Travelled by" choices.
create or replace function private.sv_group_json(g sv_groups) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'leaderId', g.leader_id,
    'leaderName', (select name from employees where id = g.leader_id),
    'allProjects', g.all_projects, 'kmEnabled', g.km_enabled,
    -- "Travelled by" choices (km groups only): every active employee.
    'travellers', case when g.km_enabled then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.name)
                                                       from employees e where e.status = 'Active'), '[]'::jsonb) else '[]'::jsonb end,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.id = g.leader_id desc, e.name)
                          from sv_group_members m join employees e on e.id = m.employee_id where m.group_id = g.id and e.status = 'Active'), '[]'::jsonb),
    'projects', case when g.all_projects then
        coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by lower(p.name)) from lists_projects p where p.status = 'Active'), '[]'::jsonb)
      else
        coalesce((select jsonb_agg(jsonb_build_object('id', gp.list_project_id, 'name', coalesce(p.name, gp.name)) order by gp.id)
                  from sv_group_projects gp left join lists_projects p on p.id = gp.list_project_id where gp.group_id = g.id), '[]'::jsonb)
      end)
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
    -- Travelled by: gets the km and travel allowance (null = the "Visit done by" person).
    'travelledById', case when v.km is not null then coalesce(v.travelled_by_id, v.done_by_id) end,
    'travelledBy', case when v.km is not null then coalesce((select name from employees where id = coalesce(v.travelled_by_id, v.done_by_id)), v.done_by_name) end,
    'canEdit', private.sv_leader_may_change(me, v))
$$;


create or replace function public.travel_allowance(p_token text, p_month date, p_employee text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_admin boolean := me.role = 'Admin';
  v_emp text := case when me.role = 'Admin' then nullif(trim(coalesce(p_employee, '')), '') else me.id end;
  v_from date := date_trunc('month', coalesce(p_month, private.today()))::date;
  v_to date := (date_trunc('month', coalesce(p_month, private.today())) + interval '1 month - 1 day')::date;
begin
  return jsonb_build_object(
    'admin', v_admin,
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'date', v.visit_date, 'employeeId', coalesce(v.travelled_by_id, v.done_by_id),
        'employee', coalesce((select name from employees where id = v.travelled_by_id), private.person_label(v.done_by_id, v.done_by_name)),
        'doneBy', private.person_label(v.done_by_id, v.done_by_name), 'group', v.group_name,
        'customer', v.customer_name,
        'projects', coalesce((select jsonb_agg(p.name order by x.n) from unnest(v.project_ids) with ordinality x(id, n) join lists_projects p on p.id = x.id), '[]'::jsonb),
        'km', v.km, 'rate', v.rate_per_km, 'amount', v.amount) order by v.visit_date, v.created_at)
      from sv_visits v
      where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or coalesce(v.travelled_by_id, v.done_by_id) = v_emp)), '[]'::jsonb),
    'total', coalesce((select sum(v.amount) from sv_visits v
                       where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or coalesce(v.travelled_by_id, v.done_by_id) = v_emp)), 0),
    'employees', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.name)
                                                  from employees e where e.status = 'Active' and e.role <> 'Admin'), '[]'::jsonb) else '[]'::jsonb end);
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
  v_tb text;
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
    -- Kilometres: required in groups with "Kilometre input" (0 to 500, one decimal; empty is not allowed); not used elsewhere.
    v_km := null;
    if g.km_enabled and not coalesce(v_old.imported, false) then
      begin v_km := round(nullif(trim(coalesce(r ->> 'km', '')), '')::numeric, 1); exception when others then v_km := null; end;
      if v_km is null or v_km < 0 or v_km > 500 then
        raise exception 'Row % (%): enter the kilometres (0 to 500).', i, v_cust using errcode = '22023';
      end if;
    end if;
    -- Travelled by (km groups only): an employee; empty = the "Visit done by" person. Gets the km and the allowance.
    v_tb := null;
    if g.km_enabled then
      v_tb := nullif(trim(coalesce(r ->> 'travelledById', '')), '');
      if v_tb is not null and not exists (select 1 from employees where id = v_tb and (status = 'Active' or id = v_old.travelled_by_id)) then
        raise exception 'Row % (%): pick who travelled from the employee list.', i, v_cust using errcode = '22023';
      end if;
      v_tb := coalesce(v_tb, v_old.travelled_by_id, v_by);
    end if;
    if v_id is null then
      insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, location_id, project_ids, source_id, type_id, remarks, km, travelled_by_id, created_by)
      values (g.id, g.name, v_date, v_by, v_byname, v_cust, v_mobile, v_loc, v_pids, v_src, v_type, nullif(trim(coalesce(r ->> 'remarks', '')), ''), v_km, v_tb, me.id);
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
        travelled_by_id = case when g.km_enabled then v_tb else travelled_by_id end,
        -- A different traveller: take their rate per km (the trigger fills it in again).
        rate_per_km = case when g.km_enabled and v_tb is distinct from coalesce(v_old.travelled_by_id, v_old.done_by_id) then null else rate_per_km end,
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
    where n.nspname = 'public' and p.proname in ('sv_visits_save', 'travel_allowance')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

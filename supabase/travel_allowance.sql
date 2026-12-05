-- ===========================================================================
-- Kilometres + Travel allowance (Site Visits). Daily Reports are not touched.
--   * sv_groups.km_enabled ("Kilometre input", Admin's group form). Turned on for
--     Yes2Broker once, when the column is first added (re-runs keep Admin's choice).
--   * In those groups every visit needs Kilometres (0.1 to 500).
--   * employees.km_rate (default 5, set by Admin). A visit keeps km, the rate at the
--     time (rate_per_km, from the "Visit done by" person) and amount = km x rate.
--     Changing km or the person later recalculates with the visit's saved rate.
--   * travel_allowance(): one month of allowance rows. Admin: everyone (or one
--     person); everyone else, HR included: only their own.
-- Run after split_projects.sql and project_location.sql (re-run this file after
-- re-running any older Site Visits file). Safe to re-run; deletes nothing.
-- ===========================================================================

do $$
begin
  if not exists (select 1 from information_schema.columns where table_name = 'sv_groups' and column_name = 'km_enabled') then
    alter table sv_groups add column km_enabled boolean not null default false;
    update sv_groups set km_enabled = true where lower(trim(name)) = 'yes2broker';
  end if;
end $$;
alter table employees add column if not exists km_rate numeric(8,2) not null default 5;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'employees_km_rate_check') then
    alter table employees add constraint employees_km_rate_check check (km_rate >= 0 and km_rate <= 1000);
  end if;
end $$;
alter table sv_visits add column if not exists km numeric(6,1);
alter table sv_visits add column if not exists rate_per_km numeric(8,2);
alter table sv_visits add column if not exists amount numeric(10,2);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sv_visits_km_check') then
    alter table sv_visits add constraint sv_visits_km_check check (km is null or (km >= 0.1 and km <= 500));
  end if;
end $$;
create index if not exists sv_visits_ta_idx on sv_visits (done_by_id, visit_date) where amount is not null;

-- Rate snapshot + amount. The rate is taken from the "Visit done by" person the first
-- time a visit gets kilometres and then kept; amount = km x that saved rate.
create or replace function private.sv_visit_amount() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.km is null then new.amount := null; return new; end if;
  if new.rate_per_km is null then
    new.rate_per_km := coalesce((select km_rate from employees where id = new.done_by_id), 5);
  end if;
  new.amount := round(new.km * new.rate_per_km, 2);
  return new;
end $$;
drop trigger if exists sv_visit_amount on sv_visits;
create trigger sv_visit_amount before insert or update of km, done_by_id, rate_per_km on sv_visits
  for each row execute function private.sv_visit_amount();

-- Admin sees each employee's rate (with the salary, Admin only).
create or replace function private.with_salary(j jsonb, e public.employees, me public.employees) returns jsonb
language sql stable as $$
  select case when me.role = 'Admin' then j || jsonb_build_object('salary', coalesce(e.salary, 0), 'kmRate', e.km_rate) else j end
$$;

-- Admin: set an employee's rate per km (new visits use it; saved visits keep theirs).
create or replace function public.employee_km_rate_set(p_token text, p_id text, p_rate numeric) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can set the rate per km.' using errcode = '42501'; end if;
  if p_rate is null or p_rate < 0 or p_rate > 1000 then raise exception 'Enter a rate between 0 and 1000.' using errcode = '22023'; end if;
  update employees set km_rate = round(p_rate, 2) where id = p_id;
  if not found then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
end $$;

-- Attendance > Travel allowance: one month (any day in it). Admin: everyone, or p_employee.
-- Everyone else (HR too): only their own, whatever p_employee says.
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
        'id', v.id, 'date', v.visit_date, 'employeeId', v.done_by_id, 'employee', v.done_by_name, 'group', v.group_name,
        'customer', v.customer_name,
        'projects', coalesce((select jsonb_agg(p.name order by x.n) from unnest(v.project_ids) with ordinality x(id, n) join lists_projects p on p.id = x.id), '[]'::jsonb),
        'km', v.km, 'rate', v.rate_per_km, 'amount', v.amount) order by v.visit_date, v.created_at)
      from sv_visits v
      where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or v.done_by_id = v_emp)), '[]'::jsonb),
    'total', coalesce((select sum(v.amount) from sv_visits v
                       where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or v.done_by_id = v_emp)), 0),
    'employees', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.name)
                                                  from employees e where e.status = 'Active' and e.role <> 'Admin'), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- Site Visits functions with kilometres (latest versions from split_projects.sql + km).
create or replace function private.sv_row(me employees, v sv_visits) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', v.id, 'groupId', v.group_id, 'group', v.group_name, 'date', v.visit_date,
    'doneById', v.done_by_id, 'doneBy', v.done_by_name, 'customer', v.customer_name,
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
    'canEdit', private.sv_admin(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id)))
$$;

create or replace function private.sv_group_json(g sv_groups) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'leaderId', g.leader_id,
    'leaderName', (select name from employees where id = g.leader_id),
    'allProjects', g.all_projects, 'kmEnabled', g.km_enabled,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.id = g.leader_id desc, e.name)
                          from sv_group_members m join employees e on e.id = m.employee_id where m.group_id = g.id and e.status = 'Active'), '[]'::jsonb),
    'projects', case when g.all_projects then
        coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by lower(p.name)) from lists_projects p where p.status = 'Active'), '[]'::jsonb)
      else
        coalesce((select jsonb_agg(jsonb_build_object('id', gp.list_project_id, 'name', coalesce(p.name, gp.name)) order by gp.id)
                  from sv_group_projects gp left join lists_projects p on p.id = gp.list_project_id where gp.group_id = g.id), '[]'::jsonb)
      end)
$$;

create or replace function public.sv_group_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_leader text := nullif(p ->> 'leaderId', '');
  v_all boolean := coalesce((p ->> 'allProjects')::boolean, false);
  v_km boolean;
  v_members text[] := array(select distinct x from jsonb_array_elements_text(coalesce(p -> 'memberIds', '[]'::jsonb)) x);
  pr jsonb;
  v_pid uuid; v_pname text;
begin
  if not private.sv_admin(me) then raise exception 'Only Admin can manage groups.' using errcode = '42501'; end if;
  if v_name = '' then raise exception 'Enter the group name.' using errcode = '22023'; end if;
  if v_leader is null or not exists (select 1 from employees where id = v_leader) then raise exception 'Choose the group leader.' using errcode = '22023'; end if;
  if not (v_leader = any (v_members)) then v_members := v_members || v_leader; end if;
  if exists (select 1 from sv_groups where lower(name) = lower(v_name) and id is distinct from v_id) then
    raise exception 'A group called % already exists.', v_name using errcode = '23505';
  end if;

  -- Kilometre input: as sent; an older client that doesn't send it keeps the group's current setting.
  v_km := coalesce((p ->> 'kmEnabled')::boolean, (select km_enabled from sv_groups where id = v_id), false);
  if v_id is null then
    insert into sv_groups (name, leader_id, all_projects, km_enabled) values (v_name, v_leader, v_all, v_km) returning id into v_id;
  else
    update sv_groups set name = v_name, leader_id = v_leader, all_projects = v_all, km_enabled = v_km where id = v_id;
    if not found then raise exception 'Group not found.' using errcode = 'P0002'; end if;
    update sv_visits set group_name = v_name where group_id = v_id;
  end if;
  delete from sv_group_members where group_id = v_id and not (employee_id = any (v_members));
  insert into sv_group_members (group_id, employee_id) select v_id, x from unnest(v_members) x on conflict do nothing;
  -- "All projects": the list is read live from Lists; the picked rows are left as they are.
  if not v_all then
    delete from sv_group_projects where group_id = v_id;
    for pr in select * from jsonb_array_elements(coalesce(p -> 'projects', '[]'::jsonb)) loop
      v_pid := null; v_pname := null;
      select id, name into v_pid, v_pname from lists_projects
      where id::text = nullif(pr ->> 'id', '') or lower(name) = lower(trim(coalesce(pr ->> 'name', '')))
      order by (id::text = nullif(pr ->> 'id', '')) desc nulls last limit 1;
      if v_pid is null then raise exception 'Pick the group''s projects from Lists (%).', pr ->> 'name' using errcode = '22023'; end if;
      continue when exists (select 1 from sv_group_projects where group_id = v_id and list_project_id = v_pid);
      insert into sv_group_projects (group_id, list_project_id, name) values (v_id, v_pid, v_pname);
    end loop;
  end if;
  return v_id;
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
    begin v_date := (r ->> 'date')::date; exception when others then v_date := null; end;
    if v_date is null then raise exception 'Row %: pick the date.', i using errcode = '22023'; end if;
    if v_date > v_today then raise exception 'Row %: the date can''t be in the future.', i using errcode = '22023'; end if;
    if not coalesce(p_bulk, false) and v_id is null and v_date < date_trunc('month', v_today)::date then
      raise exception 'Row %: pick a date in this month.', i using errcode = '22023';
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
    if g.km_enabled then
      begin v_km := round(nullif(trim(coalesce(r ->> 'km', '')), '')::numeric, 1); exception when others then v_km := null; end;
      if v_km is null or v_km < 0.1 or v_km > 500 then
        raise exception 'Row % (%): enter the kilometres (0.1 to 500).', i, v_cust using errcode = '22023';
      end if;
    end if;
    if v_id is null then
      insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, location_id, project_ids, source_id, type_id, remarks, km, created_by)
      values (g.id, g.name, v_date, v_by, v_byname, v_cust, v_mobile, v_loc, v_pids, v_src, v_type, nullif(trim(coalesce(r ->> 'remarks', '')), ''), v_km, me.id);
    else
      select * into v_old from sv_visits where id = v_id;
      if not found or not (private.sv_admin(me) or v_old.group_id = g.id) then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
      -- Old text not in Lists stays until a Lists value replaces it.
      update sv_visits set visit_date = v_date, done_by_id = v_by, done_by_name = v_byname, customer_name = v_cust, mobile = v_mobile,
        location_id = v_loc, locality = case when v_loc is null then locality end,
        project_ids = v_pids, projects = case when coalesce(r ->> 'keepOldProjects', 'true') = 'true' then projects else '{}' end,
        source_id = v_src, source = case when v_src is null then source end,
        type_id = v_type, visit_type = case when v_type is null then visit_type end,
        remarks = nullif(trim(coalesce(r ->> 'remarks', '')), ''),
        km = case when g.km_enabled then v_km else km end,   -- amount follows (trigger), with the visit's saved rate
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
    where n.nspname = 'public' and p.proname in ('employee_km_rate_set','travel_allowance','sv_group_save','sv_visits_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

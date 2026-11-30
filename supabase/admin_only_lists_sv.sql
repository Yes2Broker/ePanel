-- ===========================================================================
-- Site Visits + Lists: Admin only (HR is like any employee there).
-- Run AFTER site_visits_register.sql, lists.sql and sv_groups_multi.sql. Safe to
-- re-run; changes only functions (no data is deleted or changed).
--   * Only Admin manages Site Visit groups, edits Lists, and adds / edits / deletes
--     visits for groups they don't lead.
--   * HR: if she leads a group she adds visits for that group only; elsewhere she
--     sees just her own visits, with phones masked like everyone else.
--   * Other HR rights (employees, reports, attendance, leave, ...) are unchanged.
-- The same changes are in functions.sql, lists.sql, site_visits_register.sql and
-- sv_groups_multi.sql, so re-running those files keeps this.
-- ===========================================================================

-- Site Visits and Lists are Admin-only (HR is like any employee here).
create or replace function private.sv_admin(e public.employees) returns boolean
language sql stable as $$ select e.role = 'Admin' $$;

create or replace function private.default_permission(e public.employees, p_module text) returns boolean
language sql stable as $$
  select case p_module
    when 'attendance' then true
    when 'tasks' then true
    when 'normalReport' then coalesce(private.dept_role(e) in ('sales','admin'), false)
    when 'soleSelling' then coalesce(private.dept_role(e) = 'sales', false)
    when 'builderData' then private.dept_role(e) is distinct from 'tech'
    -- Add / edit / delete builder projects and see owner, contact and brokerage.
    when 'builderManage' then e.role = 'Admin'
    when 'analytics' then e.role = 'Admin'
    when 'leave' then true
    when 'assist' then true
    -- Leaderboard: off for everyone (incl. new people) until switched on (leaderboard.sql turns it on for EMP001).
    when 'leaderboard' then false
    -- Lists page (lists.sql): Admin only.
    when 'lists' then e.role = 'Admin'
    else false
  end
$$;

create or replace function private.sv_access(e public.employees) returns boolean
language plpgsql stable set search_path = public, private as $$
declare
  ok boolean := false;
begin
  if e.role = 'Admin' then return true; end if;
  if to_regclass('public.sv_group_members') is null then return false; end if;
  execute 'select exists (select 1 from public.sv_group_members where employee_id = $1)' into ok using e.id;
  return ok;
end $$;

create or replace function private.permissions_json(e public.employees) returns jsonb
language sql stable set search_path = public, private as $$
  -- Analytics is for Admins only, whatever is saved.
  select jsonb_object_agg(m.module, coalesce(p.enabled, private.default_permission(e, m.module))
                                    and (m.module <> 'analytics' or e.role = 'Admin')
                                    and (m.module <> 'lists' or e.role = 'Admin'))
         || jsonb_build_object('siteVisits', private.sv_access(e))
  from unnest(private.modules()) as m(module)
  left join employee_permissions p on p.employee_id = e.id and p.module = m.module
$$;

create or replace function private.lists_editor(p_token text) returns employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not (me.role = 'Admin' and coalesce((private.permissions_json(me) ->> 'lists')::boolean, false)) then
    raise exception 'Lists are for Admin only.' using errcode = '42501';
  end if;
  return me;
end $$;

create or replace function private.sv_phone_visible(me employees, v sv_visits) returns boolean
language sql stable set search_path = public, private as $$
  select private.sv_admin(me) or v.done_by_id = me.id or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))
$$;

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
    'canEdit', private.sv_admin(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id)))
$$;

create or replace function public.sv_meta(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.sv_admin(me);
  v_groups uuid[] := private.sv_my_groups(me.id);
  v_lead uuid[] := coalesce((select array_agg(id order by name) from sv_groups where leader_id = me.id), '{}');
begin
  if not v_mgr and cardinality(v_groups) = 0 then raise exception 'Site Visits are for group members and Admin.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'manager', v_mgr,
    'myGroupId', v_groups[1],
    'myGroupIds', to_jsonb(v_groups),
    'leaderOf', v_lead[1],
    'leaderOfIds', to_jsonb(v_lead),
    'groups', coalesce((select jsonb_agg(private.sv_group_json(g) order by g.name) from sv_groups g
                        where v_mgr or g.id = any (v_groups)), '[]'::jsonb),
    'employees', case when v_mgr then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name,
                        'groupIds', coalesce((select jsonb_agg(m.group_id) from sv_group_members m where m.employee_id = e.id), '[]'::jsonb)) order by e.name)
                        from employees e where e.status = 'Active'), '[]'::jsonb) else '[]'::jsonb end);
end $$;

create or replace function public.sv_group_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_leader text := nullif(p ->> 'leaderId', '');
  v_all boolean := coalesce((p ->> 'allProjects')::boolean, false);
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

  if v_id is null then
    insert into sv_groups (name, leader_id, all_projects) values (v_name, v_leader, v_all) returning id into v_id;
  else
    update sv_groups set name = v_name, leader_id = v_leader, all_projects = v_all where id = v_id;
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

create or replace function public.sv_group_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
begin
  if not private.sv_admin(private.session_employee(p_token)) then raise exception 'Only Admin can manage groups.' using errcode = '42501'; end if;
  delete from sv_groups where id = p_id;   -- its visits stay (group name kept on each visit)
end $$;

create or replace function public.sv_visits_list(p_token text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.sv_admin(me);
  v_lead uuid[] := coalesce((select array_agg(id) from sv_groups where leader_id = me.id), '{}');
begin
  if not v_mgr and cardinality(private.sv_my_groups(me.id)) = 0 then
    raise exception 'Site Visits are for group members and Admin.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.sv_row(me, v) order by v.visit_date desc, v.created_at desc)
    from sv_visits v
    where v.visit_date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')
      and (v_mgr or v.group_id = any (v_lead) or v.done_by_id = me.id)), '[]'::jsonb);
end $$;

create or replace function public.sv_history(p_token text, p_visit uuid) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v sv_visits;
begin
  select * into v from sv_visits where id = p_visit;
  if not found or not (private.sv_admin(me) or v.done_by_id = me.id or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))) then
    raise exception 'Visit not found.' using errcode = 'P0002';
  end if;
  return coalesce((select jsonb_agg(private.sv_row(me, h) order by h.visit_date desc, h.created_at desc)
                   from sv_visits h where h.mobile = v.mobile), '[]'::jsonb);
end $$;

create or replace function public.sv_lookup(p_token text, p_mobiles text[]) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.sv_admin(me) and not exists (select 1 from sv_groups where leader_id = me.id) then
    raise exception 'Only group leaders and Admin add visits.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(m, jsonb_build_object(
      'last', (select jsonb_build_object('id', v.id, 'date', v.visit_date, 'doneBy', v.done_by_name, 'group', v.group_name)
               from sv_visits v where v.mobile = m order by v.visit_date desc, v.created_at desc limit 1),
      'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'date', v.visit_date, 'projectIds', to_jsonb(v.project_ids)))
                          from sv_visits v where v.mobile = m), '[]'::jsonb)))
    from unnest(p_mobiles) m where exists (select 1 from sv_visits v where v.mobile = m)), '{}'::jsonb);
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
    if v_id is null then
      insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, location_id, project_ids, source_id, type_id, remarks, created_by)
      values (g.id, g.name, v_date, v_by, v_byname, v_cust, v_mobile, v_loc, v_pids, v_src, v_type, nullif(trim(coalesce(r ->> 'remarks', '')), ''), me.id);
    else
      select * into v_old from sv_visits where id = v_id;
      if not found or not (private.sv_admin(me) or v_old.group_id = g.id) then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
      -- Old text not in Lists stays until a Lists value replaces it.
      update sv_visits set visit_date = v_date, done_by_id = v_by, done_by_name = v_byname, customer_name = v_cust, mobile = v_mobile,
        location_id = v_loc, locality = case when v_loc is null then locality end,
        project_ids = v_pids, projects = case when coalesce(r ->> 'keepOldProjects', 'true') = 'true' then projects else '{}' end,
        source_id = v_src, source = case when v_src is null then source end,
        type_id = v_type, visit_type = case when v_type is null then visit_type end,
        remarks = nullif(trim(coalesce(r ->> 'remarks', '')), ''), updated_by = me.id, updated_at = now()
      where id = v_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.sv_visit_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v sv_visits;
begin
  select * into v from sv_visits where id = p_id;
  if not found then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
  if not (private.sv_admin(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))) then
    raise exception 'Only the group leader or Admin can delete visits.' using errcode = '42501';
  end if;
  delete from sv_visits where id = p_id;
end $$;


-- Hot & warm clients: only the wording of the "not in the list" message changes (ask Admin).
create or replace function private.hc_apply(v_me employees, p jsonb) returns uuid
language plpgsql volatile set search_path = public, private as $$
declare
  v_old hot_clients;
  v_new hot_clients;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_emp text := coalesce(nullif(p ->> 'employeeId', ''), v_me.id);
  v_name text; v_phone text; v_pid uuid; v_pname text; v_date date; v_remarks text; v_status text; v_temp text;
  v_today date := private.today();
begin
  if v_id is not null then
    select * into v_old from hot_clients where id = v_id for update;
    if not found then raise exception 'Hot client not found.' using errcode = 'P0002'; end if;
    v_emp := v_old.employee_id;
    -- Only the fields sent change; the rest keep their values.
    p := jsonb_build_object('name', v_old.customer_name, 'phone', v_old.customer_phone, 'projectId', v_old.list_project_id,
           'project', v_old.project_name, 'expectedDate', v_old.expected_closure_date, 'remarks', v_old.remarks, 'status', v_old.status, 'temperature', v_old.temperature)
         || (p - 'id' - 'employeeId');
  end if;
  v_name := trim(coalesce(p ->> 'name', ''));
  v_phone := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_pid := nullif(p ->> 'projectId', '')::uuid;
  v_pname := nullif(trim(coalesce(p ->> 'project', '')), '');
  v_date := nullif(p ->> 'expectedDate', '')::date;
  v_remarks := nullif(trim(coalesce(p ->> 'remarks', '')), '');
  v_status := coalesce(nullif(p ->> 'status', ''), 'Active');
  v_temp := coalesce(nullif(p ->> 'temperature', ''), 'Hot');
  if length(v_phone) = 12 and v_phone like '91%' then v_phone := substr(v_phone, 3); end if;
  if v_emp <> v_me.id and not private.is_manager(v_me) then
    raise exception 'You can only change your own hot clients.' using errcode = '42501';
  end if;
  if v_emp = v_me.id and not private.hc_allowed(v_me) then
    raise exception 'Hot clients need the daily report permission.' using errcode = '42501';
  end if;
  if not exists (select 1 from employees where id = v_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  if v_name = '' then raise exception 'Enter the customer name.' using errcode = '22023'; end if;
  if v_phone !~ '^[0-9]{10}$' then raise exception 'Enter a 10-digit contact number for %.', v_name using errcode = '22023'; end if;
  if v_date is null then raise exception 'Pick the expected closure date for %.', v_name using errcode = '22023'; end if;
  if v_status not in ('Active','Closed-Won','Lost') then raise exception 'Unknown status.' using errcode = '22023'; end if;
  if v_temp not in ('Hot','Warm') then raise exception 'Choose Hot or Warm.' using errcode = '22023'; end if;
  -- A new date (when adding, or when changing it) must be today or later.
  if v_date < v_today and (v_id is null or v_date is distinct from v_old.expected_closure_date) then
    raise exception 'Expected closure date for % must be today or later.', v_name using errcode = '22023';
  end if;
  -- Projects come from Lists only (plus the pinned "Resale property"); an unchanged old name may stay.
  if v_pid is not null then
    if not exists (select 1 from lists_projects where id = v_pid) then raise exception 'Pick the project from the list.' using errcode = '22023'; end if;
    v_pname := null;
  elsif v_pname is not null and v_pname <> 'Resale property' and v_pname not like 'Resale – %' then
    select id into v_pid from lists_projects where lower(name) = lower(v_pname);
    if v_pid is not null then v_pname := null;
    elsif v_id is null or v_pname is distinct from v_old.project_name then
      raise exception 'Pick the project for % from the list. Not in the list? Ask Admin to add it.', v_name using errcode = '22023';
    end if;
  end if;

  if v_id is null then
    insert into hot_clients (employee_id, customer_name, customer_phone, list_project_id, project_name, expected_closure_date, remarks, status, temperature, created_by, closed_at)
    values (v_emp, v_name, v_phone, v_pid, v_pname, v_date, v_remarks, v_status, v_temp, v_me.id, case when v_status <> 'Active' then now() end)
    returning * into v_new;
    insert into hot_client_changes (client_id, field, new_value, changed_by) values (v_new.id, 'Added', v_name, v_me.id);
    return v_new.id;
  end if;

  update hot_clients set customer_name = v_name, customer_phone = v_phone, list_project_id = v_pid, project_name = v_pname,
    expected_closure_date = v_date, remarks = v_remarks, status = v_status, temperature = v_temp,
    closed_at = case when v_status = 'Active' then null when v_old.status = 'Active' then now() else closed_at end,
    updated_at = now(), updated_by = v_me.id
  where id = v_id returning * into v_new;

  insert into hot_client_changes (client_id, field, old_value, new_value, changed_by)
  select v_id, f, o, n, v_me.id from (values
    ('Customer name', v_old.customer_name, v_new.customer_name),
    ('Contact number', v_old.customer_phone, v_new.customer_phone),
    ('Project', nullif(private.hc_project_name(v_old.list_project_id, v_old.project_name), ''),
                nullif(private.hc_project_name(v_new.list_project_id, v_new.project_name), '')),
    ('Expected closure', to_char(v_old.expected_closure_date, 'DD Mon YYYY'), to_char(v_new.expected_closure_date, 'DD Mon YYYY')),
    ('Remarks', v_old.remarks, v_new.remarks),
    ('Status', v_old.status, v_new.status),
    ('Type', v_old.temperature, v_new.temperature)) x(f, o, n)
  where o is distinct from n;
  return v_id;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('sv_meta','sv_group_save','sv_group_delete','sv_visits_list','sv_history','sv_lookup','sv_visits_save','sv_visit_delete')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

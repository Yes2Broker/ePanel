-- ===========================================================================
-- Split projects: Daily Reports and Lists each get their own projects.
--   * projects        -> Daily Reports only (Reports > Projects, Sole Selling reports,
--                        Permissions / employee_projects, sales_reports, site_visits,
--                        visit_actions). Report data is not changed.
--   * lists_projects  -> the Lists page "Projects" (Hot & warm clients, Site Visits).
-- Adding a name in one never adds it to the other.
--
-- One time: every current projects row is copied into lists_projects with the SAME id
-- and exact name, so hot clients (list_project_id), Site Visits groups (sv_group_projects)
-- and visits (sv_visits.project_ids) keep pointing at the same projects, now in Lists.
-- Their links are moved from projects to lists_projects.
--
-- Run after the earlier files (schema ... admin_only_lists_sv.sql). Safe to re-run: the
-- copy only happens while the links still point at projects. Deletes nothing; unused
-- rows in projects are removed by split_projects_cleanup.sql (run separately).
-- ===========================================================================

create table if not exists lists_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  status text not null default 'Active' check (status in ('Active','Closed')),
  created_at timestamptz not null default now()
);
create unique index if not exists lists_projects_name_idx on lists_projects (lower(name));
alter table lists_projects enable row level security;
revoke all on lists_projects from anon, authenticated;

do $$
declare
  t text;
  c record;
  v_split boolean;
begin
  v_split := exists (select 1 from pg_constraint where contype = 'f' and confrelid = 'projects'::regclass
                     and conrelid in ('hot_clients'::regclass, 'sv_group_projects'::regclass));
  if v_split then
    insert into lists_projects (id, name, status, created_at)
    select id, name, status, created_at from projects
    on conflict do nothing;
    -- Links to the Daily Reports table go; links to lists_projects come below.
    for c in select conrelid::regclass::text as tbl, conname from pg_constraint
             where contype = 'f' and confrelid = 'projects'::regclass
               and conrelid in ('hot_clients'::regclass, 'sv_group_projects'::regclass) loop
      execute format('alter table %s drop constraint %I', c.tbl, c.conname);
    end loop;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'hot_clients'::regclass and contype = 'f' and confrelid = 'lists_projects'::regclass) then
    alter table hot_clients add constraint hot_clients_list_project_fkey foreign key (list_project_id) references lists_projects(id);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'sv_group_projects'::regclass and contype = 'f' and confrelid = 'lists_projects'::regclass) then
    alter table sv_group_projects add constraint sv_group_projects_list_project_fkey foreign key (list_project_id) references lists_projects(id) on delete cascade;
  end if;
end $$;

-- Functions that read Lists projects now read lists_projects.
create or replace function private.hc_project_name(p_id uuid, p_text text) returns text
language sql stable set search_path = public as $$
  select coalesce((select name from lists_projects where id = p_id), p_text, '')
$$;

create or replace function private.list_relink() returns void
language plpgsql volatile set search_path = public, private as $$
begin
  update employees e set department_id = li.id from list_items li
  where e.department_id is null and li.kind = 'department' and lower(li.name) = lower(private.list_norm(e.department));
  update employees e set designation_id = li.id from list_items li
  where e.designation_id is null and li.kind = 'designation' and lower(li.name) = lower(private.list_norm(e.designation));

  update hot_clients h set list_project_id = p.id, project_name = null from lists_projects p
  where h.list_project_id is null and h.project_name is not null and h.project_name not like 'Resale%'
    and lower(private.list_norm(p.name)) = lower(private.list_norm(h.project_name));

  update sv_group_projects gp set list_project_id = p.id, name = p.name from lists_projects p
  where gp.list_project_id is null and lower(private.list_norm(p.name)) = lower(private.list_norm(gp.name));
  delete from sv_group_projects a using sv_group_projects b
  where a.group_id = b.group_id and a.list_project_id = b.list_project_id and a.id > b.id;

  update sv_visits v set location_id = li.id, locality = null from list_items li
  where v.location_id is null and v.locality is not null and li.kind = 'location' and lower(li.name) = lower(private.list_norm(v.locality));
  update sv_visits v set source_id = li.id, source = null from list_items li
  where v.source_id is null and v.source is not null and li.kind = 'source' and lower(li.name) = lower(private.list_norm(v.source));
  update sv_visits v set type_id = li.id, visit_type = null from list_items li
  where v.type_id is null and v.visit_type is not null and li.kind = 'visit_type' and lower(li.name) = lower(private.list_norm(v.visit_type));
  update sv_visits v set
    project_ids = array(select distinct x from unnest(v.project_ids || array(
      select p.id from unnest(v.projects) t join lists_projects p on lower(private.list_norm(p.name)) = lower(private.list_norm(t)))) x),
    projects = array(select t from unnest(v.projects) t
      where not exists (select 1 from lists_projects p where lower(private.list_norm(p.name)) = lower(private.list_norm(t))))
  where cardinality(v.projects) > 0
    and exists (select 1 from unnest(v.projects) t join lists_projects p on lower(private.list_norm(p.name)) = lower(private.list_norm(t)));
end $$;

create or replace function private.list_used(p_kind text, p_id uuid) returns int
language plpgsql stable set search_path = public, private as $$
begin
  return case p_kind
    when 'project' then
        (select count(*) from hot_clients where list_project_id = p_id)
      + (select count(*) from sv_group_projects where list_project_id = p_id)
      + (select count(*) from sv_visits where p_id = any (project_ids))
    when 'location' then (select count(*) from sv_visits where location_id = p_id) + (select count(*) from lists_projects where location_id = p_id)
    when 'source' then (select count(*) from sv_visits where source_id = p_id)
    when 'visit_type' then (select count(*) from sv_visits where type_id = p_id)
    when 'department' then (select count(*) from employees where department_id = p_id)
    when 'designation' then (select count(*) from employees where designation_id = p_id)
  end;
end $$;

create or replace function public.lists_get(p_token text, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.lists_editor(p_token);
  perform private.list_kind_ok(p_kind);
  return jsonb_build_object(
    'items', coalesce(case when p_kind = 'project' then
        (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'active', p.status = 'Active', 'role', null,
           'used', private.list_used('project', p.id), 'locationId', p.location_id) order by lower(p.name)) from lists_projects p)
      else
        (select jsonb_agg(jsonb_build_object('id', li.id, 'name', li.name, 'active', li.active, 'role', li.role,
           'used', private.list_used(li.kind, li.id)) order by lower(li.name)) from list_items li where li.kind = p_kind)
      end, '[]'::jsonb),
    'unlinked', private.list_unlinked(p_kind));
end $$;

create or replace function public.list_save(p_token text, p_kind text, p_id uuid, p_name text) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_name text := private.list_norm(p_name);
  v_id uuid;
  v_old text;
begin
  perform private.lists_editor(p_token);
  perform private.list_kind_ok(p_kind);
  if v_name = '' then raise exception 'Enter the name.' using errcode = '22023'; end if;
  if length(v_name) > 120 then raise exception 'Keep the name under 120 characters.' using errcode = '22023'; end if;
  if p_kind = 'project' then
    if exists (select 1 from lists_projects where lower(private.list_norm(name)) = lower(v_name) and id is distinct from p_id) then
      raise exception '"%" is already in the list.', v_name using errcode = '23505';
    end if;
    if p_id is null then insert into lists_projects (name) values (v_name) returning id into v_id;
    else
      update lists_projects set name = v_name where id = p_id returning id into v_id;
      if v_id is null then raise exception 'Not found.' using errcode = 'P0002'; end if;
      update sv_group_projects set name = v_name where list_project_id = p_id;
    end if;
  else
    if exists (select 1 from list_items where kind = p_kind and lower(name) = lower(v_name) and id is distinct from p_id) then
      raise exception '"%" is already in the list.', v_name using errcode = '23505';
    end if;
    if p_id is null then insert into list_items (kind, name) values (p_kind, v_name) returning id into v_id;
    else
      select name into v_old from list_items where id = p_id and kind = p_kind;
      if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
      update list_items set name = v_name where id = p_id returning id into v_id;
      if p_kind = 'department' then
        update employees set department = v_name where department_id = p_id;
        update paid_leaves set departments = array_replace(departments, v_old, v_name) where v_old = any (departments);
      elsif p_kind = 'designation' then
        update employees set designation = v_name where designation_id = p_id;
      end if;
    end if;
  end if;
  perform private.list_relink();
  return v_id;
end $$;

create or replace function public.list_set_active(p_token text, p_kind text, p_id uuid, p_active boolean) returns void
language plpgsql volatile security definer set search_path = public, private as $$
begin
  perform private.lists_editor(p_token);
  perform private.list_kind_ok(p_kind);
  if p_kind = 'project' then
    update lists_projects set status = case when p_active then 'Active' else 'Closed' end where id = p_id;
  else
    update list_items set active = coalesce(p_active, true) where id = p_id and kind = p_kind;
  end if;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
end $$;

create or replace function public.list_merge(p_token text, p_kind text, p_from uuid, p_into uuid) returns int
language plpgsql volatile security definer set search_path = public, private as $$
declare
  n int;
  a list_items; b list_items;
  v_clash int;
begin
  perform private.lists_editor(p_token);
  perform private.list_kind_ok(p_kind);
  if p_from is null or p_into is null or p_from = p_into then raise exception 'Pick two different items.' using errcode = '22023'; end if;
  n := private.list_used(p_kind, p_from);
  if p_kind = 'project' then
    if (select count(*) from lists_projects where id in (p_from, p_into)) <> 2 then raise exception 'Not found.' using errcode = 'P0002'; end if;
    -- Lists projects only: Daily Reports projects are a separate table, never touched here.
    update hot_clients set list_project_id = p_into where list_project_id = p_from;
    insert into sv_group_projects (group_id, list_project_id, name)
    select distinct gp.group_id, p_into, (select name from lists_projects where id = p_into) from sv_group_projects gp
    where gp.list_project_id = p_from and not exists (select 1 from sv_group_projects o where o.group_id = gp.group_id and o.list_project_id = p_into);
    delete from sv_group_projects where list_project_id = p_from;
    update sv_visits set project_ids = array(select distinct case when x = p_from then p_into else x end from unnest(project_ids) x)
    where p_from = any (project_ids);
    delete from lists_projects where id = p_from;
  else
    select * into a from list_items where id = p_from and kind = p_kind;
    select * into b from list_items where id = p_into and kind = p_kind;
    if a.id is null or b.id is null then raise exception 'Not found.' using errcode = 'P0002'; end if;
    if a.role is not null and b.role is not null then
      raise exception 'Both "%" and "%" are built in; rename one instead.', a.name, b.name using errcode = '22023';
    end if;
    case p_kind
      when 'location' then
        update sv_visits set location_id = p_into where location_id = p_from;
        update lists_projects set location_id = p_into where location_id = p_from;
      when 'source' then update sv_visits set source_id = p_into where source_id = p_from;
      when 'visit_type' then update sv_visits set type_id = p_into where type_id = p_from;
      when 'department' then
        update employees set department_id = p_into where department_id = p_from;
        update paid_leaves set departments = array(select distinct case when x = a.name then b.name else x end from unnest(departments) x)
        where a.name = any (departments);
      when 'designation' then update employees set designation_id = p_into where designation_id = p_from;
    end case;
    delete from list_items where id = p_from;
    -- A built-in meaning (e.g. the Sales department) moves to the item that stays.
    if a.role is not null then update list_items set role = a.role where id = p_into; end if;
  end if;
  return n;
end $$;

create or replace function public.list_options(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.session_employee(p_token);
  return jsonb_build_object(
    'project', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', status = 'Active', 'role', null, 'locationId', location_id) order by lower(name)) from lists_projects), '[]'::jsonb),
    'location', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'location'), '[]'::jsonb),
    'source', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by created_at, lower(name)) from list_items where kind = 'source'), '[]'::jsonb),
    'visit_type', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by created_at, lower(name)) from list_items where kind = 'visit_type'), '[]'::jsonb),
    'department', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'department'), '[]'::jsonb),
    'designation', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'designation'), '[]'::jsonb));
end $$;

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

create or replace function public.hot_client_projects(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
begin
  if not private.hc_allowed(v_me) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by lower(name)) from lists_projects where status = 'Active'), '[]'::jsonb);
end $$;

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

create or replace function private.sv_group_json(g sv_groups) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'leaderId', g.leader_id,
    'leaderName', (select name from employees where id = g.leader_id),
    'allProjects', g.all_projects,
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

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hot_client_projects','list_merge','list_options','list_save','list_set_active','lists_get','sv_group_save','sv_visits_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

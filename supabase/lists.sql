-- ===========================================================================
-- Lists: the one place the panel's names come from.
--   Projects     -> the projects table (Sole Selling reports, Permissions, Hot & warm
--                   clients, Site Visits). Builder Data keeps its own projects (untouched).
--   Locations, Sources, Visit types, Departments, Designations -> list_items.
-- Records store ids, so a rename or merge shows everywhere at once. Departments and
-- visit types also carry a fixed "role" (sales, hr, first visit, ...) that logic uses,
-- so renaming "Sales" never breaks the leaderboard, permissions or the attendance order.
--
-- Run order: schema.sql, functions.sql, hot_clients.sql, leaderboard.sql,
-- site_visits_register.sql, then THIS file. Safe to re-run; no data is deleted
-- (a merge is the only thing that removes a Lists item, and only from the Lists page).
-- ===========================================================================

-- "  Amrut   Orchid " -> "Amrut Orchid"
create or replace function private.list_norm(t text) returns text
language sql immutable as $$ select regexp_replace(trim(coalesce(t, '')), '\s+', ' ', 'g') $$;

-- Lists ids <- names, wherever a record still has only the old text (case / spaces ignored).
-- Run by the migration below and after every add / rename, so adding a missing name fixes
-- the "not in Lists" records at once.
create or replace function private.list_relink() returns void
language plpgsql volatile set search_path = public, private as $$
begin
  update employees e set department_id = li.id from list_items li
  where e.department_id is null and li.kind = 'department' and lower(li.name) = lower(private.list_norm(e.department));
  update employees e set designation_id = li.id from list_items li
  where e.designation_id is null and li.kind = 'designation' and lower(li.name) = lower(private.list_norm(e.designation));

  update hot_clients h set list_project_id = p.id, project_name = null from projects p
  where h.list_project_id is null and h.project_name is not null and h.project_name not like 'Resale%'
    and lower(private.list_norm(p.name)) = lower(private.list_norm(h.project_name));

  update sv_group_projects gp set list_project_id = p.id, name = p.name from projects p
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
      select p.id from unnest(v.projects) t join projects p on lower(private.list_norm(p.name)) = lower(private.list_norm(t)))) x),
    projects = array(select t from unnest(v.projects) t
      where not exists (select 1 from projects p where lower(private.list_norm(p.name)) = lower(private.list_norm(t))))
  where cardinality(v.projects) > 0
    and exists (select 1 from unnest(v.projects) t join projects p on lower(private.list_norm(p.name)) = lower(private.list_norm(t)));
end $$;

-- Employees: the department / designation text always shows the Lists name.
create or replace function private.employees_list_sync() returns trigger
language plpgsql set search_path = public, private as $$
begin
  if new.department_id is null then
    new.department_id := (select id from list_items where kind = 'department' and lower(name) = lower(private.list_norm(new.department)));
  end if;
  if new.department_id is not null then
    new.department := (select name from list_items where id = new.department_id);
  end if;
  if new.designation_id is null and nullif(trim(coalesce(new.designation, '')), '') is not null then
    new.designation_id := (select id from list_items where kind = 'designation' and lower(name) = lower(private.list_norm(new.designation)));
  end if;
  if new.designation_id is not null then
    new.designation := (select name from list_items where id = new.designation_id);
  end if;
  return new;
end $$;
drop trigger if exists employees_list_sync on employees;
create trigger employees_list_sync before insert or update of department, department_id, designation, designation_id on employees
  for each row execute function private.employees_list_sync();

-- ===========================================================================
-- One-time migration (re-running adds nothing new and changes nothing already linked)
-- ===========================================================================
do $$
declare
  r record;
begin
  -- Sources and visit types: the old fixed values (only the first time).
  if not exists (select 1 from list_items where kind = 'source') then
    insert into list_items (kind, name)
    select 'source', x from unnest(array['Walk In','Facebook/Digital Marketing','Housing','99 Acres','Magicbricks','Paid Data',
                                         'Channel Partner','Reference','Call Received','Other Paid']) x;
  end if;
  for r in select * from (values ('First visit','first'), ('Revisit','revisit'), ('Closure meeting','closure'), ('Booking','booking'), ('Rent','rent')) t(name, role) loop
    if not exists (select 1 from list_items where kind = 'visit_type' and role = r.role) then
      update list_items set role = r.role where kind = 'visit_type' and lower(name) = lower(r.name) and role is null;
      if not found then insert into list_items (kind, name, role) values ('visit_type', r.name, r.role); end if;
    end if;
  end loop;

  -- Departments: the five fixed ones (with their role), then any other name employees use.
  for r in select * from (values ('Sales','sales'), ('Tech','tech'), ('HR','hr'), ('Admin','admin'), ('Management','management')) t(name, role) loop
    if not exists (select 1 from list_items where kind = 'department' and role = r.role) then
      update list_items set role = r.role where kind = 'department' and lower(name) = lower(r.name) and role is null;
      if not found then insert into list_items (kind, name, role) values ('department', r.name, r.role); end if;
    end if;
  end loop;
  insert into list_items (kind, name)
  select distinct on (lower(private.list_norm(department))) 'department', private.list_norm(department)
  from employees where department_id is null and private.list_norm(department) <> ''
    and not exists (select 1 from list_items li where li.kind = 'department' and lower(li.name) = lower(private.list_norm(department)))
  on conflict do nothing;
  insert into list_items (kind, name)
  select distinct on (lower(private.list_norm(designation))) 'designation', private.list_norm(designation)
  from employees where designation_id is null and private.list_norm(designation) <> ''
    and not exists (select 1 from list_items li where li.kind = 'designation' and lower(li.name) = lower(private.list_norm(designation)))
  on conflict do nothing;

  -- Projects: Sole Selling projects are already there. Add names used by hot clients
  -- (Builder Data ids turned into their name first) and by Site Visits groups.
  update hot_clients h set project_name = bp.name, project_id = null
  from builder_projects bp where h.list_project_id is null and h.project_id = bp.id;
  update hot_clients set project_id = null where project_id is not null;
  update sv_group_projects gp set name = bp.name
  from builder_projects bp where gp.list_project_id is null and gp.project_id = bp.id;
  insert into projects (name)
  select distinct on (lower(n)) n from (
    select private.list_norm(project_name) n from hot_clients
    where list_project_id is null and project_name is not null and project_name not like 'Resale%'
    union all
    select private.list_norm(name) from sv_group_projects where list_project_id is null) x
  where n <> '' and not exists (select 1 from projects p where lower(private.list_norm(p.name)) = lower(n))
  on conflict do nothing;

  -- Locations: names already used in Site Visits.
  insert into list_items (kind, name)
  select distinct on (lower(private.list_norm(locality))) 'location', private.list_norm(locality)
  from sv_visits where location_id is null and private.list_norm(locality) <> ''
    and not exists (select 1 from list_items li where li.kind = 'location' and lower(li.name) = lower(private.list_norm(locality)))
  on conflict do nothing;

  -- Point every record at its Lists id. Anything still unmatched keeps its text ("not in Lists").
  perform private.list_relink();
  update sv_visits set type_id = (select id from list_items where kind = 'visit_type' and role = 'first')
  where type_id is null and visit_type is null;
end $$;

-- ===========================================================================
-- Lists page (HR / Admin with the "Lists" switch)
-- ===========================================================================
create or replace function private.lists_editor(p_token text) returns employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not (private.is_manager(me) and coalesce((private.permissions_json(me) ->> 'lists')::boolean, false)) then
    raise exception 'Lists are for HR and Admin.' using errcode = '42501';
  end if;
  return me;
end $$;

create or replace function private.list_kind_ok(p_kind text) returns void
language plpgsql immutable as $$
begin
  if p_kind not in ('project','location','source','visit_type','department','designation') then
    raise exception 'Unknown list.' using errcode = '22023';
  end if;
end $$;

-- How many records use one item ("used in N records" = what a merge moves).
create or replace function private.list_used(p_kind text, p_id uuid) returns int
language plpgsql stable set search_path = public, private as $$
begin
  return case p_kind
    when 'project' then
        (select count(*) from sales_reports where project_id = p_id)
      + (select count(*) from employee_projects where project_id = p_id)
      + (select count(*) from site_visits where project_id = p_id)
      + (select count(*) from visit_actions where project_id = p_id)
      + (select count(*) from hot_clients where list_project_id = p_id)
      + (select count(*) from sv_group_projects where list_project_id = p_id)
      + (select count(*) from sv_visits where p_id = any (project_ids))
    when 'location' then (select count(*) from sv_visits where location_id = p_id)
    when 'source' then (select count(*) from sv_visits where source_id = p_id)
    when 'visit_type' then (select count(*) from sv_visits where type_id = p_id)
    when 'department' then (select count(*) from employees where department_id = p_id)
    when 'designation' then (select count(*) from employees where designation_id = p_id)
  end;
end $$;

-- Old text still used by records but not in the list yet (to add or fix).
create or replace function private.list_unlinked(p_kind text) returns jsonb
language plpgsql stable set search_path = public, private as $$
begin
  return coalesce((select jsonb_agg(jsonb_build_object('name', n, 'used', c) order by lower(n)) from (
    select min(n) n, count(*) c from (
      select private.list_norm(x) n from (
        select project_name x from hot_clients where p_kind = 'project' and list_project_id is null and project_name is not null and project_name not like 'Resale%'
        union all select unnest(projects) from sv_visits where p_kind = 'project'
        union all select locality from sv_visits where p_kind = 'location' and location_id is null and locality is not null
        union all select source from sv_visits where p_kind = 'source' and source_id is null and source is not null
        union all select visit_type from sv_visits where p_kind = 'visit_type' and type_id is null and visit_type is not null
        union all select department from employees where p_kind = 'department' and department_id is null
        union all select designation from employees where p_kind = 'designation' and designation_id is null and nullif(trim(designation), '') is not null
      ) a) b where n <> '' group by lower(n)) c), '[]'::jsonb);
end $$;

create or replace function public.lists_get(p_token text, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.lists_editor(p_token);
  perform private.list_kind_ok(p_kind);
  return jsonb_build_object(
    'items', coalesce(case when p_kind = 'project' then
        (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'active', p.status = 'Active', 'role', null,
           'used', private.list_used('project', p.id)) order by lower(p.name)) from projects p)
      else
        (select jsonb_agg(jsonb_build_object('id', li.id, 'name', li.name, 'active', li.active, 'role', li.role,
           'used', private.list_used(li.kind, li.id)) order by lower(li.name)) from list_items li where li.kind = p_kind)
      end, '[]'::jsonb),
    'unlinked', private.list_unlinked(p_kind));
end $$;

-- Add (p_id null) or rename. Returns the item id.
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
    if exists (select 1 from projects where lower(private.list_norm(name)) = lower(v_name) and id is distinct from p_id) then
      raise exception '"%" is already in the list.', v_name using errcode = '23505';
    end if;
    if p_id is null then insert into projects (name) values (v_name) returning id into v_id;
    else
      update projects set name = v_name where id = p_id returning id into v_id;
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
    update projects set status = case when p_active then 'Active' else 'Closed' end where id = p_id;
  else
    update list_items set active = coalesce(p_active, true) where id = p_id and kind = p_kind;
  end if;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
end $$;

-- Merge A into B: every record using A now uses B, then A is removed. Returns how many records moved.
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
    if (select count(*) from projects where id in (p_from, p_into)) <> 2 then raise exception 'Not found.' using errcode = 'P0002'; end if;
    -- One live report per person, day and project: both on the same day can't become one.
    select count(*) into v_clash from sales_reports x join sales_reports y
      on y.employee_id = x.employee_id and y.report_date = x.report_date and y.report_type = x.report_type
     and y.project_id = p_into and y.deleted_at is null
    where x.project_id = p_from and x.deleted_at is null;
    if v_clash > 0 then
      raise exception 'Can''t merge: % report(s) were filed for both projects on the same day. Delete one of each pair first.', v_clash using errcode = '23505';
    end if;
    update sales_reports set project_id = p_into where project_id = p_from;
    update site_visits set project_id = p_into where project_id = p_from;
    update visit_actions set project_id = p_into where project_id = p_from;
    insert into employee_projects (employee_id, project_id) select employee_id, p_into from employee_projects where project_id = p_from on conflict do nothing;
    delete from employee_projects where project_id = p_from;
    update hot_clients set list_project_id = p_into where list_project_id = p_from;
    insert into sv_group_projects (group_id, list_project_id, name)
    select distinct gp.group_id, p_into, (select name from projects where id = p_into) from sv_group_projects gp
    where gp.list_project_id = p_from and not exists (select 1 from sv_group_projects o where o.group_id = gp.group_id and o.list_project_id = p_into);
    delete from sv_group_projects where list_project_id = p_from;
    update sv_visits set project_ids = array(select distinct case when x = p_from then p_into else x end from unnest(project_ids) x)
    where p_from = any (project_ids);
    delete from projects where id = p_from;
  else
    select * into a from list_items where id = p_from and kind = p_kind;
    select * into b from list_items where id = p_into and kind = p_kind;
    if a.id is null or b.id is null then raise exception 'Not found.' using errcode = 'P0002'; end if;
    if a.role is not null and b.role is not null then
      raise exception 'Both "%" and "%" are built in; rename one instead.', a.name, b.name using errcode = '22023';
    end if;
    case p_kind
      when 'location' then update sv_visits set location_id = p_into where location_id = p_from;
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

-- Pickers anywhere in the panel (any signed-in person; names only, nothing sensitive).
-- Inactive items are included with active=false so an old record still shows its value;
-- the pickers only offer active ones.
create or replace function public.list_options(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.session_employee(p_token);
  return jsonb_build_object(
    'project', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', status = 'Active', 'role', null) order by lower(name)) from projects), '[]'::jsonb),
    'location', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'location'), '[]'::jsonb),
    'source', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by created_at, lower(name)) from list_items where kind = 'source'), '[]'::jsonb),
    'visit_type', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by created_at, lower(name)) from list_items where kind = 'visit_type'), '[]'::jsonb),
    'department', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'department'), '[]'::jsonb),
    'designation', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'role', role) order by lower(name)) from list_items where kind = 'designation'), '[]'::jsonb));
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('lists_get','list_save','list_set_active','list_merge','list_options')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

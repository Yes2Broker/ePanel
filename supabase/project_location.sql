-- ===========================================================================
-- Project -> Location (Site Visits): each Lists project can have a usual Location.
-- Visits fill Location from the picked project (first one) unless it was changed by
-- hand; bulk upload fills a blank Location the same way. Admin sets it on Lists > Projects.
-- Run after split_projects.sql. Safe to re-run; deletes nothing.
-- ===========================================================================

alter table lists_projects add column if not exists location_id uuid references list_items(id);

-- Only a Location item can be a project's location.
create or replace function private.lists_project_location_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.location_id is not null and not exists (select 1 from list_items where id = new.location_id and kind = 'location') then
    raise exception 'Pick a Location from Lists.' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists lists_project_location_check on lists_projects;
create trigger lists_project_location_check before insert or update of location_id on lists_projects
  for each row execute function private.lists_project_location_check();

-- Admin (Lists page): set or clear a project's Location.
create or replace function public.list_project_set_location(p_token text, p_id uuid, p_location uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
begin
  perform private.lists_editor(p_token);
  update lists_projects set location_id = p_location where id = p_id;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
end $$;

-- Lists functions now also return / count / merge the project's Location.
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

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('list_project_set_location','lists_get','list_merge','list_options')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

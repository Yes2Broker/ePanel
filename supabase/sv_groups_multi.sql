-- ===========================================================================
-- Site Visits groups: many-to-many. Run AFTER site_visits_register.sql and lists.sql.
-- Safe to re-run; deletes no data. Daily Reports / Leaderboard are not touched.
--   * The same employee can be in many groups (a leader of one can be a member of another).
--   * sv_groups.all_projects = true: the group covers every ACTIVE project in Lists,
--     including ones added later (resolved when read; its sv_group_projects rows are ignored).
--   * A leader adds visits only in the groups they lead; elsewhere they only see the
--     visits they did themselves (phones masked as before). HR / Admin unchanged.
-- ===========================================================================

drop index if exists sv_group_members_one_idx;
alter table sv_groups add column if not exists all_projects boolean not null default false;

-- Groups I'm in (as member or leader).
create or replace function private.sv_my_groups(p_emp text) returns uuid[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(distinct g), '{}') from (
    select group_id g from sv_group_members where employee_id = p_emp
    union select id from sv_groups where leader_id = p_emp) x
$$;

-- Kept for anything that still asks for "my group": the first one.
create or replace function private.sv_my_group(p_emp text) returns uuid
language sql stable set search_path = public, private as $$
  select (private.sv_my_groups(p_emp))[1]
$$;

create or replace function private.sv_group_json(g sv_groups) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'leaderId', g.leader_id,
    'leaderName', (select name from employees where id = g.leader_id),
    'allProjects', g.all_projects,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.id = g.leader_id desc, e.name)
                          from sv_group_members m join employees e on e.id = m.employee_id where m.group_id = g.id and e.status = 'Active'), '[]'::jsonb),
    'projects', case when g.all_projects then
        coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by lower(p.name)) from projects p where p.status = 'Active'), '[]'::jsonb)
      else
        coalesce((select jsonb_agg(jsonb_build_object('id', gp.list_project_id, 'name', coalesce(p.name, gp.name)) order by gp.id)
                  from sv_group_projects gp left join projects p on p.id = gp.list_project_id where gp.group_id = g.id), '[]'::jsonb)
      end)
$$;

create or replace function public.sv_meta(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(me);
  v_groups uuid[] := private.sv_my_groups(me.id);
  v_lead uuid[] := coalesce((select array_agg(id order by name) from sv_groups where leader_id = me.id), '{}');
begin
  if not v_mgr and cardinality(v_groups) = 0 then raise exception 'Site Visits are for group members, HR and Admin.' using errcode = '42501'; end if;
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

-- Groups (HR / Admin): add or edit. p: {id?, name, leaderId, memberIds[], allProjects, projects: [{id?, name}]}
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
  if not private.is_manager(me) then raise exception 'Only HR or Admin can manage groups.' using errcode = '42501'; end if;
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
      select id, name into v_pid, v_pname from projects
      where id::text = nullif(pr ->> 'id', '') or lower(name) = lower(trim(coalesce(pr ->> 'name', '')))
      order by (id::text = nullif(pr ->> 'id', '')) desc nulls last limit 1;
      if v_pid is null then raise exception 'Pick the group''s projects from Lists (%).', pr ->> 'name' using errcode = '22023'; end if;
      continue when exists (select 1 from sv_group_projects where group_id = v_id and list_project_id = v_pid);
      insert into sv_group_projects (group_id, list_project_id, name) values (v_id, v_pid, v_pname);
    end loop;
  end if;
  return v_id;
end $$;

-- Visits I may see: HR/Admin all; a leader every visit of the groups they lead; anyone the visits they did.
create or replace function public.sv_visits_list(p_token text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(me);
  v_lead uuid[] := coalesce((select array_agg(id) from sv_groups where leader_id = me.id), '{}');
begin
  if not v_mgr and cardinality(private.sv_my_groups(me.id)) = 0 then
    raise exception 'Site Visits are for group members, HR and Admin.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(private.sv_row(me, v) order by v.visit_date desc, v.created_at desc)
    from sv_visits v
    where v.visit_date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')
      and (v_mgr or v.group_id = any (v_lead) or v.done_by_id = me.id)), '[]'::jsonb);
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('sv_meta','sv_group_save','sv_visits_list')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- "Visit done by" is always a real, active member of the visit's group (no "Other"
-- names any more). Old "Other" visits stay as they are until someone edits them.
-- Inactive people drop out of the group lists (and so out of the pickers).
-- ---------------------------------------------------------------------------
create or replace function private.sv_visit_by_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.done_by_id is not distinct from old.done_by_id and new.done_by_name is not distinct from old.done_by_name then
    return new;
  end if;
  if new.done_by_id is null
     or not exists (select 1 from employees e where e.id = new.done_by_id and e.status = 'Active')
     or not exists (select 1 from sv_group_members m where m.group_id = new.group_id and m.employee_id = new.done_by_id) then
    raise exception '% : choose who did the visit from the group''s active members.', new.customer_name using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists sv_visit_by_check on sv_visits;
create trigger sv_visit_by_check before insert or update of done_by_id, done_by_name on sv_visits
  for each row execute function private.sv_visit_by_check();

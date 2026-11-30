-- ===========================================================================
-- Site Visits register (visit groups + every customer site visit).
-- COMPLETELY SEPARATE from Daily Reports: its own sv_* tables and functions;
-- nothing here reads or changes sales_reports / site_visits / report totals.
-- Run AFTER functions.sql and builder.sql. Safe to re-run.
--
-- Who does what (checked in every function below, with the session token):
--   * HR / Admin: see everything, add / edit / delete any visit, manage groups.
--   * A group's LEADER: add / edit / delete visits for anyone in their group.
--   * Other members: see only the visits they did (read-only).
-- Phone numbers: shown to HR / Admin, the visit's group leader and the member
-- who did it; everyone else gets "98XXXXXX10".
-- ===========================================================================

create table if not exists sv_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  leader_id text not null references employees(id) on update cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists sv_groups_name_idx on sv_groups (lower(name));

-- One group per employee (the leader is a member too).
create table if not exists sv_group_members (
  group_id uuid not null references sv_groups(id) on delete cascade,
  employee_id text not null references employees(id) on update cascade on delete cascade,
  primary key (group_id, employee_id)
);
create unique index if not exists sv_group_members_one_idx on sv_group_members (employee_id);

create table if not exists sv_group_projects (
  id bigint generated always as identity primary key,
  group_id uuid not null references sv_groups(id) on delete cascade,
  project_id uuid references builder_projects(id) on delete set null,
  name text not null check (length(trim(name)) > 0)
);

create table if not exists sv_visits (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references sv_groups(id) on delete set null,
  group_name text not null,                       -- kept if the group is deleted later
  visit_date date not null,
  done_by_id text references employees(id) on update cascade on delete set null,
  done_by_name text not null,                     -- the member's name, or the "Other" name
  customer_name text not null check (length(trim(customer_name)) > 0),
  mobile text not null check (mobile ~ '^[0-9]{10}$'),
  locality text,
  projects text[] not null default '{}',
  source text check (source in ('Walk In','Facebook/Digital Marketing','Housing','99 Acres','Magicbricks','Paid Data','Channel Partner','Reference','Call Received','Other Paid')),
  visit_type text not null default 'First visit' check (visit_type in ('First visit','Revisit','Closure meeting','Booking','Rent')),
  remarks text,
  created_by text references employees(id) on update cascade,
  created_at timestamptz not null default now(),
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz
);
create index if not exists sv_visits_date_idx on sv_visits (visit_date desc);
create index if not exists sv_visits_mobile_idx on sv_visits (mobile);
create index if not exists sv_visits_group_idx on sv_visits (group_id, visit_date desc);

alter table sv_groups enable row level security;
alter table sv_group_members enable row level security;
alter table sv_group_projects enable row level security;
alter table sv_visits enable row level security;
revoke all on sv_groups, sv_group_members, sv_group_projects, sv_visits from anon, authenticated;

-- Starting groups (only if missing; edit them on the Groups tab later). Matched by name.
do $$
declare
  g record;
  v_leader text;
  v_id uuid;
  m text;
begin
  for g in select * from (values
    ('Yes2Broker', 'Richa Patel', array[]::text[]),
    ('Nandanvan By Jay Pandya', 'Vaibhavi Rawal', array[]::text[]),
    ('Vrundavan Skyview', 'Pavan Gelotar', array['Het Sevara']),
    ('Amrut Orchid', 'Pratik Jethva', array[]::text[])) x(name, leader, members) loop
    continue when exists (select 1 from sv_groups where lower(name) = lower(g.name));
    select id into v_leader from employees where lower(name) = lower(g.leader) order by status = 'Active' desc limit 1;
    continue when v_leader is null;
    insert into sv_groups (name, leader_id) values (g.name, v_leader) returning id into v_id;
    insert into sv_group_members (group_id, employee_id) values (v_id, v_leader) on conflict do nothing;
    foreach m in array g.members loop
      insert into sv_group_members (group_id, employee_id)
      select v_id, id from employees where lower(name) = lower(m) order by status = 'Active' desc limit 1
      on conflict do nothing;
    end loop;
    insert into sv_group_projects (group_id, project_id, name)
    select v_id, bp.id, bp.name from builder_projects bp where lower(bp.name) = lower(g.name) limit 1;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.sv_my_group(p_emp text) returns uuid
language sql stable set search_path = public as $$
  select group_id from sv_group_members where employee_id = p_emp limit 1
$$;

create or replace function private.sv_is_leader(p_emp text, p_group uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from sv_groups where id = p_group and leader_id = p_emp)
$$;

-- "9812345610" → "98XXXXXX10"
create or replace function private.sv_mask(p text) returns text
language sql immutable as $$ select substr(p, 1, 2) || 'XXXXXX' || substr(p, 9, 2) $$;

create or replace function private.sv_phone_visible(me employees, v sv_visits) returns boolean
language sql stable set search_path = public, private as $$
  select private.is_manager(me) or v.done_by_id = me.id or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))
$$;

create or replace function private.sv_row(me employees, v sv_visits) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', v.id, 'groupId', v.group_id, 'group', v.group_name, 'date', v.visit_date,
    'doneById', v.done_by_id, 'doneBy', v.done_by_name, 'customer', v.customer_name,
    'mobile', case when private.sv_phone_visible(me, v) then v.mobile else private.sv_mask(v.mobile) end,
    'phoneVisible', private.sv_phone_visible(me, v),
    'locality', coalesce(v.locality, ''), 'projects', to_jsonb(v.projects), 'source', coalesce(v.source, ''),
    'type', v.visit_type, 'remarks', coalesce(v.remarks, ''),
    'canEdit', private.is_manager(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id)))
$$;

create or replace function private.sv_group_json(g sv_groups) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'leaderId', g.leader_id,
    'leaderName', (select name from employees where id = g.leader_id),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.id = g.leader_id desc, e.name)
                          from sv_group_members m join employees e on e.id = m.employee_id where m.group_id = g.id), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', p.project_id, 'name', coalesce(bp.name, p.name)) order by p.id)
                           from sv_group_projects p left join builder_projects bp on bp.id = p.project_id where p.group_id = g.id), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------
-- Public functions
-- ---------------------------------------------------------------------------
-- Everything the page needs: who I am here, groups I may see, lists for the pickers.
create or replace function public.sv_meta(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(me);
  v_group uuid := private.sv_my_group(me.id);
begin
  if not v_mgr and v_group is null then raise exception 'Site Visits are for group members, HR and Admin.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'manager', v_mgr,
    'myGroupId', v_group,
    'leaderOf', (select id from sv_groups where leader_id = me.id limit 1),
    'groups', coalesce((select jsonb_agg(private.sv_group_json(g) order by g.name) from sv_groups g
                        where v_mgr or g.id = v_group), '[]'::jsonb),
    'localities', coalesce((select jsonb_agg(distinct name order by name) from localities), '[]'::jsonb),
    'builderProjects', coalesce((select jsonb_agg(distinct name order by name) from builder_projects), '[]'::jsonb),
    'employees', case when v_mgr then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name,
                        'groupId', (select group_id from sv_group_members m where m.employee_id = e.id)) order by e.name)
                        from employees e where e.status = 'Active'), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- Groups (HR / Admin): add or edit. p: {id?, name, leaderId, memberIds[], projects: [{id?, name}]}
create or replace function public.sv_group_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_leader text := nullif(p ->> 'leaderId', '');
  v_members text[] := array(select distinct x from jsonb_array_elements_text(coalesce(p -> 'memberIds', '[]'::jsonb)) x);
  v_clash record;
  pr jsonb;
  v_pname text; v_pid uuid; v_bpname text;
begin
  if not private.is_manager(me) then raise exception 'Only HR or Admin can manage groups.' using errcode = '42501'; end if;
  if v_name = '' then raise exception 'Enter the group name.' using errcode = '22023'; end if;
  if v_leader is null or not exists (select 1 from employees where id = v_leader) then raise exception 'Choose the group leader.' using errcode = '22023'; end if;
  if not (v_leader = any (v_members)) then v_members := v_members || v_leader; end if;
  if exists (select 1 from sv_groups where lower(name) = lower(v_name) and id is distinct from v_id) then
    raise exception 'A group called % already exists.', v_name using errcode = '23505';
  end if;
  -- One group per employee.
  select e.name as emp, g.name as grp into v_clash from sv_group_members m join employees e on e.id = m.employee_id join sv_groups g on g.id = m.group_id
  where m.employee_id = any (v_members) and m.group_id is distinct from v_id limit 1;
  if found then raise exception '% is already in the group %.', v_clash.emp, v_clash.grp using errcode = '23505'; end if;

  if v_id is null then
    insert into sv_groups (name, leader_id) values (v_name, v_leader) returning id into v_id;
  else
    update sv_groups set name = v_name, leader_id = v_leader where id = v_id;
    if not found then raise exception 'Group not found.' using errcode = 'P0002'; end if;
    update sv_visits set group_name = v_name where group_id = v_id;
  end if;
  delete from sv_group_members where group_id = v_id and not (employee_id = any (v_members));
  insert into sv_group_members (group_id, employee_id) select v_id, x from unnest(v_members) x on conflict do nothing;
  delete from sv_group_projects where group_id = v_id;
  for pr in select * from jsonb_array_elements(coalesce(p -> 'projects', '[]'::jsonb)) loop
    v_pname := trim(coalesce(pr ->> 'name', ''));
    continue when v_pname = '';
    -- A Builder Data project (by id or exact name) is linked; anything else is kept as typed.
    v_pid := null; v_bpname := null;
    select id, name into v_pid, v_bpname from builder_projects
    where id = nullif(pr ->> 'id', '')::uuid or lower(name) = lower(v_pname)
    order by (id = nullif(pr ->> 'id', '')::uuid) desc nulls last limit 1;
    insert into sv_group_projects (group_id, project_id, name) values (v_id, v_pid, coalesce(v_bpname, v_pname));
  end loop;
  return v_id;
end $$;

create or replace function public.sv_group_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
begin
  if not private.is_manager(private.session_employee(p_token)) then raise exception 'Only HR or Admin can manage groups.' using errcode = '42501'; end if;
  delete from sv_groups where id = p_id;   -- its visits stay (group name kept on each visit)
end $$;

-- Visits I may see in a date range: HR/Admin all; a leader their group's; others only the ones they did.
create or replace function public.sv_visits_list(p_token text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(me);
  v_lead uuid := (select id from sv_groups where leader_id = me.id limit 1);
begin
  if not v_mgr and private.sv_my_group(me.id) is null then raise exception 'Site Visits are for group members, HR and Admin.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(private.sv_row(me, v) order by v.visit_date desc, v.created_at desc)
    from sv_visits v
    where v.visit_date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')
      and (v_mgr or (v_lead is not null and v.group_id = v_lead) or v.done_by_id = me.id)), '[]'::jsonb);
end $$;

-- Every visit of one customer (by mobile), for anyone who can see at least one of them.
-- Phone numbers stay masked where the viewer may not see them.
create or replace function public.sv_history(p_token text, p_visit uuid) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v sv_visits;
begin
  select * into v from sv_visits where id = p_visit;
  if not found or not (private.is_manager(me) or v.done_by_id = me.id or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))) then
    raise exception 'Visit not found.' using errcode = 'P0002';
  end if;
  return coalesce((select jsonb_agg(private.sv_row(me, h) order by h.visit_date desc, h.created_at desc)
                   from sv_visits h where h.mobile = v.mobile), '[]'::jsonb);
end $$;

-- For the add / upload screens (leaders, HR, Admin): earlier visits of these mobiles
-- (last visit + every date / projects, to spot revisits and exact duplicates).
create or replace function public.sv_lookup(p_token text, p_mobiles text[]) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.is_manager(me) and not exists (select 1 from sv_groups where leader_id = me.id) then
    raise exception 'Only group leaders, HR and Admin add visits.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(m, jsonb_build_object(
      'last', (select jsonb_build_object('id', v.id, 'date', v.visit_date, 'doneBy', v.done_by_name, 'group', v.group_name)
               from sv_visits v where v.mobile = m order by v.visit_date desc, v.created_at desc limit 1),
      'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'date', v.visit_date, 'projects', to_jsonb(v.projects)))
                          from sv_visits v where v.mobile = m), '[]'::jsonb)))
    from unnest(p_mobiles) m where exists (select 1 from sv_visits v where v.mobile = m)), '{}'::jsonb);
end $$;

-- Add / edit visits for one group (its leader, HR or Admin). p_bulk: uploaded rows
-- (any past date); otherwise this month up to today.
-- Row: {id?, date, doneById?, doneByName, customer, mobile, locality, projects[], source, type, remarks}
create or replace function public.sv_visits_save(p_token text, p_group uuid, p_rows jsonb, p_bulk boolean) returns int
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  g sv_groups;
  r jsonb;
  n int := 0;
  i int := 0;
  v_id uuid; v_date date; v_mobile text; v_by text; v_byname text; v_src text; v_type text; v_cust text;
  v_today date := private.today();
  v_old sv_visits;
begin
  select * into g from sv_groups where id = p_group;
  if not found then raise exception 'Choose a group.' using errcode = '22023'; end if;
  if not (private.is_manager(me) or g.leader_id = me.id) then
    raise exception 'Only the group leader, HR or Admin can add or change visits.' using errcode = '42501';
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
    v_src := nullif(trim(coalesce(r ->> 'source', '')), '');
    v_type := coalesce(nullif(trim(coalesce(r ->> 'type', '')), ''), 'First visit');
    if v_id is null then
      insert into sv_visits (group_id, group_name, visit_date, done_by_id, done_by_name, customer_name, mobile, locality, projects, source, visit_type, remarks, created_by)
      values (g.id, g.name, v_date, v_by, v_byname, v_cust, v_mobile, nullif(trim(coalesce(r ->> 'locality', '')), ''),
              array(select trim(x) from jsonb_array_elements_text(coalesce(r -> 'projects', '[]'::jsonb)) x where trim(x) <> ''),
              v_src, v_type, nullif(trim(coalesce(r ->> 'remarks', '')), ''), me.id);
    else
      select * into v_old from sv_visits where id = v_id;
      if not found or not (private.is_manager(me) or v_old.group_id = g.id) then raise exception 'Visit not found.' using errcode = 'P0002'; end if;
      update sv_visits set visit_date = v_date, done_by_id = v_by, done_by_name = v_byname, customer_name = v_cust, mobile = v_mobile,
        locality = nullif(trim(coalesce(r ->> 'locality', '')), ''),
        projects = array(select trim(x) from jsonb_array_elements_text(coalesce(r -> 'projects', '[]'::jsonb)) x where trim(x) <> ''),
        source = v_src, visit_type = v_type, remarks = nullif(trim(coalesce(r ->> 'remarks', '')), ''), updated_by = me.id, updated_at = now()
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
  if not (private.is_manager(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id))) then
    raise exception 'Only the group leader, HR or Admin can delete visits.' using errcode = '42501';
  end if;
  delete from sv_visits where id = p_id;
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

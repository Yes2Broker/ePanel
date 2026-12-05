-- ===========================================================================
-- Closures + the "Others" rule. Daily Reports are not touched.
--
-- A) "Others": wherever a visit's / closure's employee is shown, an Inactive employee
--    (or none) shows as "Others"; re-activated, the real name is back. The real employee
--    id always stays in the data. Old imported visits (sv_visits.imported = true) may have
--    no employee ("Others") and skip the kilometres rule; new visits keep the
--    members-only rule.
-- B) Closures: a register of closed deals, with "Closures - view" and "Closures - add/edit"
--    permissions (Admin always both, HR always view), enforced in these functions.
--
-- Run after travel_allowance.sql (re-run this file after re-running any older Site Visits
-- or permissions file). Safe to re-run; deletes nothing.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- A) "Others"
-- ---------------------------------------------------------------------------
-- The name to show for an employee on a visit / closure: their current name while Active,
-- "Others" when Inactive or when there is no employee.
create or replace function private.person_label(p_id text, p_name text) returns text
language sql stable set search_path = public as $$
  select case when p_id is null then 'Others'
              else coalesce((select case when e.status = 'Active' then e.name else 'Others' end from employees e where e.id = p_id), 'Others') end
$$;

alter table sv_visits add column if not exists imported boolean not null default false;
-- No employee only on imported rows, named "Others" (NOT VALID: rows saved before this rule are not re-checked).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sv_visits_others_check') then
    alter table sv_visits add constraint sv_visits_others_check
      check (done_by_id is not null or (imported and done_by_name = 'Others')) not valid;
  end if;
end $$;

create or replace function private.sv_visit_by_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.done_by_id is not distinct from old.done_by_id and new.done_by_name is not distinct from old.done_by_name then
    return new;
  end if;
  -- Imported old visits: no employee ("Others") or any employee, even an inactive one.
  if coalesce(new.imported, false) then
    if new.done_by_id is null and new.done_by_name = 'Others' then return new; end if;
    if new.done_by_id is not null and exists (select 1 from employees where id = new.done_by_id) then return new; end if;
    raise exception '% : an imported visit needs an employee, or "Others".', new.customer_name using errcode = '22023';
  end if;
  if new.done_by_id is null
     or not exists (select 1 from employees e where e.id = new.done_by_id and e.status = 'Active')
     or not exists (select 1 from sv_group_members m where m.group_id = new.group_id and m.employee_id = new.done_by_id) then
    raise exception '% : choose who did the visit from the group''s active members.', new.customer_name using errcode = '22023';
  end if;
  return new;
end $$;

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
    'canEdit', private.sv_admin(me) or (v.group_id is not null and private.sv_is_leader(me.id, v.group_id)))
$$;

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
      'last', (select jsonb_build_object('id', v.id, 'date', v.visit_date, 'doneBy', private.person_label(v.done_by_id, v.done_by_name), 'group', v.group_name)
               from sv_visits v where v.mobile = m order by v.visit_date desc, v.created_at desc limit 1),
      'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'date', v.visit_date, 'projectIds', to_jsonb(v.project_ids)))
                          from sv_visits v where v.mobile = m), '[]'::jsonb)))
    from unnest(p_mobiles) m where exists (select 1 from sv_visits v where v.mobile = m)), '{}'::jsonb);
end $$;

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
        'id', v.id, 'date', v.visit_date, 'employeeId', v.done_by_id, 'employee', private.person_label(v.done_by_id, v.done_by_name), 'group', v.group_name,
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

-- ---------------------------------------------------------------------------
-- Permissions: "Closures - view" and "Closures - add/edit"
-- ---------------------------------------------------------------------------
create or replace function private.modules() returns text[]
language sql immutable as $$
  select array['attendance','tasks','normalReport','soleSelling','builderData','builderManage','analytics','leave','assist','leaderboard','lists','closuresView','closuresEdit']
$$;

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
    -- Closures (closures.sql): view for HR / Admin, add / edit for Admin; others when switched on.
    when 'closuresView' then e.role in ('HR','Admin')
    when 'closuresEdit' then e.role = 'Admin'
    else false
  end
$$;

create or replace function private.permissions_json(e public.employees) returns jsonb
language sql stable set search_path = public, private as $$
  -- Analytics and Lists are for Admins only, whatever is saved. Closures: Admin always both,
  -- HR always view; add / edit includes view.
  select j || jsonb_build_object(
      'closuresView', coalesce((j ->> 'closuresView')::boolean, false) or coalesce((j ->> 'closuresEdit')::boolean, false) or e.role in ('HR','Admin'),
      'closuresEdit', coalesce((j ->> 'closuresEdit')::boolean, false) or e.role = 'Admin')
  from (
    select jsonb_object_agg(m.module, coalesce(p.enabled, private.default_permission(e, m.module))
                                      and (m.module <> 'analytics' or e.role = 'Admin')
                                      and (m.module <> 'lists' or e.role = 'Admin'))
           || jsonb_build_object('siteVisits', private.sv_access(e)) as j
    from unnest(private.modules()) as m(module)
    left join employee_permissions p on p.employee_id = e.id and p.module = m.module) x
$$;

-- ---------------------------------------------------------------------------
-- B) Closures
-- ---------------------------------------------------------------------------
create table if not exists closures (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text,
  isd text not null default '91' check (isd ~ '^[0-9]{1,4}$'),
  mobile text not null check (mobile ~ '^[0-9]{10}$'),
  email text,
  project_id uuid references lists_projects(id),
  project_text text,
  property_for text not null default 'Buy' check (property_for in ('Buy','Rent')),
  property text,
  property_type text,
  location_id uuid references list_items(id),
  closure_date date not null,
  source_id uuid references list_items(id),
  owner_id text references employees(id) on update cascade,
  owner_name text,
  created_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  next_reminder_date date,
  last_visit_date date,
  visited_projects_text text,
  visit_count int not null default 0 check (visit_count >= 0),
  site_visit_done boolean not null default false,
  call_count int not null default 0 check (call_count >= 0),
  remarks text,
  imported boolean not null default false,
  created_by text references employees(id) on update cascade,
  created_at timestamptz not null default now(),
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz
);
create index if not exists closures_date_idx on closures (closure_date desc);
create index if not exists closures_owner_idx on closures (owner_id);
alter table closures enable row level security;
revoke all on closures from anon, authenticated;

create or replace function private.closures_can(me employees, p_what text) returns boolean
language sql stable set search_path = public, private as $$
  select coalesce((private.permissions_json(me) ->> case when p_what = 'edit' then 'closuresEdit' else 'closuresView' end)::boolean, false)
$$;

create or replace function private.closure_json(c closures) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', c.id, 'firstName', c.first_name, 'lastName', coalesce(c.last_name, ''), 'isd', c.isd, 'mobile', c.mobile, 'email', coalesce(c.email, ''),
    'projectId', c.project_id, 'projectText', coalesce(c.project_text, ''),
    'project', coalesce((select name from lists_projects where id = c.project_id), c.project_text, ''),
    'propertyFor', c.property_for, 'property', coalesce(c.property, ''), 'propertyType', coalesce(c.property_type, ''),
    'locationId', c.location_id, 'location', coalesce((select name from list_items where id = c.location_id), ''),
    'closureDate', c.closure_date, 'sourceId', c.source_id, 'source', coalesce((select name from list_items where id = c.source_id), ''),
    'ownerId', c.owner_id, 'owner', private.person_label(c.owner_id, c.owner_name),
    'createdDate', c.created_date, 'nextReminderDate', c.next_reminder_date, 'lastVisitDate', c.last_visit_date,
    'visitedProjectsText', coalesce(c.visited_projects_text, ''), 'visitCount', c.visit_count, 'siteVisitDone', c.site_visit_done,
    'callCount', c.call_count, 'remarks', coalesce(c.remarks, ''), 'imported', c.imported)
$$;

-- Closures in a date range (closure date), with who may add / edit and the owners to pick from.
create or replace function public.closures_list(p_token text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_edit boolean;
begin
  if not private.closures_can(me, 'view') then raise exception 'Closures aren''t turned on for you.' using errcode = '42501'; end if;
  v_edit := private.closures_can(me, 'edit');
  return jsonb_build_object(
    'canEdit', v_edit,
    'rows', coalesce((select jsonb_agg(private.closure_json(c) order by c.closure_date desc, c.created_at desc) from closures c
                      where c.closure_date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2999-12-31')), '[]'::jsonb),
    -- Owners: active employees only (an inactive owner shows as "Others").
    'owners', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.name) from employees e
                        where e.status = 'Active' and e.role <> 'Admin'), '[]'::jsonb));
end $$;

-- Add / edit one closure ("Closures - add/edit"). p: the closure_json fields (camelCase).
create or replace function public.closure_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_old closures;
  v_first text := trim(coalesce(p ->> 'firstName', ''));
  v_mobile text := regexp_replace(coalesce(p ->> 'mobile', ''), '\D', '', 'g');
  v_isd text := coalesce(nullif(regexp_replace(coalesce(p ->> 'isd', ''), '\D', '', 'g'), ''), '91');
  v_email text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
  v_pid uuid; v_loc uuid; v_src uuid;
  v_owner text := nullif(p ->> 'ownerId', '');
  v_date date;
  v_for text := coalesce(nullif(p ->> 'propertyFor', ''), 'Buy');
begin
  if not private.closures_can(me, 'edit') then raise exception 'Only people with "Closures - add/edit" can do this.' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from closures where id = v_id;
    if not found then raise exception 'Closure not found.' using errcode = 'P0002'; end if;
  end if;
  if v_first = '' then raise exception 'Enter the first name.' using errcode = '22023'; end if;
  if length(v_mobile) = 12 and v_mobile like '91%' then v_mobile := substr(v_mobile, 3); end if;
  if length(v_mobile) = 11 and v_mobile like '0%' then v_mobile := substr(v_mobile, 2); end if;
  if v_mobile !~ '^[0-9]{10}$' then raise exception 'Enter a 10-digit mobile number.' using errcode = '22023'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Check the email address.' using errcode = '22023'; end if;
  if v_for not in ('Buy','Rent') then raise exception 'Choose Buy or Rent.' using errcode = '22023'; end if;
  begin v_date := (p ->> 'closureDate')::date; exception when others then v_date := null; end;
  if v_date is null then raise exception 'Pick the closure date.' using errcode = '22023'; end if;
  if v_date > private.today() then raise exception 'The closure date can''t be in the future.' using errcode = '22023'; end if;
  v_pid := (select id from lists_projects where id::text = nullif(p ->> 'projectId', ''));
  if v_pid is null and nullif(p ->> 'projectId', '') is not null then raise exception 'Pick the project from Lists.' using errcode = '22023'; end if;
  v_loc := (select id from list_items where kind = 'location' and id::text = nullif(p ->> 'locationId', ''));
  if v_loc is null and nullif(p ->> 'locationId', '') is not null then raise exception 'Pick the location from Lists.' using errcode = '22023'; end if;
  v_src := (select id from list_items where kind = 'source' and id::text = nullif(p ->> 'sourceId', ''));
  if v_src is null and nullif(p ->> 'sourceId', '') is not null then raise exception 'Pick the source from Lists.' using errcode = '22023'; end if;
  -- Owner: an active employee; an unchanged owner may stay even if inactive now.
  if v_owner is not null and not exists (select 1 from employees where id = v_owner and status = 'Active')
     and v_owner is distinct from v_old.owner_id then
    raise exception 'Choose an active employee as the owner.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into closures (first_name, last_name, isd, mobile, email, project_id, project_text, property_for, property, property_type,
      location_id, closure_date, source_id, owner_id, owner_name, next_reminder_date, last_visit_date, visited_projects_text,
      visit_count, site_visit_done, call_count, remarks, created_by)
    values (v_first, nullif(trim(coalesce(p ->> 'lastName', '')), ''), v_isd, v_mobile, v_email, v_pid,
      case when v_pid is null then nullif(trim(coalesce(p ->> 'projectText', '')), '') end, v_for,
      nullif(trim(coalesce(p ->> 'property', '')), ''), nullif(trim(coalesce(p ->> 'propertyType', '')), ''),
      v_loc, v_date, v_src, v_owner, (select name from employees where id = v_owner),
      nullif(p ->> 'nextReminderDate', '')::date, nullif(p ->> 'lastVisitDate', '')::date,
      nullif(trim(coalesce(p ->> 'visitedProjectsText', '')), ''),
      greatest(coalesce(nullif(p ->> 'visitCount', '')::int, 0), 0), coalesce((p ->> 'siteVisitDone')::boolean, false),
      greatest(coalesce(nullif(p ->> 'callCount', '')::int, 0), 0), nullif(trim(coalesce(p ->> 'remarks', '')), ''), me.id)
    returning id into v_id;
  else
    update closures set first_name = v_first, last_name = nullif(trim(coalesce(p ->> 'lastName', '')), ''), isd = v_isd, mobile = v_mobile,
      email = v_email, project_id = v_pid, project_text = case when v_pid is null then nullif(trim(coalesce(p ->> 'projectText', '')), '') end,
      property_for = v_for, property = nullif(trim(coalesce(p ->> 'property', '')), ''), property_type = nullif(trim(coalesce(p ->> 'propertyType', '')), ''),
      location_id = v_loc, closure_date = v_date, source_id = v_src, owner_id = v_owner,
      owner_name = case when v_owner is distinct from owner_id then (select name from employees where id = v_owner) else owner_name end,
      next_reminder_date = nullif(p ->> 'nextReminderDate', '')::date, last_visit_date = nullif(p ->> 'lastVisitDate', '')::date,
      visited_projects_text = nullif(trim(coalesce(p ->> 'visitedProjectsText', '')), ''),
      visit_count = greatest(coalesce(nullif(p ->> 'visitCount', '')::int, 0), 0), site_visit_done = coalesce((p ->> 'siteVisitDone')::boolean, false),
      call_count = greatest(coalesce(nullif(p ->> 'callCount', '')::int, 0), 0), remarks = nullif(trim(coalesce(p ->> 'remarks', '')), ''),
      updated_by = me.id, updated_at = now()
    where id = v_id;
  end if;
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
    where n.nspname = 'public' and p.proname in ('closures_list','closure_save','sv_lookup','travel_allowance','sv_visits_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

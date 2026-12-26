-- ============================================================================
-- Cost Per Lead (CPL)
--   * Subscriptions: one row per platform package (platform = a "Source" in Lists).
--   * Projects: a project listed on a platform. The user picks the name (from the CRM upload),
--     the subscription and the activation date (default today, inside the subscription):
--       termination = activation + "validity of project (days)" (8 Dec + 30 = 7 Jan), never after the
--                     subscription ends.
--   * Leads: counts from the CRM master data upload (Source, Project, Created Date only;
--     no names, phone numbers or emails are ever sent or stored).
--   CPL = cost / leads. A project's cost = subscription cost / projects in the package.
-- Access: the "Cost Per Lead" permission (off by default; on for EMP001 and EMP002 here).
-- Safe on live data and safe to re-run. Run after closures.sql.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Permission "cpl"
-- ---------------------------------------------------------------------------
create or replace function private.modules() returns text[]
language sql immutable as $$
  select array['attendance','tasks','normalReport','soleSelling','builderData','builderManage','analytics','leave','assist','leaderboard','lists','closuresView','closuresEdit','cpl']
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
    -- Cost Per Lead (cost_per_lead.sql): off until switched on.
    when 'cpl' then false
    else false
  end
$$;

-- On for Prateek (EMP001) and Sachin (EMP002). A switch someone already set is kept.
insert into employee_permissions (employee_id, module, enabled)
select e.id, 'cpl', true from employees e where e.id in ('EMP001', 'EMP002')
on conflict (employee_id, module) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists cpl_subscriptions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references list_items(id),
  cost numeric(12,2) not null check (cost >= 0),
  projects_in_package int not null check (projects_in_package between 1 and 10000),
  project_validity_days int not null check (project_validity_days between 1 and 3650),
  activation_date date not null,
  validity_months int not null check (validity_months between 1 and 120),
  created_by text references employees(id) on update cascade on delete set null,
  created_at timestamptz not null default now(),
  updated_by text references employees(id) on update cascade on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists cpl_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  subscription_id uuid not null references cpl_subscriptions(id) on delete restrict,
  activation_date date not null,
  termination_date date not null,
  created_by text references employees(id) on update cascade on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cpl_projects_sub_idx on cpl_projects (subscription_id);
-- fixed_end: the end date was typed (or imported), so it doesn't follow the subscription rule.
alter table cpl_projects add column if not exists fixed_end boolean not null default false;

-- CRM master data, counted: leads per (Source, Project, Created Date). Replaced on every upload.
create table if not exists cpl_lead_counts (
  source_name text not null,
  project_name text not null default '',
  lead_date date,
  lead_count int not null check (lead_count >= 0)
);

create table if not exists cpl_snapshot (
  id int primary key check (id = 1),
  uploaded_at timestamptz not null,
  total_rows int not null default 0,
  dated boolean not null default true,
  uploaded_by text references employees(id) on update cascade on delete set null
);

-- A CRM source name that isn't spelt like the platform in Lists (e.g. "FB Ads" -> Facebook/Digital Marketing).
create table if not exists cpl_source_aliases (
  crm_key text primary key,
  crm_name text not null,
  source_id uuid not null references list_items(id) on delete cascade
);

-- Another CRM spelling of a listed project ("Anaya The Attraction" counts as "The Attraction").
create table if not exists cpl_project_aliases (
  crm_key text primary key,
  crm_name text not null,
  target_name text not null check (length(trim(target_name)) between 1 and 200)
);
alter table cpl_project_aliases enable row level security;
revoke all on cpl_project_aliases from anon, authenticated;

alter table cpl_subscriptions enable row level security;
alter table cpl_projects enable row level security;
alter table cpl_lead_counts enable row level security;
alter table cpl_snapshot enable row level security;
-- Worked out on upload (and again when a source is matched) so the page doesn't redo it for every row.
alter table cpl_lead_counts add column if not exists source_id uuid;
alter table cpl_lead_counts add column if not exists project_key text;
create index if not exists cpl_lead_counts_src_idx on cpl_lead_counts (source_id, project_key, lead_date);

alter table cpl_source_aliases enable row level security;
revoke all on cpl_subscriptions, cpl_projects, cpl_lead_counts, cpl_snapshot, cpl_source_aliases from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.cpl_can(e public.employees) returns boolean
language sql stable set search_path = public, private as $$
  select e.id is not null and e.status = 'Active' and coalesce((private.permissions_json(e) ->> 'cpl')::boolean, false)
$$;

create or replace function private.cpl_require(p_token text) returns public.employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.cpl_can(me) then raise exception 'Cost Per Lead isn''t turned on for you.' using errcode = '42501'; end if;
  return me;
end $$;

-- Names compared without case, spaces or punctuation ("99acres" = "99 Acres").
create or replace function private.cpl_key(t text) returns text
language sql immutable as $$ select regexp_replace(lower(coalesce(t, '')), '[^a-z0-9]+', '', 'g') $$;

create or replace function private.cpl_sub_end(s public.cpl_subscriptions) returns date
language sql immutable as $$ select (s.activation_date + make_interval(months => s.validity_months) - interval '1 day')::date $$;

-- The platform a CRM source name belongs to: an alias first, else the Lists source spelt the same.
create or replace function private.cpl_source_of(p_crm text) returns uuid
language sql stable set search_path = public, private as $$
  select coalesce(
    (select a.source_id from cpl_source_aliases a where a.crm_key = private.cpl_key(p_crm)),
    (select l.id from list_items l where l.kind = 'source' and private.cpl_key(l.name) = private.cpl_key(p_crm)
     order by l.active desc, l.created_at limit 1))
$$;

-- Fill source_id / project_key on the CRM counts (one lookup per distinct source name).
-- project_key: the listed project's key when the CRM name is another spelling of it.
create or replace function private.cpl_resolve() returns void
language sql volatile set search_path = public, private as $$
  with src as (select n.source_name, private.cpl_source_of(n.source_name) as sid from (select distinct source_name from cpl_lead_counts) n),
  v as (select c.ctid as rid, s.sid, case when a.crm_key is null then private.cpl_key(c.project_name) else private.cpl_key(a.target_name) end as pk
        from cpl_lead_counts c join src s on s.source_name = c.source_name
        left join cpl_project_aliases a on a.crm_key = private.cpl_key(c.project_name))
  update cpl_lead_counts c set source_id = v.sid, project_key = v.pk
  from v where c.ctid = v.rid and (c.source_id is distinct from v.sid or c.project_key is distinct from v.pk);
$$;

create or replace function private.cpl_div(p_cost numeric, p_leads int) returns numeric
language sql immutable as $$ select case when coalesce(p_leads, 0) > 0 then round(p_cost / p_leads, 2) end $$;

-- Termination date of a project that starts on p_start under subscription s.
create or replace function private.cpl_project_end(s public.cpl_subscriptions, p_start date) returns date
language sql immutable as $$ select least(p_start + s.project_validity_days, private.cpl_sub_end(s)) $$;

-- ---------------------------------------------------------------------------
-- Read everything for the page
-- ---------------------------------------------------------------------------
-- jit off: this one big query is planned as "expensive", and JIT compiling it costs ~1.5 s
-- while running it takes ~20 ms.
create or replace function public.cpl_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private set jit = off as $$
declare
  me employees := private.cpl_require(p_token);
  v_today date := private.today();
begin
  return (
    with lead_src as (
      -- Rows without a date (a file with no Created Date column) count in every period.
      select c.source_id, c.source_name, c.project_name, c.project_key, c.lead_date, c.lead_count from cpl_lead_counts c),
    subs as (
      select s.*, private.cpl_sub_end(s) as end_date, l.name as platform,
             (select count(*)::int from cpl_projects p where p.subscription_id = s.id) as used,
             coalesce((select sum(x.lead_count) from lead_src x where x.source_id = s.source_id
                         and (x.lead_date is null or x.lead_date between s.activation_date and private.cpl_sub_end(s))), 0)::int as leads
      from cpl_subscriptions s join list_items l on l.id = s.source_id),
    -- Each lead goes to ONE listing: the newest listing of that project on that platform that was
    -- running on the lead's creation date (so overlapping or repeated listings never count it twice).
    lst as (
      select p.id, private.cpl_key(p.name) as k, p.activation_date, p.termination_date, p.created_at, x.source_id
      from cpl_projects p join cpl_subscriptions x on x.id = p.subscription_id),
    asg as (
      select x.lead_date, x.lead_count,
             (select l.id from lst l where l.source_id = x.source_id and l.k = x.project_key
                and (x.lead_date is null or x.lead_date between l.activation_date and l.termination_date)
              order by l.activation_date desc, l.created_at desc, l.id limit 1) as pid
      from lead_src x where x.source_id is not null and x.project_key <> ''),
    projs as (
      select p.*, s.source_id, s.platform, round(s.cost / s.projects_in_package, 2) as cost,
             coalesce((select sum(a.lead_count) from asg a where a.pid = p.id), 0)::int as leads,
             -- Leads per creation date, for the "lead created" filter on Listings.
             coalesce((select jsonb_object_agg(z.lead_date, z.n) from (select a.lead_date, sum(a.lead_count)::int as n from asg a
                         where a.pid = p.id and a.lead_date is not null group by a.lead_date) z), '{}'::jsonb) as by_date,
             coalesce((select sum(a.lead_count) from asg a where a.pid = p.id and a.lead_date is null), 0)::int as undated
      from cpl_projects p join subs s on s.id = p.subscription_id),
    plat as (
      select l.id, l.name,
             coalesce((select sum(s.cost) from subs s where s.source_id = l.id), 0) as cost,
             (select count(*)::int from subs s where s.source_id = l.id) as subs,
             coalesce((select sum(s.used) from subs s where s.source_id = l.id), 0)::int as used,
             coalesce((select sum(s.projects_in_package) from subs s where s.source_id = l.id), 0)::int as total,
             -- Leads inside any of the platform's subscription periods (each lead counted once).
             coalesce((select sum(x.lead_count) from lead_src x where x.source_id = l.id
                         and (x.lead_date is null or exists (select 1 from subs s where s.source_id = l.id and x.lead_date between s.activation_date and s.end_date))), 0)::int as leads
      from list_items l
      where l.kind = 'source' and exists (select 1 from subs s where s.source_id = l.id))
    select jsonb_build_object(
      'today', v_today,
      'platforms', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by lower(l.name)) from list_items l
                             where l.kind = 'source' and (l.active or exists (select 1 from cpl_subscriptions s where s.source_id = l.id))), '[]'::jsonb),
      'summary', coalesce((select jsonb_agg(jsonb_build_object('sourceId', p.id, 'platform', p.name, 'cost', p.cost, 'subscriptions', p.subs,
                             'used', p.used, 'total', p.total, 'leads', p.leads, 'cpl', private.cpl_div(p.cost, p.leads)) order by lower(p.name)) from plat p), '[]'::jsonb),
      'subscriptions', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', s.id, 'sourceId', s.source_id, 'platform', s.platform, 'cost', s.cost, 'projects', s.projects_in_package,
                             'validityDays', s.project_validity_days, 'activationDate', s.activation_date, 'validityMonths', s.validity_months,
                             'endDate', s.end_date, 'used', s.used, 'costPerProject', round(s.cost / s.projects_in_package, 2),
                             'status', case when v_today < s.activation_date then 'Upcoming' when v_today > s.end_date then 'Expired' else 'Active' end,
                             'leads', s.leads, 'cpl', private.cpl_div(s.cost, s.leads))
                           order by s.activation_date desc, lower(s.platform)) from subs s), '[]'::jsonb),
      'projects', coalesce((select jsonb_agg(jsonb_build_object(
                             'id', p.id, 'name', p.name, 'subscriptionId', p.subscription_id, 'sourceId', p.source_id, 'platform', p.platform,
                             'activationDate', p.activation_date, 'terminationDate', p.termination_date, 'fixedEnd', p.fixed_end, 'cost', p.cost,
                             'status', case when v_today < p.activation_date then 'Upcoming' when v_today > p.termination_date then 'Ended' else 'Active' end,
                             'leads', p.leads, 'cpl', private.cpl_div(p.cost, p.leads), 'byDate', p.by_date, 'undated', p.undated)
                           order by p.activation_date desc, lower(p.name)) from projs p), '[]'::jsonb),
      -- Every project name in the CRM upload (the Name dropdown when adding a project).
      'crmProjects', coalesce((select jsonb_agg(k.name order by lower(k.name)) from (
                             select min(x.project_name) as name from lead_src x where x.project_key <> '' group by x.project_key) k), '[]'::jsonb),
      'upload', (select jsonb_build_object('uploadedAt', u.uploaded_at, 'totalRows', u.total_rows, 'dated', u.dated,
                          'by', (select name from employees where id = u.uploaded_by),
                          'unmatched', coalesce((select jsonb_agg(jsonb_build_object('source', z.source_name, 'leads', z.n) order by z.n desc)
                                                 from (select x.source_name, sum(x.lead_count)::int as n from lead_src x where x.source_id is null group by 1) z), '[]'::jsonb))
                 from cpl_snapshot u where u.id = 1),
      'aliases', coalesce((select jsonb_agg(jsonb_build_object('crmName', a.crm_name, 'sourceId', a.source_id, 'platform', l.name) order by lower(a.crm_name))
                           from cpl_source_aliases a join list_items l on l.id = a.source_id), '[]'::jsonb),
      'projectAliases', coalesce((select jsonb_agg(jsonb_build_object('crmName', a.crm_name, 'target', a.target_name) order by lower(a.crm_name))
                           from cpl_project_aliases a), '[]'::jsonb))
  );
end $$;

-- ---------------------------------------------------------------------------
-- Subscriptions
-- ---------------------------------------------------------------------------
create or replace function public.cpl_subscription_save(p_token text, p_id uuid, p_data jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
  v_source uuid; v_cost numeric; v_pkg int; v_days int; v_act date; v_months int; v_id uuid; v_used int;
  s cpl_subscriptions;
begin
  begin
    v_source := nullif(p_data ->> 'sourceId', '')::uuid;
    v_cost := round(nullif(trim(p_data ->> 'cost'), '')::numeric, 2);
    v_pkg := nullif(trim(p_data ->> 'projects'), '')::int;
    v_days := nullif(trim(p_data ->> 'validityDays'), '')::int;
    v_act := nullif(p_data ->> 'activationDate', '')::date;
    v_months := nullif(trim(p_data ->> 'validityMonths'), '')::int;
  exception when others then
    raise exception 'Check the numbers and the date.' using errcode = '22023';
  end;
  if v_source is null or not exists (select 1 from list_items where id = v_source and kind = 'source') then raise exception 'Pick the platform.' using errcode = '22023'; end if;
  if v_cost is null or v_cost < 0 or v_cost > 9999999999 then raise exception 'Enter the subscription cost.' using errcode = '22023'; end if;
  if v_pkg is null or v_pkg < 1 or v_pkg > 10000 then raise exception 'Enter the number of projects in the package (1 or more).' using errcode = '22023'; end if;
  if v_days is null or v_days < 1 or v_days > 3650 then raise exception 'Enter the validity of a project in days (1 to 3650).' using errcode = '22023'; end if;
  if v_act is null then raise exception 'Pick the activation date.' using errcode = '22023'; end if;
  if v_months is null or v_months < 1 or v_months > 120 then raise exception 'Enter the validity period in months (1 to 120).' using errcode = '22023'; end if;

  if p_id is null then
    insert into cpl_subscriptions (source_id, cost, projects_in_package, project_validity_days, activation_date, validity_months, created_by, updated_by)
    values (v_source, v_cost, v_pkg, v_days, v_act, v_months, me.id, me.id) returning id into v_id;
    return v_id;
  end if;

  select count(*)::int into v_used from cpl_projects where subscription_id = p_id;
  if not exists (select 1 from cpl_subscriptions where id = p_id) then raise exception 'That subscription no longer exists.' using errcode = 'P0002'; end if;
  if v_used > 0 and (select source_id from cpl_subscriptions where id = p_id) <> v_source then
    raise exception 'This subscription already has projects, so its platform can''t change.' using errcode = '22023'; end if;
  if v_pkg < v_used then raise exception '% projects are already added, so the package can''t be smaller than that.', v_used using errcode = '22023'; end if;
  update cpl_subscriptions set source_id = v_source, cost = v_cost, projects_in_package = v_pkg, project_validity_days = v_days,
         activation_date = v_act, validity_months = v_months, updated_by = me.id, updated_at = now()
  where id = p_id returning * into s;
  -- Projects follow the new dates: never before the subscription starts, never after it ends.
  update cpl_projects p set activation_date = greatest(p.activation_date, s.activation_date)
  where p.subscription_id = s.id and p.activation_date < s.activation_date;
  update cpl_projects p set termination_date = greatest(p.activation_date, private.cpl_project_end(s, p.activation_date))
  where p.subscription_id = s.id and not p.fixed_end;
  return s.id;
end $$;

create or replace function public.cpl_subscription_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
begin
  if exists (select 1 from cpl_projects where subscription_id = p_id) then
    raise exception 'Remove this subscription''s projects first.' using errcode = '22023'; end if;
  delete from cpl_subscriptions where id = p_id;
end $$;

-- ---------------------------------------------------------------------------
-- Projects: the user picks the name (from the CRM upload), the subscription and the activation
-- date (default today); the termination date comes from the subscription.
-- ---------------------------------------------------------------------------
drop function if exists public.cpl_project_save(text, uuid, text, uuid);   -- old version (name + platform)
drop function if exists public.cpl_project_save(text, uuid, text, uuid, date);   -- before the optional end date
create or replace function public.cpl_project_save(p_token text, p_id uuid, p_name text, p_subscription_id uuid, p_activation date, p_termination date default null) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_platform text;
  s cpl_subscriptions;
  v_end date; v_id uuid;
begin
  if v_name = '' then raise exception 'Pick the project.' using errcode = '22023'; end if;
  if length(v_name) > 200 then raise exception 'The project name is too long.' using errcode = '22023'; end if;
  if p_id is not null and not exists (select 1 from cpl_projects where id = p_id) then raise exception 'That project no longer exists.' using errcode = 'P0002'; end if;
  select * into s from cpl_subscriptions where id = p_subscription_id;
  if s.id is null then raise exception 'Pick the subscription.' using errcode = '22023'; end if;
  select name into v_platform from list_items where id = s.source_id;
  if p_activation is null then raise exception 'Pick the activation date.' using errcode = '22023'; end if;
  if p_activation < s.activation_date or p_activation > private.cpl_sub_end(s) then
    raise exception 'The activation date must be within the subscription (% to %).', to_char(s.activation_date, 'DD Mon YYYY'), to_char(private.cpl_sub_end(s), 'DD Mon YYYY')
      using errcode = '22023'; end if;
  if (select count(*) from cpl_projects p where p.subscription_id = s.id and p.id is distinct from p_id) >= s.projects_in_package then
    raise exception 'All % projects in this % package are used. Add a new subscription first.', s.projects_in_package, v_platform using errcode = '22023'; end if;
  -- End date: typed (kept as is, may run past the subscription's end) or the subscription rule.
  if p_termination is not null and p_termination < p_activation then raise exception 'The end date can''t be before the activation date.' using errcode = '22023'; end if;
  if p_termination > p_activation + 400 then raise exception 'The end date is more than 400 days after activation.' using errcode = '22023'; end if;
  v_end := coalesce(p_termination, private.cpl_project_end(s, p_activation));
  -- The same project may be listed again (a renewal, or two places at once): each listing uses a
  -- place in the package; overlapping listings share leads by the rule in cpl_get (newest gets them).

  if p_id is not null then
    update cpl_projects set name = v_name, subscription_id = s.id, activation_date = p_activation, termination_date = v_end, fixed_end = p_termination is not null where id = p_id;
    return p_id;
  end if;
  insert into cpl_projects (name, subscription_id, activation_date, termination_date, fixed_end, created_by)
  values (v_name, s.id, p_activation, v_end, p_termination is not null, me.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.cpl_project_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
begin
  delete from cpl_projects where id = p_id;
end $$;

-- ---------------------------------------------------------------------------
-- CRM master data upload (counts only) and source aliases
-- ---------------------------------------------------------------------------
create or replace function public.cpl_upload(p_token text, p_rows jsonb, p_total int, p_dated boolean) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100000 then raise exception 'That doesn''t look like the CRM master data.' using errcode = '22023'; end if;
  delete from cpl_lead_counts where true;
  insert into cpl_lead_counts (source_name, project_name, lead_date, lead_count)
  select left(regexp_replace(trim(r ->> 'source'), '\s+', ' ', 'g'), 200), left(regexp_replace(trim(coalesce(r ->> 'project', '')), '\s+', ' ', 'g'), 200),
         case when coalesce(r ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$' then (r ->> 'date')::date end,
         sum(greatest(coalesce((r ->> 'count')::int, 0), 0))
  from jsonb_array_elements(p_rows) r
  where trim(coalesce(r ->> 'source', '')) <> ''
  group by 1, 2, 3;
  insert into cpl_snapshot (id, uploaded_at, total_rows, dated, uploaded_by) values (1, now(), greatest(coalesce(p_total, 0), 0), coalesce(p_dated, false), me.id)
  on conflict (id) do update set uploaded_at = excluded.uploaded_at, total_rows = excluded.total_rows, dated = excluded.dated, uploaded_by = excluded.uploaded_by;
  perform private.cpl_resolve();
end $$;

-- p_source_id null = forget the alias.
create or replace function public.cpl_alias_save(p_token text, p_crm_name text, p_source_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
  v_key text := private.cpl_key(p_crm_name);
begin
  if v_key = '' then raise exception 'Pick the CRM source.' using errcode = '22023'; end if;
  if p_source_id is null then delete from cpl_source_aliases where crm_key = v_key; perform private.cpl_resolve(); return; end if;
  if not exists (select 1 from list_items where id = p_source_id and kind = 'source') then raise exception 'Pick the platform.' using errcode = '22023'; end if;
  insert into cpl_source_aliases (crm_key, crm_name, source_id) values (v_key, left(trim(p_crm_name), 200), p_source_id)
  on conflict (crm_key) do update set crm_name = excluded.crm_name, source_id = excluded.source_id;
  perform private.cpl_resolve();
end $$;

-- "This CRM project name is the same project as <target>". p_target null = forget it.
create or replace function public.cpl_project_alias_save(p_token text, p_crm_name text, p_target text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
  v_key text := private.cpl_key(p_crm_name);
  v_target text := regexp_replace(trim(coalesce(p_target, '')), '\s+', ' ', 'g');
begin
  if v_key = '' then raise exception 'Pick the CRM project name.' using errcode = '22023'; end if;
  if v_target = '' then delete from cpl_project_aliases where crm_key = v_key; perform private.cpl_resolve(); return; end if;
  if private.cpl_key(v_target) = v_key then raise exception 'Pick a different project.' using errcode = '22023'; end if;
  if length(v_target) > 200 then raise exception 'The project name is too long.' using errcode = '22023'; end if;
  if exists (select 1 from cpl_project_aliases where crm_key = private.cpl_key(v_target)) then
    raise exception '"%" is itself matched to another project.', v_target using errcode = '22023'; end if;
  insert into cpl_project_aliases (crm_key, crm_name, target_name) values (v_key, left(trim(p_crm_name), 200), v_target)
  on conflict (crm_key) do update set crm_name = excluded.crm_name, target_name = excluded.target_name;
  perform private.cpl_resolve();
end $$;

do $$ begin perform private.cpl_resolve(); end $$;   -- rows uploaded before these columns existed

-- Termination dates follow the rule above (projects saved with the earlier "- 1 day" rule move one day).
update cpl_projects p set termination_date = greatest(p.activation_date, private.cpl_project_end(s, p.activation_date))
from cpl_subscriptions s
where s.id = p.subscription_id and not p.fixed_end and p.termination_date <> greatest(p.activation_date, private.cpl_project_end(s, p.activation_date));

-- ---------------------------------------------------------------------------
-- Bulk import (CSV on the page). All rows or none: any bad row stops the import and every
-- problem is listed with its row number.
--   Subscriptions: platform, cost, projects, validityDays, activationDate, validityMonths
--   Projects:      project, platform, activationDate (default today), terminationDate (optional,
--                  default = the subscription rule), subscriptionDate (only
--                  needed when the platform has more than one subscription on that date)
-- ---------------------------------------------------------------------------
create or replace function public.cpl_import(p_token text, p_kind text, p_rows jsonb) returns int
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.cpl_require(p_token);
  r jsonb; i int := 0; n int := 0; errs text[] := '{}';
  v_source uuid; v_sub uuid; v_act date; v_subdate date; v_end date; v_count int;
begin
  if p_kind not in ('subscriptions', 'projects') then raise exception 'Unknown import.' using errcode = '22023'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no rows.' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import at most 2000 rows at a time.' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    begin
      v_source := private.cpl_source_of(r ->> 'platform');
      if v_source is null then raise exception 'Platform "%" isn''t a Source in Lists.', coalesce(r ->> 'platform', ''); end if;
      if p_kind = 'subscriptions' then
        perform public.cpl_subscription_save(p_token, null, jsonb_build_object('sourceId', v_source, 'cost', r ->> 'cost', 'projects', r ->> 'projects',
          'validityDays', r ->> 'validityDays', 'activationDate', r ->> 'activationDate', 'validityMonths', r ->> 'validityMonths'));
      else
        begin
          v_act := coalesce(nullif(r ->> 'activationDate', '')::date, private.today());
          v_subdate := nullif(r ->> 'subscriptionDate', '')::date;
          v_end := nullif(r ->> 'terminationDate', '')::date;
        exception when others then raise exception 'Check the dates.';
        end;
        -- The platform's subscription running on the activation date (or the one starting on subscriptionDate).
        select count(*), (array_agg(x.id order by x.activation_date desc))[1] into v_count, v_sub from cpl_subscriptions x
        where x.source_id = v_source and (case when v_subdate is not null then x.activation_date = v_subdate
                                               else v_act between x.activation_date and private.cpl_sub_end(x) end);
        if v_count = 0 then raise exception 'No % subscription covers %.', (select name from list_items where id = v_source), to_char(coalesce(v_subdate, v_act), 'DD Mon YYYY'); end if;
        if v_count > 1 then raise exception 'More than one % subscription covers that date: fill "Subscription start".', (select name from list_items where id = v_source); end if;
        perform public.cpl_project_save(p_token, null, r ->> 'project', v_sub, v_act, v_end);
      end if;
      n := n + 1;
    exception when others then
      errs := errs || format('Row %s: %s', i + 1, sqlerrm);   -- +1: the header is row 1
    end;
  end loop;
  if array_length(errs, 1) > 0 then
    raise exception '%', array_to_string(errs[1:20], E'\n') || case when array_length(errs, 1) > 20 then format(E'\n…and %s more', array_length(errs, 1) - 20) else '' end
      using errcode = '22023';
  end if;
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
    where n.nspname = 'public' and p.proname in ('cpl_get','cpl_subscription_save','cpl_subscription_delete','cpl_project_save','cpl_project_delete','cpl_upload','cpl_alias_save','cpl_import','cpl_project_alias_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

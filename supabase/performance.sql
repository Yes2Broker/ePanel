-- ===========================================================================
-- Performance: a fortnight report (1-15 and 16-month end) to motivate the team.
-- Sales only: one row per ACTIVE employee (role Employee) whose department means "Sales" (its fixed
-- role in Lists, so renaming the department changes nothing). Admin, HR, Tech and every other
-- department are left out everywhere (table, image, copy text, dashboard card, previous-period ranks).
--
-- Columns:
--   New Leads    = Fresh Leads Received (Daily Reports) in the period
--   Total Leads  = leads owned in the last CRM upload (LeadPluss "Lead Tracking Report")
--   Active Leads = those whose status (lowercase) is not in the Admin's inactive list
--                  (default: inactive, converted, booked)          -- both: null until a CRM upload
--   Hot Clients  = ePanel hot clients, Active and Hot, owned now (not date-filtered)
--   Calls        = Calls Made (Daily Reports)
--   Site Visits  = Site Visit Done (Daily Reports); Walk In = Walk In Done; Total Visits = both
--   Revisits     = Site Visits register, type "Revisit", done by the employee in the period
--   Converted    = Closures owned by the employee, closure date in the period
--   Visit %   = Site Visits / New Leads;  Revisit % = Revisits / (Site Visits + Revisits);
--   Closure % = Converted / Total Visits; 1 decimal, 0.0% when the divisor is 0.
--   Rank (this period and the previous one, for the arrows), step by step, the next step only on a tie:
--   Converted, Site Visits (walk-ins never count), Revisits, Hot Clients, Calls, Active Leads (no CRM = 0),
--   Name A-Z. Every person gets a unique rank (1, 2, 3, ...). Hot Clients and Active Leads are counts
--   as of now (not dated), so both periods use the current values.
--
-- CRM: the browser reads the CRM file and sends only (owner, status, count) rows; crm_upload
-- replaces the summary in one transaction. No lead row, phone number or customer is ever stored.
-- Owners match a Sales employee by alias (Admin list), full name or first name (case and spaces
-- ignored); anyone else (Temp, other departments, unknown) is left out.
--
-- Full report: Admin only (performance_report). Everyone else: only their own row (performance_mine).
-- Safe to re-run; deletes nothing except replacing the CRM summary on each upload (by design).
-- ===========================================================================

create table if not exists performance_notes (
  period_start date primary key,
  note text,
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz not null default now()
);
alter table performance_notes enable row level security;
revoke all on performance_notes from anon, authenticated;

-- The fortnight a day falls in: starts on the 1st or the 16th.
create or replace function private.perf_start(d date) returns date
language sql immutable as $$
  select case when extract(day from d) <= 15 then date_trunc('month', d)::date else date_trunc('month', d)::date + 15 end
$$;
create or replace function private.perf_end(s date) returns date
language sql immutable as $$
  select case when extract(day from s) = 1 then s + 14 else (date_trunc('month', s) + interval '1 month - 1 day')::date end
$$;
create or replace function private.perf_label(s date, e date) returns text
language sql immutable as $$ select extract(day from s)::int || '–' || extract(day from e)::int || ' ' || to_char(s, 'Mon YYYY') $$;

-- ---------------------------------------------------------------------------
-- CRM summary (small: one row per owner + status)
-- ---------------------------------------------------------------------------
create table if not exists crm_lead_counts (
  owner_name text not null,          -- lowercase, trimmed, single spaces
  status_lower text not null,
  lead_count int not null check (lead_count >= 0),
  primary key (owner_name, status_lower)
);
create index if not exists crm_lead_counts_owner_idx on crm_lead_counts (owner_name);
create table if not exists crm_snapshot (
  id int primary key default 1 check (id = 1),
  uploaded_at timestamptz not null,
  total_rows int not null,
  uploaded_by text references employees(id) on update cascade
);
create table if not exists crm_settings (
  id int primary key default 1 check (id = 1),
  inactive_statuses text[] not null default '{inactive,converted,booked}'
);
create table if not exists crm_aliases (
  alias text primary key,            -- lowercase, trimmed
  employee_id text not null references employees(id) on update cascade on delete cascade
);
alter table crm_lead_counts enable row level security;
alter table crm_snapshot enable row level security;
alter table crm_settings enable row level security;
alter table crm_aliases enable row level security;
revoke all on crm_lead_counts, crm_snapshot, crm_settings, crm_aliases from anon, authenticated;
-- First run only: the default inactive list and the "Sandeep" -> Sandip Rajput alias.
do $$
begin
  if not exists (select 1 from crm_settings) then
    insert into crm_settings (id) values (1);
    insert into crm_aliases (alias, employee_id)
    select 'sandeep', id from employees where lower(btrim(name)) = 'sandip rajput' order by status = 'Active' desc limit 1
    on conflict do nothing;
  end if;
end $$;

create or replace function private.crm_norm(t text) returns text
language sql immutable as $$ select lower(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g')) $$;

-- The people who can be ranked: active, role Employee, department role Sales.
create or replace function private.perf_people() returns table (id text, name text)
language sql stable set search_path = public, private as $$
  select e.id, e.name from employees e where e.status = 'Active' and e.role = 'Employee' and private.dept_role(e) = 'sales'
$$;

-- Each CRM owner -> a Sales employee (or null): alias, then full name, then first name (only if unique).
create or replace function private.crm_owner_map() returns table (owner_name text, employee_id text)
language sql stable set search_path = public, private as $$
  with s as (select p.id, private.crm_norm(p.name) as full_n, split_part(private.crm_norm(p.name), ' ', 1) as first_n from private.perf_people() p),
  o as (select distinct c.owner_name from crm_lead_counts c)
  select o.owner_name, coalesce(
    (select a.employee_id from crm_aliases a join s on s.id = a.employee_id where a.alias = o.owner_name),
    (select min(s.id) from s where s.full_n = o.owner_name),
    (select min(s.id) from s where s.first_n = o.owner_name having count(*) = 1))
  from o
$$;

-- Total and active leads per Sales employee (null when nothing has been uploaded yet).
create or replace function private.crm_leads() returns table (employee_id text, total_leads int, active_leads int)
language sql stable set search_path = public, private as $$
  select m.employee_id, sum(c.lead_count)::int,
         (sum(c.lead_count) filter (where not (c.status_lower = any (coalesce((select inactive_statuses from crm_settings where id = 1), '{}'::text[])))))::int
  from crm_lead_counts c join private.crm_owner_map() m on m.owner_name = c.owner_name
  where m.employee_id is not null group by m.employee_id
$$;

-- What the last upload matched (shown after an upload).
create or replace function private.crm_match_report() returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'asOf', (select uploaded_at from crm_snapshot where id = 1), 'total', (select total_rows from crm_snapshot where id = 1),
    'matched', coalesce((select jsonb_agg(jsonb_build_object('employeeId', x.employee_id, 'name', (select name from employees where id = x.employee_id),
                                 'owners', x.owners, 'leads', x.leads) order by x.leads desc)
                         from (select m.employee_id, string_agg(distinct m.owner_name, ', ') as owners, sum(c.lead_count) as leads
                               from crm_lead_counts c join private.crm_owner_map() m on m.owner_name = c.owner_name
                               where m.employee_id is not null group by m.employee_id) x), '[]'::jsonb),
    'unmatched', coalesce((select jsonb_agg(jsonb_build_object('owner', x.owner_name, 'leads', x.leads) order by x.leads desc)
                           from (select c.owner_name, sum(c.lead_count) as leads
                                 from crm_lead_counts c join private.crm_owner_map() m on m.owner_name = c.owner_name
                                 where m.employee_id is null group by c.owner_name) x), '[]'::jsonb))
$$;

-- Admin: replace the CRM summary. p_rows: [{owner, status, count}] (already counted in the browser).
create or replace function public.crm_upload(p_token text, p_rows jsonb, p_total int) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can upload the CRM report.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 20000 then raise exception 'That doesn''t look like a CRM summary.' using errcode = '22023'; end if;
  delete from crm_lead_counts where true;
  insert into crm_lead_counts (owner_name, status_lower, lead_count)
  select private.crm_norm(r ->> 'owner'), private.crm_norm(r ->> 'status'), sum(greatest(coalesce((r ->> 'count')::int, 0), 0))
  from jsonb_array_elements(p_rows) r
  where private.crm_norm(r ->> 'owner') <> ''
  group by 1, 2;
  insert into crm_snapshot (id, uploaded_at, total_rows, uploaded_by) values (1, now(), greatest(coalesce(p_total, 0), 0), me.id)
  on conflict (id) do update set uploaded_at = excluded.uploaded_at, total_rows = excluded.total_rows, uploaded_by = excluded.uploaded_by;
  return private.crm_match_report();
end $$;

-- Admin: the alias list and the inactive statuses.
create or replace function public.crm_settings_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can change the CRM settings.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'inactive', coalesce((select to_jsonb(inactive_statuses) from crm_settings where id = 1), '["inactive","converted","booked"]'::jsonb),
    'aliases', coalesce((select jsonb_agg(jsonb_build_object('alias', a.alias, 'employeeId', a.employee_id) order by a.alias) from crm_aliases a), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name) from private.perf_people() p), '[]'::jsonb),
    'last', private.crm_match_report());
end $$;

create or replace function public.crm_settings_save(p_token text, p_inactive text[], p_aliases jsonb) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can change the CRM settings.' using errcode = '42501'; end if;
  insert into crm_settings (id, inactive_statuses)
  values (1, array(select distinct private.crm_norm(x) from unnest(coalesce(p_inactive, '{}')) x where private.crm_norm(x) <> ''))
  on conflict (id) do update set inactive_statuses = excluded.inactive_statuses;
  delete from crm_aliases where true;
  insert into crm_aliases (alias, employee_id)
  select distinct on (private.crm_norm(a ->> 'alias')) private.crm_norm(a ->> 'alias'), a ->> 'employeeId'
  from jsonb_array_elements(coalesce(p_aliases, '[]'::jsonb)) a
  where private.crm_norm(a ->> 'alias') <> '' and exists (select 1 from employees e where e.id = a ->> 'employeeId');
end $$;

-- Hot clients now (Active + Hot), per owner.
create or replace function private.perf_hot() returns table (employee_id text, hot int)
language sql stable set search_path = public as $$
  select employee_id, count(*)::int from hot_clients where status = 'Active' and coalesce(temperature, 'Hot') = 'Hot' group by employee_id
$$;

-- ---------------------------------------------------------------------------
-- The ranking
-- ---------------------------------------------------------------------------
-- Period numbers for one date range, one row per Sales employee, each with a unique rank (see the top of this file).
drop function if exists private.perf_rows(date, date);   -- its columns changed (a function, no data)
create or replace function private.perf_rows(p_from date, p_to date)
returns table (id text, name text, leads int, calls int, visit_done int, walk_in int, total_done int, revisits int, converted int, rnk int)
language sql stable set search_path = public, private as $$
  with e as (select * from private.perf_people()),
  r as (select employee_id, sum(leads) as leads, sum(calls) as calls, sum(done) as done, sum(walk_in) as walk_in from sales_reports
        where deleted_at is null and report_date between p_from and p_to and employee_id in (select id from e) group by employee_id),
  v as (select v.done_by_id,
               count(*) filter (where coalesce(li.role, case v.visit_type when 'Revisit' then 'revisit' end) = 'revisit') as revisits
        from sv_visits v left join list_items li on li.id = v.type_id
        where v.visit_date between p_from and p_to and v.done_by_id in (select id from e) group by v.done_by_id),
  c as (select owner_id, count(*) as converted from closures where closure_date between p_from and p_to and owner_id in (select id from e) group by owner_id),
  t as (select e.id, e.name, coalesce(r.leads, 0)::int as leads, coalesce(r.calls, 0)::int as calls,
               coalesce(r.done, 0)::int as visit_done, coalesce(r.walk_in, 0)::int as walk_in,
               (coalesce(r.done, 0) + coalesce(r.walk_in, 0))::int as total_done,
               coalesce(v.revisits, 0)::int as revisits, coalesce(c.converted, 0)::int as converted
        from e left join r on r.employee_id = e.id left join v on v.done_by_id = e.id left join c on c.owner_id = e.id)
  select t.*, (row_number() over (order by t.converted desc, t.visit_done desc, t.revisits desc, coalesce(h.hot, 0) desc, t.calls desc,
                                       coalesce(l.active_leads, 0) desc, lower(t.name), t.name, t.id))::int
  from t left join private.perf_hot() h on h.employee_id = t.id left join private.crm_leads() l on l.employee_id = t.id
$$;

-- One row as JSON (the page, the image, the dashboard card). CRM numbers null = no upload yet.
drop function if exists private.perf_json(int, int, int, int, int, int, int, int, int);
create or replace function private.perf_json(p_leads int, p_total_leads int, p_active int, p_hot int, p_calls int, p_done int, p_walk int,
                                             p_total int, p_rev int, p_conv int, p_rank int, p_prev int) returns jsonb
language sql immutable set search_path = public, private as $$
  select jsonb_build_object('newLeads', p_leads, 'totalLeads', p_total_leads, 'activeLeads', p_active, 'hotClients', p_hot, 'calls', p_calls,
    'siteVisits', p_done, 'walkIn', p_walk, 'totalVisits', p_total, 'revisits', p_rev, 'converted', p_conv,
    'visitRate', private.pct(p_done, p_leads), 'revisitRate', private.pct(p_rev, p_done + p_rev), 'closureRate', private.pct(p_conv, p_total),
    'rank', p_rank, 'prevRank', p_prev, 'move', p_prev - p_rank)
$$;


-- The full report for one period (Admin). p_start: any day of the period; null = the latest finished one.
-- The report itself (no access check): used by performance_report (Admin) and the WhatsApp job (whatsapp.sql).
create or replace function private.perf_report(p_start date) returns jsonb
language plpgsql stable set search_path = public, private as $$
declare
  v_today date := private.today();
  v_cur date := private.perf_start(private.today());
  v_start date; v_end date; v_to date; v_pstart date; v_pend date;
  v_crm boolean := exists (select 1 from crm_snapshot where id = 1);
begin
  v_start := coalesce(private.perf_start(p_start), private.perf_start(v_cur - 1));
  if v_start > v_cur then v_start := v_cur; end if;
  v_end := private.perf_end(v_start);
  v_to := least(v_end, v_today);                       -- the current period counts "so far"
  v_pstart := private.perf_start(v_start - 1);
  v_pend := private.perf_end(v_pstart);
  return (
    with cur as (select * from private.perf_rows(v_start, v_to)),
    prev as (select id, rnk from private.perf_rows(v_pstart, v_pend)),
    crm as (select * from private.crm_leads()),
    hot as (select * from private.perf_hot()),
    j as (select cur.*, prev.rnk as prev_rnk,
                 case when v_crm then coalesce(crm.total_leads, 0) end as total_leads, case when v_crm then coalesce(crm.active_leads, 0) end as active_leads,
                 coalesce(hot.hot, 0) as hot
          from cur left join prev on prev.id = cur.id left join crm on crm.employee_id = cur.id left join hot on hot.employee_id = cur.id)
    select jsonb_build_object(
      'period', jsonb_build_object('start', v_start, 'end', v_end, 'to', v_to, 'current', v_start = v_cur,
                                   'label', private.perf_label(v_start, v_end)),
      'previous', jsonb_build_object('start', v_pstart, 'end', v_pend, 'label', private.perf_label(v_pstart, v_pend)),
      'periods', (select jsonb_agg(jsonb_build_object('start', s, 'end', private.perf_end(s), 'current', s = v_cur,
                                     'label', private.perf_label(s, private.perf_end(s))) order by s desc)
                  -- the current period, then 24 earlier ones (one fortnight back each time)
                  from (with recursive w(s, k) as (select v_cur, 0 union all select private.perf_start(w.s - 1), w.k + 1 from w where w.k < 24)
                        select s from w) p),
      'crm', (select jsonb_build_object('asOf', uploaded_at, 'total', total_rows) from crm_snapshot where id = 1),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'name', j.name)
          || private.perf_json(j.leads, j.total_leads, j.active_leads, j.hot, j.calls, j.visit_done, j.walk_in, j.total_done, j.revisits, j.converted, j.rnk, j.prev_rnk)
          order by j.rnk, j.name) from j), '[]'::jsonb),
      -- For the appreciation text: Top Closer, Visit Champion (Site Visits), Follow-up Star; 0 = skipped; ties by rank.
      'awards', (select coalesce(jsonb_agg(a.x order by a.o), '[]'::jsonb) from (
          select 1 as o, (select jsonb_build_object('key', 'closer', 'title', 'Top Closer', 'id', id, 'name', name, 'value', converted)
                          from j where converted > 0 order by converted desc, rnk, name limit 1) as x
          union all select 2, (select jsonb_build_object('key', 'visits', 'title', 'Visit Champion', 'id', id, 'name', name, 'value', visit_done)
                          from j where visit_done > 0 order by visit_done desc, rnk, name limit 1)
          union all select 3, (select jsonb_build_object('key', 'revisits', 'title', 'Follow-up Star', 'id', id, 'name', name, 'value', revisits)
                          from j where revisits > 0 order by revisits desc, rnk, name limit 1)
        ) a where a.x is not null),
      'note', coalesce((select note from performance_notes where period_start = v_start), '')));
end $$;

create or replace function public.performance_report(p_token text, p_start date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can see the Performance report.' using errcode = '42501'; end if;
  return private.perf_report(p_start);
end $$;

-- Admin: the appreciation note for a period (shown on the page, in the image and the copy text).
create or replace function public.performance_note_save(p_token text, p_start date, p_note text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can write the Performance note.' using errcode = '42501'; end if;
  if p_start is null then raise exception 'Pick the period.' using errcode = '22023'; end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  insert into performance_notes (period_start, note, updated_by, updated_at) values (private.perf_start(p_start), v_note, me.id, now())
  on conflict (period_start) do update set note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- An employee's own row and rank for the latest finished period (their dashboard). Not in Sales: null.
create or replace function public.performance_mine(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_start date := private.perf_start(private.perf_start(private.today()) - 1);
  v_end date; v_pstart date;
  v_crm boolean := exists (select 1 from crm_snapshot where id = 1);
begin
  if me.role <> 'Employee' or me.status <> 'Active' or private.dept_role(me) is distinct from 'sales' then return null; end if;
  v_end := private.perf_end(v_start);
  v_pstart := private.perf_start(v_start - 1);
  return (
    with cur as (select * from private.perf_rows(v_start, v_end)),
    prev as (select id, rnk from private.perf_rows(v_pstart, private.perf_end(v_pstart))),
    crm as (select * from private.crm_leads() where employee_id = me.id)
    select jsonb_build_object(
      'period', jsonb_build_object('start', v_start, 'end', v_end, 'label', private.perf_label(v_start, v_end)),
      'of', (select count(*) from cur),
      'row', private.perf_json(c.leads, case when v_crm then coalesce((select total_leads from crm), 0) end,
                               case when v_crm then coalesce((select active_leads from crm), 0) end,
                               (select count(*)::int from hot_clients h where h.employee_id = me.id and h.status = 'Active' and coalesce(h.temperature, 'Hot') = 'Hot'),
                               c.calls, c.visit_done, c.walk_in, c.total_done, c.revisits, c.converted, c.rnk, p.rnk))
    from cur c left join prev p on p.id = c.id where c.id = me.id);
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('performance_report','performance_note_save','performance_mine','crm_upload','crm_settings_get','crm_settings_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

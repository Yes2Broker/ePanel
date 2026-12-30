-- ===========================================================================
-- Travel allowance: extra kilometres (builder meeting or anything other than a Site Visit).
--   * Admin and HR add, edit and delete entries for any employee: Date, Employee, Project
--     (Site Visits project list, required), KM (0.1 to 500), Reason (required).
--   * Amount = KM x the employee's rate per km, saved with the entry (like visits). Changing
--     the employee takes the new person's rate; changing KM keeps the saved rate.
--   * Attendance > Travel allowance counts these with the Site Visit kilometres. Who sees
--     amounts is unchanged: Admin everyone, everyone else only their own. HR also gets the
--     list of extra entries to manage, without other people's rate / amount.
-- Run after sv_travelled_by.sql (re-run this file after re-running sv_travelled_by.sql,
-- travel_allowance.sql or closures.sql). Safe to re-run; deletes nothing.
-- ===========================================================================

create table if not exists ta_extra_km (
  id uuid primary key default gen_random_uuid(),
  employee_id text not null references employees(id) on update cascade,
  entry_date date not null,
  project_id uuid not null references lists_projects(id),
  km numeric(6,1) not null check (km >= 0.1 and km <= 500),
  reason text not null check (length(trim(reason)) between 1 and 500),
  rate_per_km numeric(8,2),
  amount numeric(10,2),
  created_by text references employees(id) on update cascade,
  created_at timestamptz not null default now(),
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz
);
create index if not exists ta_extra_km_emp_idx on ta_extra_km (employee_id, entry_date);
create index if not exists ta_extra_km_date_idx on ta_extra_km (entry_date);
alter table ta_extra_km enable row level security;

create or replace function private.ta_extra_amount() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.employee_id is distinct from old.employee_id or new.rate_per_km is null then
    new.rate_per_km := coalesce((select km_rate from employees where id = new.employee_id), 5);
  end if;
  new.amount := round(new.km * new.rate_per_km, 2);
  return new;
end $$;
drop trigger if exists ta_extra_amount on ta_extra_km;
create trigger ta_extra_amount before insert or update of km, employee_id, rate_per_km on ta_extra_km
  for each row execute function private.ta_extra_amount();

create or replace function private.ta_extra_manager(e public.employees) returns boolean
language sql stable as $$ select e.role in ('Admin', 'HR') $$;

-- Add (p.id empty) or change an entry. Admin / HR only.
create or replace function public.ta_extra_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_emp text := nullif(trim(coalesce(p ->> 'employeeId', '')), '');
  v_date date;
  v_proj uuid := nullif(p ->> 'projectId', '')::uuid;
  v_km numeric;
  v_reason text := trim(coalesce(p ->> 'reason', ''));
begin
  if not private.ta_extra_manager(me) then raise exception 'Only Admin and HR can add kilometres.' using errcode = '42501'; end if;
  begin v_date := (p ->> 'date')::date; exception when others then v_date := null; end;
  begin v_km := round((p ->> 'km')::numeric, 1); exception when others then v_km := null; end;
  if v_date is null then raise exception 'Pick the date.' using errcode = '22023'; end if;
  if v_date > private.today() then raise exception 'The date can''t be in the future.' using errcode = '22023'; end if;
  if v_emp is null or not exists (select 1 from employees where id = v_emp) then raise exception 'Pick the employee.' using errcode = '22023'; end if;
  if v_proj is null or not exists (select 1 from lists_projects where id = v_proj) then raise exception 'Pick the project.' using errcode = '22023'; end if;
  if v_km is null or v_km < 0.1 or v_km > 500 then raise exception 'Enter KM between 0.1 and 500.' using errcode = '22023'; end if;
  if v_reason = '' then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  if length(v_reason) > 500 then raise exception 'Keep the reason under 500 characters.' using errcode = '22023'; end if;
  if v_id is null then
    insert into ta_extra_km (employee_id, entry_date, project_id, km, reason, created_by)
    values (v_emp, v_date, v_proj, v_km, v_reason, me.id) returning id into v_id;
  else
    update ta_extra_km set employee_id = v_emp, entry_date = v_date, project_id = v_proj, km = v_km, reason = v_reason,
      updated_by = me.id, updated_at = now()
    where id = v_id;
    if not found then raise exception 'Entry not found.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.ta_extra_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.ta_extra_manager(me) then raise exception 'Only Admin and HR can delete kilometres.' using errcode = '42501'; end if;
  delete from ta_extra_km where id = p_id;
  if not found then raise exception 'Entry not found.' using errcode = 'P0002'; end if;
end $$;

-- Attendance > Travel allowance: one month. Admin: everyone, or p_employee. Everyone else
-- (HR too): only their own rows and total. Rows: Site Visits with km + extra entries.
-- Admin / HR also get 'extras' (every extra entry that month, for the manage list; rate and
-- amount only for Admin or the person's own) and the employee / project pickers.
create or replace function public.travel_allowance(p_token text, p_month date, p_employee text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_admin boolean := me.role = 'Admin';
  v_mgr boolean := private.ta_extra_manager(me);
  v_emp text := case when me.role = 'Admin' then nullif(trim(coalesce(p_employee, '')), '') else me.id end;
  v_list_emp text := case when v_mgr then nullif(trim(coalesce(p_employee, '')), '') else me.id end;
  v_from date := date_trunc('month', coalesce(p_month, private.today()))::date;
  v_to date := (date_trunc('month', coalesce(p_month, private.today())) + interval '1 month - 1 day')::date;
begin
  return jsonb_build_object(
    'admin', v_admin,
    'canAddKm', v_mgr,
    'rows', coalesce((
      select jsonb_agg(x.j order by x.d, x.c) from (
        select v.visit_date as d, v.created_at as c, jsonb_build_object(
          'id', v.id, 'kind', 'Visit', 'date', v.visit_date, 'employeeId', coalesce(v.travelled_by_id, v.done_by_id),
          'employee', coalesce((select name from employees where id = v.travelled_by_id), private.person_label(v.done_by_id, v.done_by_name)),
          'doneBy', private.person_label(v.done_by_id, v.done_by_name), 'group', v.group_name,
          'customer', v.customer_name,
          'projects', coalesce((select jsonb_agg(p.name order by x.n) from unnest(v.project_ids) with ordinality x(id, n) join lists_projects p on p.id = x.id), '[]'::jsonb),
          'km', v.km, 'rate', v.rate_per_km, 'amount', v.amount) as j
        from sv_visits v
        where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or coalesce(v.travelled_by_id, v.done_by_id) = v_emp)
        union all
        select t.entry_date, t.created_at, jsonb_build_object(
          'id', t.id, 'kind', 'Extra', 'date', t.entry_date, 'employeeId', t.employee_id, 'employee', e.name,
          'group', '', 'customer', t.reason, 'reason', t.reason,
          'projects', jsonb_build_array(p.name), 'km', t.km, 'rate', t.rate_per_km, 'amount', t.amount)
        from ta_extra_km t join employees e on e.id = t.employee_id join lists_projects p on p.id = t.project_id
        where t.entry_date between v_from and v_to and (v_emp is null or t.employee_id = v_emp)
      ) x), '[]'::jsonb),
    'total', coalesce((select sum(v.amount) from sv_visits v
                       where v.amount is not null and v.visit_date between v_from and v_to and (v_emp is null or coalesce(v.travelled_by_id, v.done_by_id) = v_emp)), 0)
           + coalesce((select sum(t.amount) from ta_extra_km t
                       where t.entry_date between v_from and v_to and (v_emp is null or t.employee_id = v_emp)), 0),
    'extras', case when v_mgr then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'date', t.entry_date, 'employeeId', t.employee_id, 'employee', e.name, 'projectId', t.project_id, 'project', p.name,
        'km', t.km, 'reason', t.reason,
        'rate', case when v_admin or t.employee_id = me.id then t.rate_per_km end,
        'amount', case when v_admin or t.employee_id = me.id then t.amount end,
        'addedBy', (select name from employees where id = coalesce(t.updated_by, t.created_by)))
        order by t.entry_date desc, t.created_at desc)
      from ta_extra_km t join employees e on e.id = t.employee_id join lists_projects p on p.id = t.project_id
      where t.entry_date between v_from and v_to and (v_list_emp is null or t.employee_id = v_list_emp)), '[]'::jsonb) else '[]'::jsonb end,
    'employees', case when v_mgr then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.name)
                                                from employees e where e.status = 'Active' and e.role <> 'Admin'), '[]'::jsonb) else '[]'::jsonb end,
    'projects', case when v_mgr then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by lower(p.name))
                                               from lists_projects p where p.status = 'Active'), '[]'::jsonb) else '[]'::jsonb end);
end $$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('ta_extra_save', 'ta_extra_delete', 'travel_allowance')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
revoke execute on all functions in schema private from public, anon, authenticated;

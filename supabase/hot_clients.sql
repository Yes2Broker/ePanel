-- ===========================================================================
-- Hot clients: customers an employee expects to close soon. Kept up to date
-- from the daily report form or the Daily Reports → Hot clients tab.
-- Run AFTER functions.sql, reports.sql and builder.sql.
-- Safe to re-run: it only creates what's missing and replaces functions.
--
-- Access: an employee (with a daily report permission) sees and changes only
-- their own; HR and Admin see and change everyone's. Phone numbers stay in the
-- panel: they're returned only to the client's owner and HR/Admin, and are
-- never part of the report summary / WhatsApp text.
-- ===========================================================================

create table if not exists hot_clients (
  id uuid primary key default gen_random_uuid(),
  employee_id text not null references employees(id) on update cascade,
  customer_name text not null check (length(trim(customer_name)) > 0),
  customer_phone text not null check (customer_phone ~ '^[0-9]{10}$'),
  project_id uuid references builder_projects(id) on delete set null,
  project_name text,
  expected_closure_date date not null,
  remarks text,
  status text not null default 'Active' check (status in ('Active','Closed-Won','Lost')),
  created_at timestamptz not null default now(),
  created_by text references employees(id) on update cascade,
  updated_at timestamptz,
  updated_by text references employees(id) on update cascade,
  closed_at timestamptz
);
create index if not exists hot_clients_emp_idx on hot_clients (employee_id, status);
-- Lead type: Hot (closing soon) or Warm. Existing rows become Hot.
alter table hot_clients add column if not exists temperature text not null default 'Hot';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hot_clients_temperature_check') then
    alter table hot_clients add constraint hot_clients_temperature_check check (temperature in ('Hot','Warm'));
  end if;
end $$;

create table if not exists hot_client_changes (
  id bigint generated always as identity primary key,
  client_id uuid not null references hot_clients(id) on delete cascade,
  field text not null,
  old_value text,
  new_value text,
  changed_by text references employees(id) on update cascade,
  changed_at timestamptz not null default now()
);
create index if not exists hot_client_changes_idx on hot_client_changes (client_id, changed_at);

-- What each hot client looked like before a daily report changed it (null =
-- added in that report), so deleting the report can undo those changes.
create table if not exists hot_client_report_snaps (
  report_id uuid not null references sales_reports(id) on delete cascade,
  client_id uuid not null references hot_clients(id) on delete cascade,
  before jsonb,
  primary key (report_id, client_id)
);
alter table hot_client_report_snaps enable row level security;
revoke all on hot_client_report_snaps from anon, authenticated;

-- The project now comes from Lists (the lists_projects table), not Builder Data or Daily Reports. project_name only
-- keeps "Resale property" / "Resale – note" (and old text not in Lists yet, see lists.sql).
alter table hot_clients add column if not exists list_project_id uuid references lists_projects(id);

alter table hot_clients enable row level security;
alter table hot_client_changes enable row level security;
revoke all on hot_clients, hot_client_changes from anon, authenticated;

-- May this person keep hot clients at all? (a daily report permission, or HR/Admin)
create or replace function private.hc_allowed(e employees) returns boolean
language sql stable set search_path = public, private as $$
  select private.is_manager(e)
      or coalesce((private.permissions_json(e) ->> 'normalReport')::boolean, false)
      or coalesce((private.permissions_json(e) ->> 'soleSelling')::boolean, false)
$$;

create or replace function private.hc_project_name(p_id uuid, p_text text) returns text
language sql stable set search_path = public as $$
  select coalesce((select name from lists_projects where id = p_id), p_text, '')
$$;

create or replace function private.hc_json(h hot_clients) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', h.id, 'employeeId', h.employee_id, 'employeeName', (select name from employees where id = h.employee_id),
    'name', h.customer_name, 'phone', h.customer_phone,
    'projectId', h.list_project_id, 'projectInLists', h.list_project_id is not null or h.project_name is null or h.project_name like 'Resale%', 'project', private.hc_project_name(h.list_project_id, h.project_name),
    'expectedDate', h.expected_closure_date, 'remarks', coalesce(h.remarks, ''), 'status', h.status, 'temperature', h.temperature,
    'createdAt', h.created_at, 'updatedAt', h.updated_at,
    'closedOn', case when h.closed_at is null then null else (h.closed_at at time zone private.tz())::date end)
$$;

-- Add / change one hot client (shared by the tab and the report form).
-- p: {id?, employeeId?, name, phone, projectId?, project?, expectedDate, remarks?, status?, temperature?}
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

-- ===========================================================================
-- Public functions
-- ===========================================================================
-- Mine (employee) or everyone's / one person's (HR, Admin). All statuses.
create or replace function public.hot_clients_list(p_token text, p_employee text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(v_me);
begin
  if not private.hc_allowed(v_me) then raise exception 'Hot clients need the daily report permission.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(private.hc_json(h) order by h.status <> 'Active', h.temperature <> 'Hot', h.expected_closure_date, h.customer_name)
    from hot_clients h
    where (case when v_mgr then p_employee is null or h.employee_id = p_employee else h.employee_id = v_me.id end)
  ), '[]'::jsonb);
end $$;

create or replace function public.hot_client_save(p_token text, p_data jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  v_id uuid := private.hc_apply(v_me, p_data);
begin
  return (select private.hc_json(h) from hot_clients h where id = v_id);
end $$;

create or replace function public.hot_client_history(p_token text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  v_owner text := (select employee_id from hot_clients where id = p_id);
begin
  if v_owner is null or (v_owner <> v_me.id and not private.is_manager(v_me)) then
    raise exception 'Hot client not found.' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('field', c.field, 'old', c.old_value, 'new', c.new_value,
             'by', (select name from employees where id = c.changed_by), 'at', c.changed_at) order by c.changed_at desc, c.id desc)
    from hot_client_changes c where c.client_id = p_id), '[]'::jsonb);
end $$;

-- Active projects from Lists for the picker (names only). Builder Data is not used here.
create or replace function public.hot_client_projects(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
begin
  if not private.hc_allowed(v_me) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by lower(name)) from lists_projects where status = 'Active'), '[]'::jsonb);
end $$;

-- Report + its hot client changes in one save (all or nothing).
create or replace function public.save_sales_report_hot(
  p_token text, p_report_id uuid, p_employee_id text, p_type text, p_project uuid, p_date date, p_payload jsonb, p_hot jsonb
) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  v_saved jsonb := public.save_sales_report(p_token, p_report_id, p_employee_id, p_type, p_project, p_date, p_payload);
  v_report uuid := (v_saved ->> 'id')::uuid;
  v_item jsonb;
  v_id uuid;
begin
  for v_item in select * from jsonb_array_elements(coalesce(p_hot, '[]'::jsonb)) loop
    v_id := nullif(v_item ->> 'id', '')::uuid;
    -- Remember how it was before this report first changed it.
    if v_id is not null then
      insert into hot_client_report_snaps (report_id, client_id, before)
      select v_report, h.id, to_jsonb(h) from hot_clients h where h.id = v_id
      on conflict do nothing;
    end if;
    -- New clients belong to the report's person (HR/Admin filing for someone).
    v_id := private.hc_apply(v_me, v_item || jsonb_build_object('employeeId', v_saved ->> 'employeeId'));
    insert into hot_client_report_snaps (report_id, client_id, before) values (v_report, v_id, null) on conflict do nothing;
  end loop;
  return v_saved;
end $$;

-- A daily report was deleted: undo the hot-client changes saved with it
-- (clients added in it are removed; changed ones go back to how they were).
create or replace function private.hc_undo_report(p_report uuid) returns void
language plpgsql volatile set search_path = public, private as $$
declare
  sn hot_client_report_snaps;
  b hot_clients;
begin
  for sn in select * from hot_client_report_snaps where report_id = p_report loop
    if sn.before is null then
      delete from hot_clients where id = sn.client_id;
    else
      b := jsonb_populate_record(null::hot_clients, sn.before);
      update hot_clients set customer_name = b.customer_name, customer_phone = b.customer_phone, project_id = b.project_id,
        project_name = b.project_name, expected_closure_date = b.expected_closure_date, remarks = b.remarks, status = b.status,
        temperature = b.temperature, closed_at = b.closed_at, updated_at = now()
      where id = sn.client_id;
      insert into hot_client_changes (client_id, field, new_value) values (sn.client_id, 'Undone', 'Daily report deleted');
    end if;
  end loop;
  delete from hot_client_report_snaps where report_id = p_report;
end $$;

-- The hot & warm block of a report: clients active that day, and clients closed /
-- lost that day. No phone numbers (the summary is shared; phones stay in the panel).
-- Only the report's owner and HR/Admin can call this.
-- The hot & warm block of a report as of p_as_of: clients that existed then and
-- weren't booked / not interested before it (with their CURRENT details), and
-- the ones booked / not interested on the report day itself. No phone numbers.
create or replace function private.hc_block(r sales_reports, p_as_of timestamptz) returns jsonb
language sql stable set search_path = public, private as $$
  with day as (select (r.report_date::timestamp at time zone private.tz()) as s,
                      ((r.report_date + 1)::timestamp at time zone private.tz()) as e)
  select jsonb_build_object(
    'active', coalesce((select jsonb_agg(jsonb_build_object('name', h.customer_name,
        'project', private.hc_project_name(h.list_project_id, h.project_name),
        'expectedDate', h.expected_closure_date, 'remarks', coalesce(h.remarks, ''), 'temperature', h.temperature)
        order by h.temperature <> 'Hot', h.expected_closure_date, h.customer_name)
      from hot_clients h where h.employee_id = r.employee_id and h.created_at < p_as_of
        and (h.status = 'Active' or h.closed_at >= p_as_of)), '[]'::jsonb),
    'won', coalesce((select jsonb_agg(jsonb_build_object('name', h.customer_name,
        'project', private.hc_project_name(h.list_project_id, h.project_name)) order by h.closed_at)
      from hot_clients h, day where h.employee_id = r.employee_id and h.status = 'Closed-Won'
        and h.closed_at >= day.s and h.closed_at < least(day.e, p_as_of)), '[]'::jsonb),
    'lost', coalesce((select jsonb_agg(jsonb_build_object('name', h.customer_name,
        'project', private.hc_project_name(h.list_project_id, h.project_name)) order by h.closed_at)
      from hot_clients h, day where h.employee_id = r.employee_id and h.status = 'Lost'
        and h.closed_at >= day.s and h.closed_at < least(day.e, p_as_of)), '[]'::jsonb))
$$;

-- Frozen copy of the block once the report's day is over, so later edits never
-- change old reports. Late reports (filed after their day) freeze at filing.
alter table sales_reports add column if not exists hot_snapshot jsonb;
alter table sales_reports add column if not exists hot_snapshot_at timestamptz;

create or replace function private.hc_snapshot(p_report uuid, p_as_of timestamptz) returns jsonb
language plpgsql volatile set search_path = public, private as $$
declare
  r sales_reports;
  v jsonb;
begin
  select * into r from sales_reports where id = p_report for update;
  if not found then return null; end if;
  if r.hot_snapshot is not null then return r.hot_snapshot; end if;
  v := private.hc_block(r, p_as_of);
  update sales_reports set hot_snapshot = v, hot_snapshot_at = now() where id = p_report;
  return v;
end $$;

-- Every live report whose day has ended and has no snapshot yet (the 30-minute
-- cron calls this; also the one-time backfill below). Returns how many.
create or replace function private.hc_snapshot_due() returns int
language plpgsql volatile set search_path = public, private as $$
declare
  r record;
  n int := 0;
begin
  for r in select id, report_date from sales_reports
           where deleted_at is null and hot_snapshot is null and report_date < private.today() loop
    perform private.hc_snapshot(r.id, (r.report_date + 1)::timestamp at time zone private.tz());
    n := n + 1;
  end loop;
  return n;
end $$;

-- Filed after its day was over (a late / past-date report): freeze the list as it is now.
create or replace function private.hc_snapshot_late() returns trigger
language plpgsql security definer set search_path = public, private as $$
begin
  if new.report_date < private.today() and new.hot_snapshot is null then
    new.hot_snapshot := private.hc_block(new, now());
    new.hot_snapshot_at := now();
  end if;
  return new;
end $$;
drop trigger if exists sales_reports_hot_snapshot on sales_reports;
create trigger sales_reports_hot_snapshot before insert on sales_reports
  for each row execute function private.hc_snapshot_late();

-- Summary block: live during the report's day; frozen afterwards.
create or replace function public.hot_clients_for_report(p_token text, p_report_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  r sales_reports;
begin
  select * into r from sales_reports where id = p_report_id and deleted_at is null;
  if not found or (r.employee_id <> v_me.id and not private.is_manager(v_me)) then
    raise exception 'Report not found.' using errcode = 'P0002';
  end if;
  if r.hot_snapshot is not null then return r.hot_snapshot; end if;
  if r.report_date < private.today() then
    -- Day over but the cron hasn't run yet: freeze it now (as of the end of that day).
    return private.hc_snapshot(r.id, (r.report_date + 1)::timestamp at time zone private.tz());
  end if;
  return private.hc_block(r, now());
end $$;

-- One-time backfill: every existing past report gets a snapshot of the current list.
select private.hc_snapshot_due();

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hot_clients_list','hot_client_save','hot_client_history','hot_client_projects','save_sales_report_hot','hot_clients_for_report')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

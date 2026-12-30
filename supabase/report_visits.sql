-- ===========================================================================
-- Daily Reports -> "Site visits" tab: every site visit marked done in a daily report
-- ("Site visit done"), plus Sole Selling walk-ins (labelled Walk-in).
-- Access: an employee sees only their own; HR and Admin see everyone's.
-- Run AFTER reports.sql and hot_clients.sql. Safe to re-run: only replaces a function.
-- Reads only; changes no data.
-- ===========================================================================

create or replace function public.report_visits_list(p_token text, p_from date, p_to date, p_employee text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  v_mgr boolean := private.is_manager(v_me);
  v_to date := coalesce(p_to, private.today());
  v_from date := coalesce(p_from, date_trunc('month', coalesce(p_to, private.today()))::date);
begin
  if v_from > v_to then raise exception 'The start date is after the end date.' using errcode = '22023'; end if;
  if v_to - v_from > 400 then raise exception 'Pick at most about a year at a time.' using errcode = '22023'; end if;
  if not v_mgr and not private.hc_allowed(v_me) then
    raise exception 'Site visits need a daily report permission.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.d desc, x.who, x.t nulls last, x.client)
    from (
      -- Site visits done (entered in the report's "Site visit done").
      select coalesce(r.report_date, a.action_date) as d, e.name as who, nullif(a.done_time, '') as t, a.client_name as client,
             jsonb_build_object('id', a.id, 'date', coalesce(r.report_date, a.action_date), 'employeeId', a.employee_id, 'employee', e.name,
               'report', case when a.report_type = 'Sole Selling' then 'Sole Selling' || coalesce(' – ' || p.name, '') else a.report_type end,
               'client', a.client_name, 'time', nullif(a.done_time, ''), 'type', 'Visit', 'reportId', r.id) as j
      from visit_actions a
      join employees e on e.id = a.employee_id
      left join sales_reports r on r.id = a.report_id
      left join projects p on p.id = a.project_id
      where a.action = 'done' and (r.id is null or r.deleted_at is null)
        and coalesce(r.report_date, a.action_date) between v_from and v_to
        and (case when v_mgr then p_employee is null or a.employee_id = p_employee else a.employee_id = v_me.id end)
      union all
      -- Sole Selling walk-ins.
      select r.report_date, e.name, null, w.client_name,
             jsonb_build_object('id', w.id, 'date', r.report_date, 'employeeId', r.employee_id, 'employee', e.name,
               'report', 'Sole Selling' || coalesce(' – ' || p.name, ''), 'client', w.client_name, 'time', null, 'type', 'Walk-in', 'reportId', r.id)
      from walk_ins w
      join sales_reports r on r.id = w.report_id and r.deleted_at is null
      join employees e on e.id = r.employee_id
      left join projects p on p.id = r.project_id
      where r.report_date between v_from and v_to
        and (case when v_mgr then p_employee is null or r.employee_id = p_employee else r.employee_id = v_me.id end)
    ) x
  ), '[]'::jsonb);
end $$;

revoke execute on function public.report_visits_list(text, date, date, text) from public;
grant execute on function public.report_visits_list(text, date, date, text) to anon, authenticated;

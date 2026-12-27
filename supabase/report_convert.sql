-- ===========================================================================
-- Admin: turn a Normal daily report into a Sole Selling report (for someone who
-- filed a Normal report because their Sole Selling access wasn't given yet).
--
--   * The report keeps its numbers, date, person and history; only its type and project change.
--   * Visits booked in that report move with it (they show up in that project's
--     Sole Selling reports from then on). Actions on visits booked in other reports stay
--     on those visits.
--   * Optional: also give the person Sole Selling access to that project.
--   * Logged in the report's history and the person is notified.
--
-- Run after reports.sql (and notifications.sql). Safe to re-run: it only replaces this
-- function. Changes no data by itself.
-- ===========================================================================

create or replace function public.convert_sales_report(p_token text, p_report_id uuid, p_project_id uuid, p_give_access boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_me employees := private.session_employee(p_token);
  r sales_reports;
  v_project projects;
  v_title text;
begin
  if v_me.role <> 'Admin' then
    raise exception 'Only an Admin can change a report''s type.' using errcode = '42501';
  end if;
  select * into r from sales_reports where id = p_report_id for update;
  if not found or r.deleted_at is not null then raise exception 'Report not found.' using errcode = 'P0002'; end if;
  if r.report_type <> 'Normal' then raise exception 'This report is already a Sole Selling report.' using errcode = '22023'; end if;
  select * into v_project from projects where id = p_project_id;
  if not found then raise exception 'Pick the project.' using errcode = '22023'; end if;
  if exists (select 1 from sales_reports x where x.employee_id = r.employee_id and x.report_date = r.report_date and x.deleted_at is null
               and x.report_type = 'Sole Selling' and x.project_id = v_project.id) then
    raise exception '% already has a Sole Selling – % report for %. Delete one of them first.',
      (select name from employees where id = r.employee_id), v_project.name, to_char(r.report_date, 'DD Mon YYYY') using errcode = '23505';
  end if;

  update sales_reports set report_type = 'Sole Selling', project_id = v_project.id, updated_at = now(), updated_by = v_me.id where id = r.id;
  update site_visits set report_type = 'Sole Selling', project_id = v_project.id where booked_report_id = r.id;
  update visit_actions set report_type = 'Sole Selling', project_id = v_project.id where report_id = r.id;
  perform private.recompute_report(r.id);

  if coalesce(p_give_access, false) then
    insert into employee_permissions (employee_id, module, enabled) values (r.employee_id, 'soleSelling', true)
    on conflict (employee_id, module) do update set enabled = true;
    insert into employee_projects (employee_id, project_id) values (r.employee_id, v_project.id) on conflict do nothing;
  end if;

  v_title := private.report_title('Sole Selling', v_project.id);
  insert into report_changes (report_id, changed_by, field, old_value, new_value) values (r.id, v_me.id, 'Report', 'Normal', v_title);
  if r.employee_id <> v_me.id then
    perform private.notify(r.employee_id, 'report_changed', 'Report changed',
      format('%s changed your Normal report for %s to %s.', v_me.name, to_char(r.report_date, 'Dy FMDD Mon'), v_title), '/reports');
  end if;
  return private.report_row_json((select x from sales_reports x where x.id = r.id));
end $$;

revoke execute on function public.convert_sales_report(text, uuid, uuid, boolean) from public;
grant execute on function public.convert_sales_report(text, uuid, uuid, boolean) to anon, authenticated;

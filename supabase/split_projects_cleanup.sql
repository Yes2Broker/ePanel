-- ===========================================================================
-- Split projects, step 2 (run AFTER split_projects.sql, once you've checked).
-- Removes rows from the Daily Reports projects table that no Daily Reports data uses.
-- Kept: Amrut Orchid, Vrundavan Skyview, Nandanvan by Jay Pandya, and every project
-- with a Sole Selling permission, a report (incl. deleted ones), a scheduled visit or a
-- visit action. Report data is not changed. The Lists page keeps its own copy of every
-- name (lists_projects), so nothing disappears from Hot & warm clients or Site Visits.
--
-- Preview first (what would be removed):
--   select name from projects p
--   where lower(trim(name)) not in ('amrut orchid','vrundavan skyview','nandanvan by jay pandya')
--     and not exists (select 1 from employee_projects x where x.project_id = p.id)
--     and not exists (select 1 from sales_reports x where x.project_id = p.id)
--     and not exists (select 1 from site_visits x where x.project_id = p.id)
--     and not exists (select 1 from visit_actions x where x.project_id = p.id)
--   order by name;
-- Safe to re-run (removes nothing more once done).
-- ===========================================================================
do $$
declare
  other text;
begin
  -- Stop if hot clients / Site Visits still link to this table (split_projects.sql not run),
  -- or anything else unexpected points at it.
  select string_agg(conrelid::regclass::text, ', ') into other from pg_constraint
  where contype = 'f' and confrelid = 'projects'::regclass
    and conrelid not in ('employee_projects'::regclass, 'sales_reports'::regclass, 'site_visits'::regclass, 'visit_actions'::regclass);
  if other is not null then
    raise exception 'Not removing anything: % still link(s) to projects. Run split_projects.sql first.', other;
  end if;
  delete from projects p
  where lower(trim(name)) not in ('amrut orchid','vrundavan skyview','nandanvan by jay pandya')
    and not exists (select 1 from employee_projects x where x.project_id = p.id)
    and not exists (select 1 from sales_reports x where x.project_id = p.id)
    and not exists (select 1 from site_visits x where x.project_id = p.id)
    and not exists (select 1 from visit_actions x where x.project_id = p.id);
end $$;

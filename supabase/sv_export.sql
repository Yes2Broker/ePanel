-- ===========================================================================
-- Site Visits: "Export for Analytics" (Admin only; it has full phone numbers).
-- Every visit, all dates, oldest first, for the ticked groups (p_groups; empty / null = all). Names follow
-- the "Others" rule (inactive / no employee -> "Others"). The panel turns this into
-- the CSV: Date,Visit Done By,CustomerName,Mobile No.,Location,Visited Project,Source
-- Returns { rows: [[...]], filter: [{id, label}] (every group) }.
-- Run after closures.sql. Safe to re-run.
-- ===========================================================================
drop function if exists public.sv_export_analytics(text, uuid);   -- the one-group version (a function, no data)
create or replace function public.sv_export_analytics(p_token text, p_groups uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can export Site Visits for analytics.' using errcode = '42501'; end if;
  return jsonb_build_object('rows', coalesce((
    select jsonb_agg(jsonb_build_array(
      v.visit_date,
      private.person_label(v.done_by_id, v.done_by_name),
      v.customer_name,
      v.mobile,
      coalesce((select name from list_items where id = v.location_id), v.locality, ''),
      array_to_string(array(select p.name from unnest(v.project_ids) with ordinality x(id, n) join lists_projects p on p.id = x.id order by x.n) || v.projects, ', '),
      coalesce((select name from list_items where id = v.source_id), v.source, '')
    ) order by v.visit_date, v.created_at)
    from sv_visits v
    where coalesce(cardinality(p_groups), 0) = 0 or v.group_id = any (p_groups)), '[]'::jsonb),
    'filter', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'label', g.name) order by g.name) from sv_groups g), '[]'::jsonb));
end $$;

revoke execute on function public.sv_export_analytics(text, uuid[]) from public;
grant execute on function public.sv_export_analytics(text, uuid[]) to anon, authenticated;

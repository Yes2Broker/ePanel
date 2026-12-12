-- ===========================================================================
-- "Export for Analytics" for Closures and Hot & warm clients (Admin only: full phone numbers).
-- Same pattern as Site Visits (sv_export.sql): every row, all dates, oldest first; the panel
-- writes the CSV. Each function returns { rows: [[...strings in column order]], filter: [{id, label}] }.
--   closures_export_analytics(token, owners[]) -> conversions_<all|name|selected>_<date>.csv
--   hot_leads_export_analytics(token, users[])  -> hot_leads_<all|name|selected>_<date>.csv
-- Names follow the "Others" rule (inactive / no employee -> "Others").
-- Filters are lists (checkboxes): p_owners / p_users, empty or null = all.
-- Run after closures_v2.sql. Safe to re-run.
-- ===========================================================================
drop function if exists public.closures_export_analytics(text, text);   -- one-person versions (functions, no data)
drop function if exists public.hot_leads_export_analytics(text, text);
drop function if exists public.hot_leads_export_analytics(text, text[]);   -- before the status filter

create or replace function private.ddmmyyyy(d date) returns text
language sql immutable as $$ select coalesce(to_char(d, 'DD/MM/YYYY'), '') $$;

-- Filter choices (checkboxes): every active person who appears, by id, plus one "Others" (id '__others')
-- for everyone inactive and rows with no employee.
create or replace function private.export_people(p_ids text[]) returns jsonb
language sql stable set search_path = public, private as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'label', private.person_label(x.id, null)) order by private.person_label(x.id, null), x.id)
                   from (select distinct unnest(p_ids) as id) x where private.person_label(x.id, null) <> 'Others'), '[]'::jsonb)
      || case when exists (select 1 from unnest(p_ids) x(id) where private.person_label(x.id, null) = 'Others')
              then jsonb_build_array(jsonb_build_object('id', '__others', 'label', 'Others')) else '[]'::jsonb end
$$;

-- Is this person among the ticked ones? (empty / null list = everyone; '__others' = every "Others")
create or replace function private.export_pick(p_id text, p_list text[]) returns boolean
language sql stable set search_path = public, private as $$
  select coalesce(cardinality(p_list), 0) = 0 or p_id = any (p_list)
      or ('__others' = any (p_list) and private.person_label(p_id, null) = 'Others')
$$;

-- Closures -> "conversions". Columns:
-- FirstName,LastName,Country ISD Code,Mobile No.,Email Id,Project Name,Property For,Property,Property Type,
-- Property Location,Status Name,Converted Date,Source Name,Owner Name,Created Date,Next Reminder Date,
-- Latest Site Visit Done Date,Total Visited Projects Name,Site Visit Done Count,IsSiteVisitDone,Make Call Count
create or replace function public.closures_export_analytics(p_token text, p_owners text[]) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can export Closures for analytics.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_array(
        split_part(btrim(c.full_name), ' ', 1),
        btrim(substr(btrim(c.full_name), length(split_part(btrim(c.full_name), ' ', 1)) + 1)),
        coalesce(nullif(c.isd, ''), '91'),
        c.mobile,
        coalesce(c.email, ''),
        coalesce((select name from lists_projects where id = c.project_id), c.project_text, ''),
        case c.property_for when 'Rent' then 'NeedOnRent' else 'Buy' end,
        coalesce(c.property, ''),
        coalesce(c.property_type, ''),
        coalesce((select name from list_items where id = c.location_id), ''),
        'Converted',
        private.ddmmyyyy(c.closure_date),
        coalesce((select name from list_items where id = c.source_id), ''),
        private.person_label(c.owner_id, c.owner_name),
        private.ddmmyyyy(c.created_date),
        private.ddmmyyyy(c.next_reminder_date),
        private.ddmmyyyy(c.last_visit_date),
        coalesce(c.visited_projects_text, ''),
        coalesce(c.visit_count::text, ''),
        case when c.site_visit_done is null then '' when c.site_visit_done then 'Yes' else 'No' end,
        coalesce(c.call_count::text, '')
      ) order by c.closure_date, c.created_at)
      from closures c
      where private.export_pick(c.owner_id, p_owners)), '[]'::jsonb),
    'filter', private.export_people(array(select owner_id from closures)));
end $$;

-- Hot & warm clients -> "hot leads". Columns: Name,Mobile No.,Activity Title,Activity Details,Locations,User,Created Date
-- Activity Details: "Buy: <project>, (<Hot|Warm>), Description: <remarks>" (+ " – Booked" / " – Not interested";
-- with no remarks just "Description: Booked" / "Description: Not interested").
-- The table has no buy / rent or location of its own: every client is "Buy" (projects and resale), and
-- Locations is the project's Lists location when it has one.
-- p_statuses: 'Active' / 'Closed-Won' / 'Lost' (empty / null = all; the panel ticks only Active by default).
create or replace function public.hot_leads_export_analytics(p_token text, p_users text[], p_statuses text[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can export Hot & warm clients for analytics.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_array(
        h.customer_name,
        h.customer_phone,
        'Changed Property Status',
        'Buy: ' || coalesce(nullif(private.hc_project_name(h.list_project_id, h.project_name), ''), '-')
          -- Hot / Warm while active; the real status once it's closed.
          || ', (' || case h.status when 'Lost' then 'Lost' when 'Closed-Won' then 'Won' else coalesce(h.temperature, 'Hot') end || '), Description:'
          -- notes and the label, joined by " – "; either may be missing (no stray spaces or dashes)
          || coalesce(' ' || nullif(concat_ws(' – ', nullif(btrim(h.remarks), ''),
                case h.status when 'Closed-Won' then 'Booked' when 'Lost' then 'Not interested' end), ''), ''),
        coalesce((select l.name from lists_projects p join list_items l on l.id = p.location_id where p.id = h.list_project_id), ''),
        private.person_label(coalesce(h.created_by, h.employee_id), null),
        to_char(h.created_at at time zone 'Asia/Kolkata', 'DD/MM/YYYY HH12:MI:SS AM')
      ) order by h.created_at)
      from hot_clients h
      where private.export_pick(coalesce(h.created_by, h.employee_id), p_users)
        and (coalesce(cardinality(p_statuses), 0) = 0 or h.status = any (p_statuses))), '[]'::jsonb),
    'filter', private.export_people(array(select coalesce(created_by, employee_id) from hot_clients)));
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.closures_export_analytics(text, text[]) from public;
grant execute on function public.closures_export_analytics(text, text[]) to anon, authenticated;
revoke execute on function public.hot_leads_export_analytics(text, text[], text[]) from public;
grant execute on function public.hot_leads_export_analytics(text, text[], text[]) to anon, authenticated;

-- ===========================================================================
-- Daily Reports: "Total Visit Done" and the two conversions.
--   Total Visit Done        = Site Visit Done + Walk In Done
--   Site Visit Conversion % = Total Visit Done / Calls Made x 100   (was Site Visit Done / Calls Made)
--   Closure Conversion %    = Bookings / Total Visit Done x 100     (was Bookings / Site Visit Done)
--   A divisor of 0 gives 0.0%; one decimal place (private.pct). Day and MTD use the same function.
-- Only this function changes (no data). Same change is in reports.sql. Safe to re-run.
-- ===========================================================================
-- Totals + conversions for a person's reports of one type/project in a date range.
create or replace function private.report_totals(p_emp text, p_type text, p_project uuid, p_from date, p_to date) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'leads', coalesce(sum(leads), 0), 'calls', coalesce(sum(calls), 0), 'positive', coalesce(sum(positive), 0),
    'scheduled', coalesce(sum(scheduled), 0), 'done', coalesce(sum(done), 0), 'tokens', coalesce(sum(tokens), 0),
    'walkIn', coalesce(sum(walk_in), 0),
    -- Total Visit Done = Site Visit Done + Walk In Done; both conversions use it.
    'totalDone', coalesce(sum(done), 0) + coalesce(sum(walk_in), 0),
    'siteVisitConversion', private.pct(coalesce(sum(done), 0) + coalesce(sum(walk_in), 0), coalesce(sum(calls), 0)),
    'closureConversion', private.pct(coalesce(sum(tokens), 0), coalesce(sum(done), 0) + coalesce(sum(walk_in), 0))
  )
  from sales_reports
  where deleted_at is null and (p_emp is null or employee_id = p_emp) and report_type = p_type
    and project_id is not distinct from p_project and report_date between p_from and p_to
$$;

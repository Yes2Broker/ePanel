-- ===========================================================================
-- Performance: a fortnight report (1-15 and 16-month end) to motivate the team.
-- One row per active employee (not Admin):
--   Leads      = Fresh Leads Received (Daily Reports, all report types) in the period
--   Calls      = Calls Made (Daily Reports)
--   Visits     = Site Visits of type "First visit" done by the employee, visit date in the period
--   Revisits   = Site Visits of type "Revisit" (same rules)
--   Converted  = Closures owned by the employee, closure date in the period
--   Visit Rate % = Visits / Leads; Revisit Rate % = Revisits / Visits;
--   Closure Rate % = Converted / (Visits + Revisits); 1 decimal, 0.0% when the divisor is 0.
--   Rank: Converted, then Visits, then Revisits (equal on all three = same rank).
-- Visit types are matched by their fixed meaning in Lists (first / revisit), so renames don't matter.
-- Full report: Admin only (performance_report). Everyone else: only their own row (performance_mine).
-- Safe to re-run; deletes nothing.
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

-- Everything for one date range, one row per active non-Admin employee, ranked.
create or replace function private.perf_rows(p_from date, p_to date)
returns table (id text, name text, leads int, calls int, visits int, revisits int, converted int, rnk int)
language sql stable set search_path = public, private as $$
  with e as (select e.id, e.name from employees e where e.status = 'Active' and e.role <> 'Admin'),
  r as (select employee_id, sum(leads) as leads, sum(calls) as calls from sales_reports
        where deleted_at is null and report_date between p_from and p_to group by employee_id),
  v as (select v.done_by_id,
               count(*) filter (where coalesce(li.role, case v.visit_type when 'First visit' then 'first' when 'Revisit' then 'revisit' end) = 'first') as visits,
               count(*) filter (where coalesce(li.role, case v.visit_type when 'First visit' then 'first' when 'Revisit' then 'revisit' end) = 'revisit') as revisits
        from sv_visits v left join list_items li on li.id = v.type_id
        where v.visit_date between p_from and p_to and v.done_by_id is not null group by v.done_by_id),
  c as (select owner_id, count(*) as converted from closures where closure_date between p_from and p_to and owner_id is not null group by owner_id),
  t as (select e.id, e.name, coalesce(r.leads, 0)::int as leads, coalesce(r.calls, 0)::int as calls,
               coalesce(v.visits, 0)::int as visits, coalesce(v.revisits, 0)::int as revisits, coalesce(c.converted, 0)::int as converted
        from e left join r on r.employee_id = e.id left join v on v.done_by_id = e.id left join c on c.owner_id = e.id)
  select t.*, (rank() over (order by t.converted desc, t.visits desc, t.revisits desc))::int from t
$$;

-- The full report for one period (Admin). p_start: any day of the period; null = the latest finished one.
create or replace function public.performance_report(p_token text, p_start date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_today date := private.today();
  v_cur date := private.perf_start(private.today());
  v_start date; v_end date; v_to date; v_pstart date; v_pend date;
begin
  if me.role <> 'Admin' then raise exception 'Only Admin can see the Performance report.' using errcode = '42501'; end if;
  v_start := coalesce(private.perf_start(p_start), private.perf_start(v_cur - 1));
  if v_start > v_cur then v_start := v_cur; end if;
  v_end := private.perf_end(v_start);
  v_to := least(v_end, v_today);                       -- the current period counts "so far"
  v_pstart := private.perf_start(v_start - 1);
  v_pend := private.perf_end(v_pstart);
  return (
    with cur as (select * from private.perf_rows(v_start, v_to)),
    prev as (select id, rnk from private.perf_rows(v_pstart, v_pend)),
    j as (select cur.*, prev.rnk as prev_rnk from cur left join prev on prev.id = cur.id)
    select jsonb_build_object(
      'period', jsonb_build_object('start', v_start, 'end', v_end, 'to', v_to, 'current', v_start = v_cur,
                                   'label', private.perf_label(v_start, v_end)),
      'previous', jsonb_build_object('start', v_pstart, 'end', v_pend, 'label', private.perf_label(v_pstart, v_pend)),
      'periods', (select jsonb_agg(jsonb_build_object('start', s, 'end', private.perf_end(s), 'current', s = v_cur,
                                     'label', private.perf_label(s, private.perf_end(s))) order by s desc)
                  -- the current period, then 24 earlier ones (one fortnight back each time)
                  from (with recursive w(s, k) as (select v_cur, 0 union all select private.perf_start(w.s - 1), w.k + 1 from w where w.k < 24)
                        select s from w) p),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', j.id, 'name', j.name, 'leads', j.leads, 'calls', j.calls, 'visits', j.visits, 'revisits', j.revisits, 'converted', j.converted,
          'visitRate', private.pct(j.visits, j.leads), 'revisitRate', private.pct(j.revisits, j.visits),
          'closureRate', private.pct(j.converted, j.visits + j.revisits),
          'rank', j.rnk, 'prevRank', j.prev_rnk, 'move', j.prev_rnk - j.rnk) order by j.rnk, j.name) from j), '[]'::jsonb),
      'awards', (select coalesce(jsonb_agg(a.x order by a.o), '[]'::jsonb) from (
          select 1 as o, (select jsonb_build_object('key', 'closer', 'title', 'Top Closer', 'id', id, 'name', name, 'value', converted::text, 'unit', 'converted')
                          from j where converted > 0 order by converted desc, rnk, name limit 1) as x
          union all select 2, (select jsonb_build_object('key', 'visits', 'title', 'Visit Champion', 'id', id, 'name', name, 'value', visits::text, 'unit', 'visits')
                          from j where visits > 0 order by visits desc, rnk, name limit 1)
          union all select 3, (select jsonb_build_object('key', 'revisits', 'title', 'Follow-up Star', 'id', id, 'name', name, 'value', revisits::text, 'unit', 'revisits')
                          from j where revisits > 0 order by revisits desc, rnk, name limit 1)
          union all select 4, (select jsonb_build_object('key', 'rate', 'title', 'Best Closure Rate', 'id', id, 'name', name,
                                        'value', private.pct(converted, visits + revisits), 'unit', converted || ' of ' || (visits + revisits))
                          from j where visits + revisits >= 5 and converted > 0
                          order by converted::numeric / (visits + revisits) desc, rnk, name limit 1)
          union all select 5, (select jsonb_build_object('key', 'calls', 'title', 'Most Calls', 'id', id, 'name', name, 'value', calls::text, 'unit', 'calls')
                          from j where calls > 0 order by calls desc, rnk, name limit 1)
          union all select 6, (select jsonb_build_object('key', 'improved', 'title', 'Most Improved', 'id', id, 'name', name,
                                        'value', '+' || (prev_rnk - rnk), 'unit', case when prev_rnk - rnk = 1 then 'place' else 'places' end)
                          from j where prev_rnk is not null and prev_rnk - rnk > 0 order by prev_rnk - rnk desc, rnk, name limit 1)
        ) a where a.x is not null),
      'note', coalesce((select note from performance_notes where period_start = v_start), '')));
end $$;

-- Admin: the appreciation note for a period (shown above the awards and in the shared image).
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

-- An employee's own row and rank for the latest finished period (their dashboard). Admin: null.
create or replace function public.performance_mine(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_start date := private.perf_start(private.perf_start(private.today()) - 1);
  v_end date; v_pstart date;
begin
  if me.role = 'Admin' or me.status <> 'Active' then return null; end if;
  v_end := private.perf_end(v_start);
  v_pstart := private.perf_start(v_start - 1);
  return (
    with cur as (select * from private.perf_rows(v_start, v_end)),
    prev as (select id, rnk from private.perf_rows(v_pstart, private.perf_end(v_pstart)))
    select jsonb_build_object(
      'period', jsonb_build_object('start', v_start, 'end', v_end, 'label', private.perf_label(v_start, v_end)),
      'of', (select count(*) from cur),
      'row', jsonb_build_object('leads', c.leads, 'calls', c.calls, 'visits', c.visits, 'revisits', c.revisits, 'converted', c.converted,
          'visitRate', private.pct(c.visits, c.leads), 'revisitRate', private.pct(c.revisits, c.visits),
          'closureRate', private.pct(c.converted, c.visits + c.revisits),
          'rank', c.rnk, 'prevRank', p.rnk, 'move', p.rnk - c.rnk))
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
    where n.nspname = 'public' and p.proname in ('performance_report','performance_note_save','performance_mine')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

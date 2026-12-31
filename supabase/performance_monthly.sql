-- ===========================================================================
-- Performance: the monthly report (whole month), next to the two fortnights (1-15, 16-end).
-- Same people, columns and ranking as the fortnight report (performance.sql); compared with the
-- previous month. Its own appreciation notes (performance_month_notes). Admin only.
-- Run after performance.sql. Safe to re-run; deletes nothing.
-- ===========================================================================

create table if not exists performance_month_notes (
  month_start date primary key,
  note text,
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz not null default now()
);
alter table performance_month_notes enable row level security;
revoke all on performance_month_notes from anon, authenticated;

-- The report for one month (no access check). p_month: any day of it; null = the last finished month.
create or replace function private.perf_month_report(p_month date) returns jsonb
language plpgsql stable set search_path = public, private as $$
declare
  v_today date := private.today();
  v_cur date := date_trunc('month', private.today())::date;
  v_start date; v_end date; v_to date; v_pstart date; v_pend date;
  v_crm boolean := exists (select 1 from crm_snapshot where id = 1);
begin
  v_start := coalesce(date_trunc('month', p_month)::date, (v_cur - interval '1 month')::date);
  if v_start > v_cur then v_start := v_cur; end if;
  v_end := (v_start + interval '1 month - 1 day')::date;
  v_to := least(v_end, v_today);                       -- the current month counts "so far"
  v_pstart := (v_start - interval '1 month')::date;
  v_pend := v_start - 1;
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
      'kind', 'month',
      'period', jsonb_build_object('start', v_start, 'end', v_end, 'to', v_to, 'current', v_start = v_cur, 'label', to_char(v_start, 'FMMonth YYYY')),
      'previous', jsonb_build_object('start', v_pstart, 'end', v_pend, 'label', to_char(v_pstart, 'FMMonth YYYY')),
      'periods', (select jsonb_agg(jsonb_build_object('start', s, 'end', (s + interval '1 month - 1 day')::date, 'current', s = v_cur,
                                     'label', to_char(s, 'FMMonth YYYY')) order by s desc)
                  from (select (v_cur - make_interval(months => k))::date as s from generate_series(0, 12) k) p),
      'crm', (select jsonb_build_object('asOf', uploaded_at, 'total', total_rows) from crm_snapshot where id = 1),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'name', j.name)
          || private.perf_json(j.leads, j.total_leads, j.active_leads, j.hot, j.calls, j.visit_done, j.walk_in, j.total_done, j.revisits, j.converted, j.rnk, j.prev_rnk)
          order by j.rnk, j.name) from j), '[]'::jsonb),
      'awards', (select coalesce(jsonb_agg(a.x order by a.o), '[]'::jsonb) from (
          select 1 as o, (select jsonb_build_object('key', 'closer', 'title', 'Top Closer', 'id', id, 'name', name, 'value', converted)
                          from j where converted > 0 order by converted desc, rnk, name limit 1) as x
          union all select 2, (select jsonb_build_object('key', 'visits', 'title', 'Visit Champion', 'id', id, 'name', name, 'value', visit_done)
                          from j where visit_done > 0 order by visit_done desc, rnk, name limit 1)
          union all select 3, (select jsonb_build_object('key', 'revisits', 'title', 'Follow-up Star', 'id', id, 'name', name, 'value', revisits)
                          from j where revisits > 0 order by revisits desc, rnk, name limit 1)
        ) a where a.x is not null),
      'note', coalesce((select note from performance_month_notes where month_start = v_start), '')));
end $$;

create or replace function public.performance_month_report(p_token text, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role is distinct from 'Admin' then raise exception 'Only Admin can see the Performance report.' using errcode = '42501'; end if;
  return private.perf_month_report(p_month);
end $$;

create or replace function public.performance_month_note_save(p_token text, p_month date, p_note text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if me.role is distinct from 'Admin' then raise exception 'Only Admin can write the Performance note.' using errcode = '42501'; end if;
  if p_month is null then raise exception 'Pick the month.' using errcode = '22023'; end if;
  if length(v_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  insert into performance_month_notes (month_start, note, updated_by, updated_at) values (date_trunc('month', p_month)::date, v_note, me.id, now())
  on conflict (month_start) do update set note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('performance_month_report', 'performance_month_note_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

-- ===========================================================================
-- Morning Meeting. The call itself runs in Google Meet; ePanel is the host's side panel
-- (Meeting MoM, "Meeting" tab): pick a person, see their previous day report and previous
-- meeting, fill today's answers. The host = "Meeting host" permission or Admin.
--   * Host and Admin: everyone's answers, the MoM, To Do lists, "Not attended". The host is in
--     their own list too.
--   * Everyone else: Meeting MoM shows their own meetings (answers, Not attended) and their
--     To Do list (they can tick their own tasks done).
--   * To Do: per person; open tasks show at every meeting until ticked done.
--   * "Meeting: short form" permission (e.g. the owner, tech): no report; only Remarks, To Do
--     and the previous meeting.
--
-- Run after cost_per_lead.sql (it adds the "Meeting host" permission).
-- Safe to re-run: creates what's missing, replaces this file's functions and removes the old
-- video-call functions. Deletes no data.
-- ===========================================================================

-- "Meeting host" permission (off by default; on for EMP002).
create or replace function private.modules() returns text[]
language sql immutable as $$
  select array['attendance','tasks','normalReport','soleSelling','builderData','builderManage','analytics','leave','assist','leaderboard','lists','closuresView','closuresEdit','cpl','meetingHost','meetingShort']
$$;

create or replace function private.default_permission(e public.employees, p_module text) returns boolean
language sql stable as $$
  select case p_module
    when 'attendance' then true
    when 'tasks' then true
    when 'normalReport' then coalesce(private.dept_role(e) in ('sales','admin'), false)
    when 'soleSelling' then coalesce(private.dept_role(e) = 'sales', false)
    when 'builderData' then private.dept_role(e) is distinct from 'tech'
    when 'builderManage' then e.role = 'Admin'
    when 'analytics' then e.role = 'Admin'
    when 'leave' then true
    when 'assist' then true
    when 'leaderboard' then false
    when 'lists' then e.role = 'Admin'
    when 'closuresView' then e.role in ('HR','Admin')
    when 'closuresEdit' then e.role = 'Admin'
    when 'cpl' then false
    -- Morning Meeting host (meeting.sql): off until switched on.
    when 'meetingHost' then false
    when 'meetingShort' then false
    else false
  end
$$;

insert into employee_permissions (employee_id, module, enabled)
select e.id, 'meetingHost', true from employees e where e.id = 'EMP002'
on conflict (employee_id, module) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists meetings (
  meeting_date date primary key,
  host_id text references employees(id) on update cascade on delete set null,
  host_session text,
  started_at timestamptz,
  ended_at timestamptz,
  spotlight_id text references employees(id) on update cascade on delete set null,
  notes text not null default '',
  notes_by text references employees(id) on update cascade on delete set null,
  notes_at timestamptz
);

-- Who is in the meeting now (last_seen within 15 s and not left).
create table if not exists meeting_presence (
  meeting_date date not null,
  employee_id text not null references employees(id) on update cascade on delete cascade,
  session text,
  first_joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (meeting_date, employee_id)
);

-- Mic on (others hear them through the host), hand raised (queue by time), "mute everyone".
alter table meeting_presence add column if not exists mic_on boolean not null default false;
alter table meeting_presence add column if not exists hand_at timestamptz;
alter table meetings add column if not exists mute_all_at timestamptz;

-- Connection messages (offer / answer). Short-lived.
create table if not exists meeting_signals (
  id bigint generated always as identity primary key,
  meeting_date date not null,
  from_emp text not null,
  to_emp text not null,
  session text not null,
  kind text not null check (kind in ('offer','answer')),
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists meeting_signals_to_idx on meeting_signals (to_emp, id);

-- What the host noted for each person.
create table if not exists meeting_answers (
  meeting_date date not null,
  employee_id text not null references employees(id) on update cascade on delete cascade,
  visits_today int check (visits_today is null or visits_today >= 0),
  builder_meeting text not null default '',
  lead_quality text not null default '' check (lead_quality in ('', 'Good', 'Average', 'Poor')),
  lead_note text not null default '',
  suggestion text not null default '',
  requirements text not null default '',
  remarks text not null default '',
  updated_by text references employees(id) on update cascade on delete set null,
  updated_at timestamptz not null default now(),
  primary key (meeting_date, employee_id)
);

-- "Not attended" (host marks it).
alter table meeting_answers add column if not exists absent boolean not null default false;

-- To Do per person: open until ticked done; shown at every meeting.
-- Monthly expected closures per person (host sets it; it stays for the month until changed; a new month starts blank).
create table if not exists meeting_expected (
  month_start date not null,
  employee_id text not null references employees(id) on update cascade on delete cascade,
  closures int check (closures is null or closures between 0 and 999),
  updated_by text references employees(id) on update cascade on delete set null,
  updated_at timestamptz not null default now(),
  primary key (month_start, employee_id)
);
alter table meeting_expected enable row level security;
revoke all on meeting_expected from anon, authenticated;

create table if not exists meeting_todos (
  id uuid primary key default gen_random_uuid(),
  employee_id text not null references employees(id) on update cascade on delete cascade,
  task text not null check (length(trim(task)) between 1 and 500),
  due_date date,
  added_on date not null,
  added_by text references employees(id) on update cascade on delete set null,
  added_at timestamptz not null default now(),
  done_at timestamptz,
  done_by text references employees(id) on update cascade on delete set null
);
create index if not exists meeting_todos_emp_idx on meeting_todos (employee_id, done_at);
create index if not exists meeting_todos_added_idx on meeting_todos (added_on);
alter table meeting_todos enable row level security;
revoke all on meeting_todos from anon, authenticated;

alter table meetings enable row level security;
alter table meeting_presence enable row level security;
alter table meeting_signals enable row level security;
alter table meeting_answers enable row level security;
revoke all on meetings, meeting_presence, meeting_signals, meeting_answers from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.meeting_is_host(e public.employees) returns boolean
language sql stable set search_path = public, private as $$
  -- Admin always; anyone else with the "Morning Meeting – host" permission.
  select e.status = 'Active' and (e.role = 'Admin' or coalesce((private.permissions_json(e) ->> 'meetingHost')::boolean, false))
$$;

-- Host or Admin: answers, MoM.
create or replace function private.meeting_can_see(e public.employees) returns boolean
language sql stable set search_path = public, private as $$
  select e.role = 'Admin' or private.meeting_is_host(e)
$$;

-- Short form: no report in the meeting; only Remarks, To Do and the previous meeting.
create or replace function private.meeting_short(p_emp text) returns boolean
language sql stable set search_path = public, private as $$
  select coalesce((select (private.permissions_json(e) ->> 'meetingShort')::boolean from employees e where e.id = p_emp), false)
$$;

-- One person's To Do list: open tasks, plus those ticked on p_date (so today's ticks stay in view).
create or replace function private.meeting_todo_json(p_emp text, p_date date) returns jsonb
language sql stable set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'task', t.task, 'due', t.due_date, 'addedOn', t.added_on,
           'addedBy', (select name from employees where id = t.added_by), 'doneAt', t.done_at,
           'doneBy', (select name from employees where id = t.done_by))
         order by (t.done_at is not null), t.due_date nulls last, t.added_at), '[]'::jsonb)
  from meeting_todos t
  where t.employee_id = p_emp and (t.done_at is null or (t.done_at at time zone private.tz())::date = p_date)
$$;

create or replace function private.meeting_expected(p_emp text, p_date date) returns int
language sql stable set search_path = public as $$
  select closures from meeting_expected where employee_id = p_emp and month_start = date_trunc('month', p_date)::date
$$;

create or replace function private.meeting_setting(p_key text, p_default text) returns text
language sql stable set search_path = public as $$
  select coalesce((select value #>> '{}' from app_settings where key = p_key), p_default)
$$;

-- Groups for the joined / not joined window: Yes2Broker (Normal report), each Sole Selling project, else Other.
create or replace function private.meeting_groups(e public.employees) returns text[]
language sql stable set search_path = public, private as $$
  with p as (select private.permissions_json(e) as j)
  select case when cardinality(g) = 0 then array['Other'] else g end
  from (select array_remove(
    array[case when coalesce((p.j ->> 'normalReport')::boolean, false) then 'Yes2Broker' end]
    || coalesce((select array_agg(pr.name order by lower(pr.name)) from employee_projects ep join projects pr on pr.id = ep.project_id
                 where ep.employee_id = e.id and pr.status = 'Active' and coalesce((p.j ->> 'soleSelling')::boolean, false)), '{}'),
    null) as g from p) x
$$;

-- The video call runs in Google Meet: "joined" = pressed Join today (and didn't leave).
create or replace function private.meeting_live(p public.meeting_presence) returns boolean
language sql stable as $$ select p.left_at is null $$;

-- Site visits due today (pending, today's date or rescheduled to today).
create or replace function private.meeting_visits_due(p_emp text, p_day date) returns int
language sql stable set search_path = public, private as $$
  select count(*)::int from site_visits sv
  where sv.employee_id = p_emp and sv.status = 'Pending' and coalesce(sv.reschedule_date, sv.visit_date) = p_day and private.visit_live(sv)
$$;

-- ---------------------------------------------------------------------------
-- The people list (host + Admin get the roster; p_session / p_after are unused)
-- ---------------------------------------------------------------------------
create or replace function public.meeting_state(p_token text, p_session text, p_after bigint) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_today date := private.today();
  v_is_host boolean := private.meeting_is_host(me);
begin
  return jsonb_build_object(
    'today', v_today,
    'me', jsonb_build_object('id', me.id, 'isHost', v_is_host, 'canSee', private.meeting_can_see(me)),
    'roster', case when not v_is_host then null else coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'groups', private.meeting_groups(e),
               'off', private.day_off(e, v_today), 'me', e.id = me.id, 'short', private.meeting_short(e.id),
               'answered', exists (select 1 from meeting_answers a where a.meeting_date = v_today and a.employee_id = e.id and not a.absent),
               'absent', exists (select 1 from meeting_answers a where a.meeting_date = v_today and a.employee_id = e.id and a.absent),
               'todos', (select count(*) from meeting_todos t where t.employee_id = e.id and t.done_at is null))
             order by lower(e.name))
      from employees e where e.status = 'Active'), '[]'::jsonb) end
  );
end $$;

-- ---------------------------------------------------------------------------
-- Host
-- ---------------------------------------------------------------------------
create or replace function private.meeting_require_host(p_token text) returns public.employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.meeting_is_host(me) then raise exception 'Only the meeting host can do that.' using errcode = '42501'; end if;
  return me;
end $$;

create or replace function private.meeting_require_see(p_token text) returns public.employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if not private.meeting_can_see(me) then raise exception 'Only the meeting host and Admin can see this.' using errcode = '42501'; end if;
  return me;
end $$;

-- A Daily Report for the host's side panel (host + Admin), the same view as the report popup.
create or replace function public.meeting_report(p_token text, p_report_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  r sales_reports;
  v_hot jsonb;
begin
  -- Host / Admin: any report; everyone else: their own.
  if not private.meeting_can_see(me) and not exists (select 1 from sales_reports where id = p_report_id and employee_id = me.id) then
    raise exception 'Only the meeting host and Admin can see this.' using errcode = '42501';
  end if;
  if not exists (select 1 from sales_reports where id = p_report_id) then raise exception 'Report not found.' using errcode = 'P0002'; end if;
  -- Hot & warm clients as they were at the end of that day (same as the report popup; no phone numbers).
  select * into r from sales_reports where id = p_report_id;
  v_hot := r.hot_snapshot;
  if v_hot is null and r.deleted_at is null then
    v_hot := case when r.report_date < private.today()
                  then private.hc_snapshot(r.id, (r.report_date + 1)::timestamp at time zone private.tz())
                  else private.hc_block(r, now()) end;
  end if;
  return private.report_detail(p_report_id) || jsonb_build_object('canEdit', false, 'hot', v_hot);
end $$;

-- One person, for the host's form: that day's answers, visits due today, their last
-- day's reports (numbers) and their previous meeting answers.
-- Host / Admin: anyone. Everyone else: only themselves (read-only).
create or replace function public.meeting_person(p_token text, p_emp text, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_see boolean := private.meeting_can_see(me);
  v_short boolean := private.meeting_short(p_emp);
  v_prev date;
  v_prev_meeting date;
begin
  if not v_see and p_emp is distinct from me.id then raise exception 'Only the meeting host and Admin can see this.' using errcode = '42501'; end if;
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  -- Short form: no report.
  if not v_short then
    select max(report_date) into v_prev from sales_reports where employee_id = p_emp and deleted_at is null and report_date < p_date;
  end if;
  select max(meeting_date) into v_prev_meeting from meeting_answers where employee_id = p_emp and meeting_date < p_date;
  return jsonb_build_object(
    'id', p_emp, 'name', (select name from employees where id = p_emp), 'date', p_date,
    'groups', (select private.meeting_groups(e) from employees e where e.id = p_emp),
    'visitsDue', private.meeting_visits_due(p_emp, p_date),
    'short', v_short,
    'expected', private.meeting_expected(p_emp, p_date),
    'todos', private.meeting_todo_json(p_emp, p_date),
    'answers', (select to_jsonb(a) - 'meeting_date' - 'employee_id' from meeting_answers a where a.meeting_date = p_date and a.employee_id = p_emp),
    'prevReportDate', v_prev,
    'prevReports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', private.report_title(r.report_type, r.project_id),
                       'leads', r.leads, 'calls', r.calls, 'positive', r.positive, 'scheduled', r.scheduled, 'done', r.done, 'walkIn', r.walk_in, 'tokens', r.tokens,
                       'mtdTokens', x.d -> 'mtd' -> 'tokens',
                       'visits', x.d -> 'doneVisits', 'scheduledList', x.d -> 'scheduledDetails')
                     order by r.report_type, r.project_id) from sales_reports r cross join lateral (select private.report_detail(r.id) as d) x where r.employee_id = p_emp and r.report_date = v_prev and r.deleted_at is null), '[]'::jsonb),
    'prevMeetingDate', v_prev_meeting,
    'prevAnswers', (select to_jsonb(a) - 'meeting_date' - 'employee_id' from meeting_answers a where a.meeting_date = v_prev_meeting and a.employee_id = p_emp)
  );
end $$;

create or replace function public.meeting_answer_save(p_token text, p_date date, p_emp text, p_data jsonb) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
  v_visits int;
  v_lead text := coalesce(p_data ->> 'leadQuality', '');
begin
  if p_date is null or p_date > private.today() then raise exception 'Pick the meeting date.' using errcode = '22023'; end if;
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  begin v_visits := nullif(trim(coalesce(p_data ->> 'visitsToday', '')), '')::int;
  exception when others then raise exception 'Visits scheduled today must be a number.' using errcode = '22023'; end;
  if v_visits < 0 then raise exception 'Visits scheduled today can''t be negative.' using errcode = '22023'; end if;
  if v_lead not in ('', 'Good', 'Average', 'Poor') then raise exception 'Pick Good, Average or Poor for leads.' using errcode = '22023'; end if;
  insert into meeting_answers (meeting_date, employee_id, visits_today, builder_meeting, lead_quality, lead_note, suggestion, requirements, remarks, updated_by, updated_at)
  values (p_date, p_emp, v_visits, left(coalesce(p_data ->> 'builderMeeting', ''), 2000), v_lead, left(coalesce(p_data ->> 'leadNote', ''), 2000),
          left(coalesce(p_data ->> 'suggestion', ''), 2000), left(coalesce(p_data ->> 'requirements', ''), 2000), left(coalesce(p_data ->> 'remarks', ''), 2000), me.id, now())
  on conflict (meeting_date, employee_id) do update set visits_today = excluded.visits_today, builder_meeting = excluded.builder_meeting,
    lead_quality = excluded.lead_quality, lead_note = excluded.lead_note, suggestion = excluded.suggestion, requirements = excluded.requirements,
    remarks = excluded.remarks, updated_by = me.id, updated_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- MoM (host + Admin): one day's notes, attendance and answers; and the days that have any.
-- ---------------------------------------------------------------------------
create or replace function public.meeting_mom(p_token text, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
  m meetings;
begin
  select * into m from meetings where meeting_date = p_date;
  return jsonb_build_object(
    'date', p_date, 'today', private.today(),
    'notes', coalesce(m.notes, ''), 'notesBy', (select name from employees where id = m.notes_by), 'notesAt', m.notes_at,
    'host', (select name from employees where id = m.host_id), 'startedAt', m.started_at, 'endedAt', m.ended_at,
    'days', coalesce((select jsonb_agg(d order by d desc) from (
               select meeting_date as d from meetings union select meeting_date from meeting_answers) x), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'groups', private.meeting_groups(e),
                 'off', private.day_off(e, p_date), 'joinedAt', p.first_joined_at,
                 'absent', coalesce((select a.absent from meeting_answers a where a.meeting_date = p_date and a.employee_id = e.id), false),
                 'expected', private.meeting_expected(e.id, p_date),
                 'todos', coalesce((select jsonb_agg(jsonb_build_object('task', t.task, 'due', t.due_date, 'done', t.done_at is not null) order by t.added_at)
                                    from meeting_todos t where t.employee_id = e.id and t.added_on = p_date), '[]'::jsonb),
                 'answers', (select to_jsonb(a) - 'meeting_date' - 'employee_id' from meeting_answers a where a.meeting_date = p_date and a.employee_id = e.id))
               order by lower(e.name))
             from employees e left join meeting_presence p on p.meeting_date = p_date and p.employee_id = e.id
             where (e.status = 'Active' or p.employee_id is not null or exists (select 1 from meeting_answers a where a.meeting_date = p_date and a.employee_id = e.id))
), '[]'::jsonb)
  );
end $$;

create or replace function public.meeting_notes_save(p_token text, p_date date, p_notes text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
begin
  if p_date is null or p_date > private.today() then raise exception 'Pick the meeting date.' using errcode = '22023'; end if;
  insert into meetings (meeting_date, notes, notes_by, notes_at) values (p_date, left(coalesce(p_notes, ''), 20000), me.id, now())
  on conflict (meeting_date) do update set notes = excluded.notes, notes_by = me.id, notes_at = now();
end $$;

-- "Not attended" on / off (host + Admin). Keeps any answers already saved.
create or replace function public.meeting_absent_set(p_token text, p_date date, p_emp text, p_absent boolean) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
begin
  if p_date is null or p_date > private.today() then raise exception 'Pick the meeting date.' using errcode = '22023'; end if;
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  insert into meeting_answers (meeting_date, employee_id, absent, updated_by, updated_at) values (p_date, p_emp, coalesce(p_absent, false), me.id, now())
  on conflict (meeting_date, employee_id) do update set absent = excluded.absent, updated_by = me.id, updated_at = now();
end $$;

-- To Do: add (host + Admin), tick / untick (host, Admin or the person), delete (host + Admin).
create or replace function public.meeting_todo_add(p_token text, p_emp text, p_task text, p_due date, p_date date) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
  v_task text := trim(coalesce(p_task, ''));
  v_id uuid;
begin
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  if v_task = '' then raise exception 'Type the task.' using errcode = '22023'; end if;
  if length(v_task) > 500 then raise exception 'Keep the task under 500 characters.' using errcode = '22023'; end if;
  insert into meeting_todos (employee_id, task, due_date, added_on, added_by)
  values (p_emp, v_task, p_due, least(coalesce(p_date, private.today()), private.today()), me.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.meeting_todo_done(p_token text, p_id uuid, p_done boolean) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  t meeting_todos;
begin
  select * into t from meeting_todos where id = p_id;
  if not found then raise exception 'Task not found.' using errcode = 'P0002'; end if;
  if not (private.meeting_can_see(me) or t.employee_id = me.id) then raise exception 'You can only tick your own tasks.' using errcode = '42501'; end if;
  update meeting_todos set done_at = case when p_done then coalesce(done_at, now()) end, done_by = case when p_done then coalesce(done_by, me.id) end where id = p_id;
end $$;

create or replace function public.meeting_todo_delete(p_token text, p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
begin
  delete from meeting_todos where id = p_id;
  if not found then raise exception 'Task not found.' using errcode = 'P0002'; end if;
end $$;

-- Everyone: their own meetings (newest first, last 60) and their To Do list.
-- Host / Admin: a person's expected closures for the month of p_date (null = clear).
create or replace function public.meeting_expected_set(p_token text, p_date date, p_emp text, p_closures int) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_see(p_token);
begin
  if p_date is null or p_date > private.today() then raise exception 'Pick the meeting date.' using errcode = '22023'; end if;
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  if p_closures is not null and (p_closures < 0 or p_closures > 999) then raise exception 'Expected closures must be between 0 and 999.' using errcode = '22023'; end if;
  insert into meeting_expected (month_start, employee_id, closures, updated_by, updated_at)
  values (date_trunc('month', p_date)::date, p_emp, p_closures, me.id, now())
  on conflict (month_start, employee_id) do update set closures = excluded.closures, updated_by = me.id, updated_at = now();
end $$;

create or replace function public.meeting_mine(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  return jsonb_build_object(
    'today', private.today(), 'id', me.id, 'name', me.name, 'short', private.meeting_short(me.id),
    'expected', private.meeting_expected(me.id, private.today()),
    'todos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'task', t.task, 'due', t.due_date, 'addedOn', t.added_on,
               'addedBy', (select name from employees where id = t.added_by), 'doneAt', t.done_at, 'doneBy', (select name from employees where id = t.done_by))
             order by (t.done_at is not null), t.due_date nulls last, t.added_at desc)
             from meeting_todos t where t.employee_id = me.id and (t.done_at is null or t.done_at > now() - interval '30 days')), '[]'::jsonb),
    'meetings', coalesce((select jsonb_agg(jsonb_build_object('date', x.meeting_date, 'answers', to_jsonb(x) - 'meeting_date' - 'employee_id') order by x.meeting_date desc)
             from (select * from meeting_answers a where a.employee_id = me.id order by a.meeting_date desc limit 60) x), '[]'::jsonb));
end $$;

-- The video call moved to Google Meet: the old call functions are removed (safe to re-run).
drop function if exists public.meeting_join(text, text);
drop function if exists public.meeting_leave(text);
drop function if exists public.meeting_signal(text, text, text, text, jsonb);
drop function if exists public.meeting_start(text, text);
drop function if exists public.meeting_end(text);
drop function if exists public.meeting_spotlight(text, text);
drop function if exists public.meeting_status(text, boolean, boolean);
drop function if exists public.meeting_lower_hand(text, text);
drop function if exists public.meeting_mute_all(text);
drop function if exists public.meeting_settings_get(text);
drop function if exists public.meeting_settings_save(text, text, boolean);
drop function if exists public.meeting_settings_save(text, text, boolean, text);
drop function if exists public.meeting_session_ok(text);
drop function if exists private.meeting_notify_due();
drop function if exists private.meeting_notify_all(text, text);

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('meeting_state','meeting_person','meeting_answer_save','meeting_mom','meeting_notes_save','meeting_report',
                                                     'meeting_absent_set','meeting_todo_add','meeting_todo_done','meeting_todo_delete','meeting_mine','meeting_expected_set')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

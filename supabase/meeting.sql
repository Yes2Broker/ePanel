-- ===========================================================================
-- Morning Meeting: a daily video meeting inside ePanel.
--   * At the meeting time (Admin picks it, 30-minute steps) everyone working that day
--     (not on weekly off or approved leave) gets a notification to join.
--   * Video goes browser to browser (WebRTC). This database only passes the connection
--     messages (offer / answer) between the host and each person, with the usual session
--     token checks. Each person sends their camera to the host and sees the host
--     (plus one person the host lets everyone see and hear).
--   * The host ("Meeting host" permission, on for EMP002) sees who joined and who didn't,
--     by group (Yes2Broker = Normal report, then each Sole Selling project), and fills
--     each person's answers. Answers and the day's MoM notes: host and Admin only.
--
-- Run after cost_per_lead.sql (it adds the "Meeting host" permission) and notifications.sql
-- (re-run notifications.sql too: its 30-minute job now also sends the meeting notification).
-- Safe to re-run: creates what's missing and replaces this file's functions. Deletes no data
-- except connection messages older than 2 days.
-- ===========================================================================

-- "Meeting host" permission (off by default; on for EMP002).
create or replace function private.modules() returns text[]
language sql immutable as $$
  select array['attendance','tasks','normalReport','soleSelling','builderData','builderManage','analytics','leave','assist','leaderboard','lists','closuresView','closuresEdit','cpl','meetingHost']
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
-- The meeting (everyone)
-- ---------------------------------------------------------------------------
-- Called every ~2 s by everyone on the meeting page. p_session: this browser's id while
-- joined (null = only looking). Returns the host, messages for this browser, and for the
-- host the roster (who's expected, who's in, their groups).
create or replace function public.meeting_state(p_token text, p_session text, p_after bigint) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_today date := private.today();
  m meetings;
  v_host_live boolean;
  v_is_host boolean := private.meeting_is_host(me);
begin
  if p_session is not null then
    update meeting_presence set last_seen_at = now() where meeting_date = v_today and employee_id = me.id and session = p_session and left_at is null;
  end if;
  select * into m from meetings where meeting_date = v_today;
  v_host_live := m.host_id is not null and m.ended_at is null and exists (
    select 1 from meeting_presence p where p.meeting_date = v_today and p.employee_id = m.host_id and p.session = m.host_session and private.meeting_live(p));
  return jsonb_build_object(
    'today', v_today, 'time', private.meeting_setting('meeting_time', '10:00'),
    'link', nullif(private.meeting_setting('meeting_link', ''), ''),
    'me', jsonb_build_object('id', me.id, 'isHost', v_is_host, 'canSee', private.meeting_can_see(me),
            'joined', exists (select 1 from meeting_presence p where p.meeting_date = v_today and p.employee_id = me.id and p.left_at is null),
            'handAt', (select hand_at from meeting_presence where meeting_date = v_today and employee_id = me.id)),
    'muteAllAt', m.mute_all_at,
    'host', case when m.host_id is null then null else jsonb_build_object('id', m.host_id, 'name', (select name from employees where id = m.host_id),
              'session', m.host_session, 'live', v_host_live, 'ended', m.ended_at is not null) end,
    'spotlight', case when m.spotlight_id is null or not v_host_live then null else jsonb_build_object('id', m.spotlight_id, 'name', (select name from employees where id = m.spotlight_id)) end,
    'joinedCount', (select count(*) from meeting_presence p where p.meeting_date = v_today and private.meeting_live(p)),
    'signals', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'from', s.from_emp, 'kind', s.kind, 'session', s.session, 'payload', s.payload) order by s.id)
                         from meeting_signals s where s.to_emp = me.id and s.id > coalesce(p_after, 0) and s.meeting_date = v_today
                           and p_session is not null and s.session = p_session), '[]'::jsonb),
    'roster', case when not v_is_host then null else coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'groups', private.meeting_groups(e),
               'off', private.day_off(e, v_today),
               'joined', p.employee_id is not null and private.meeting_live(p), 'session', case when private.meeting_live(p) then p.session end,
               'firstJoinedAt', p.first_joined_at,
               'mic', coalesce(p.mic_on, false) and private.meeting_live(p), 'handAt', case when private.meeting_live(p) then p.hand_at end,
               'answered', exists (select 1 from meeting_answers a where a.meeting_date = v_today and a.employee_id = e.id))
             order by lower(e.name))
      from employees e left join meeting_presence p on p.meeting_date = v_today and p.employee_id = e.id
      where e.status = 'Active' and e.id <> me.id), '[]'::jsonb) end
  );
end $$;

-- Join with this browser's id (a new id after a dropped connection). Returns the state.
create or replace function public.meeting_join(p_token text, p_session text) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_today date := private.today();
begin
  if coalesce(length(p_session), 0) not between 8 and 64 then raise exception 'Bad session.' using errcode = '22023'; end if;
  -- Only once the host (Admin or a meeting host) has started today's meeting.
  if not exists (select 1 from meetings where meeting_date = v_today and host_id is not null and ended_at is null) then
    raise exception 'The meeting hasn''t started yet. Wait for the host to start it.' using errcode = '22023';
  end if;
  insert into meeting_presence (meeting_date, employee_id, session) values (v_today, me.id, p_session)
  on conflict (meeting_date, employee_id) do update set session = excluded.session, last_seen_at = now(), left_at = null, mic_on = false;
  return public.meeting_state(p_token, p_session, null);
end $$;

create or replace function public.meeting_leave(p_token text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  update meeting_presence set left_at = now(), session = null, mic_on = false, hand_at = null where meeting_date = private.today() and employee_id = me.id;
end $$;

-- An offer (host -> person) or answer (person -> host). Only between the host and someone.
create or replace function public.meeting_signal(p_token text, p_to text, p_session text, p_kind text, p_payload jsonb) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_today date := private.today();
  m meetings;
begin
  select * into m from meetings where meeting_date = v_today;
  if m.host_id is null or m.ended_at is not null then raise exception 'The meeting hasn''t started.' using errcode = '22023'; end if;
  if p_kind = 'offer' and me.id <> m.host_id then raise exception 'Only the host can do that.' using errcode = '42501'; end if;
  if p_kind = 'answer' and p_to <> m.host_id then raise exception 'Answers go to the host.' using errcode = '42501'; end if;
  if p_kind not in ('offer','answer') then raise exception 'Unknown message.' using errcode = '22023'; end if;
  if length(p_payload::text) > 30000 then raise exception 'Message too large.' using errcode = '22023'; end if;
  insert into meeting_signals (meeting_date, from_emp, to_emp, session, kind, payload) values (v_today, me.id, p_to, p_session, p_kind, p_payload);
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

-- Your own mic / hand. Turning the mic on lowers the hand (the host said yes).
create or replace function public.meeting_status(p_token text, p_mic boolean, p_hand boolean) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  update meeting_presence set mic_on = coalesce(p_mic, false),
    hand_at = case when coalesce(p_mic, false) or not coalesce(p_hand, false) then null else coalesce(hand_at, now()) end
  where meeting_date = private.today() and employee_id = me.id;
end $$;

create or replace function public.meeting_lower_hand(p_token text, p_emp text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_host(p_token);
begin
  update meeting_presence set hand_at = null where meeting_date = private.today() and employee_id = p_emp;
end $$;

create or replace function public.meeting_mute_all(p_token text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_host(p_token);
begin
  update meetings set mute_all_at = now() where meeting_date = private.today();
  update meeting_presence set mic_on = false where meeting_date = private.today() and employee_id <> me.id;
end $$;

-- Everyone working today, once a day: "join the morning meeting".
create or replace function private.meeting_notify_all(p_title text, p_body text) returns int
language plpgsql volatile set search_path = public, private as $$
declare
  v_today date := private.today();
  e employees;
  n int;
begin
  insert into app_settings (key, value) values ('meeting_last_notified', to_jsonb(v_today::text))
  on conflict (key) do update set value = excluded.value where app_settings.value is distinct from excluded.value;
  get diagnostics n = row_count;
  if n = 0 then return 0; end if;   -- already sent today
  n := 0;
  for e in select * from employees where status = 'Active' loop
    if private.day_off(e, v_today) is not null then continue; end if;
    perform private.notify(e.id, 'meeting', p_title, p_body, '/meeting-room');
    n := n + 1;
  end loop;
  delete from meeting_signals where meeting_date < v_today - 2;
  return n;
end $$;

-- The 30-minute job (push_claim in notifications.sql): at the meeting time.
create or replace function private.meeting_notify_due() returns int
language plpgsql volatile set search_path = public, private as $$
declare
  v_now timestamp := now() at time zone private.tz();
  v_slot text := to_char(v_now, 'HH24') || ':' || case when extract(minute from v_now) < 30 then '00' else '30' end;
begin
  if private.meeting_setting('meeting_on', 'true') <> 'true' then return 0; end if;
  if v_slot <> private.meeting_setting('meeting_time', '10:00') then return 0; end if;
  return private.meeting_notify_all('Morning meeting', 'The morning meeting is starting. Tap to join the Google Meet.');
end $$;

-- Start (or take over) today's meeting from this browser. Notifies everyone if not yet done today.
create or replace function public.meeting_start(p_token text, p_session text) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_host(p_token);
  v_today date := private.today();
begin
  if coalesce(length(p_session), 0) not between 8 and 64 then raise exception 'Bad session.' using errcode = '22023'; end if;
  insert into meetings (meeting_date, host_id, host_session, started_at) values (v_today, me.id, p_session, now())
  on conflict (meeting_date) do update set host_id = excluded.host_id, host_session = excluded.host_session,
    started_at = coalesce(meetings.started_at, excluded.started_at), ended_at = null, spotlight_id = null;
  insert into meeting_presence (meeting_date, employee_id, session) values (v_today, me.id, p_session)
  on conflict (meeting_date, employee_id) do update set session = excluded.session, last_seen_at = now(), left_at = null;
  perform private.meeting_notify_all('Morning meeting', format('%s started the morning meeting. Tap to join the Google Meet.', me.name));
  return public.meeting_state(p_token, p_session, null);
end $$;

create or replace function public.meeting_end(p_token text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_host(p_token);
begin
  update meetings set ended_at = now(), spotlight_id = null where meeting_date = private.today();
  -- Who joined stays recorded for the day (attendance).
  update meeting_presence set mic_on = false, hand_at = null where meeting_date = private.today();
end $$;

-- Let everyone see and hear one person (null = nobody).
create or replace function public.meeting_spotlight(p_token text, p_emp text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.meeting_require_host(p_token);
begin
  update meetings set spotlight_id = p_emp where meeting_date = private.today() and host_id = me.id;
end $$;

-- One person, for the host's form: that day's answers, visits due today, their last
-- day's reports (numbers) and their previous meeting answers.
-- Host / Admin: anyone. Everyone else: only themselves (previous day report and previous
-- meeting; today's answers stay with the host and Admin).
create or replace function public.meeting_person(p_token text, p_emp text, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_see boolean := private.meeting_can_see(me);
  v_prev date;
  v_prev_meeting date;
begin
  if not v_see and p_emp is distinct from me.id then raise exception 'Only the meeting host and Admin can see this.' using errcode = '42501'; end if;
  if not exists (select 1 from employees where id = p_emp) then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  select max(report_date) into v_prev from sales_reports where employee_id = p_emp and deleted_at is null and report_date < p_date;
  select max(meeting_date) into v_prev_meeting from meeting_answers where employee_id = p_emp and meeting_date < p_date;
  return jsonb_build_object(
    'id', p_emp, 'name', (select name from employees where id = p_emp), 'date', p_date,
    'groups', (select private.meeting_groups(e) from employees e where e.id = p_emp),
    'visitsDue', private.meeting_visits_due(p_emp, p_date),
    'answers', case when v_see then (select to_jsonb(a) - 'meeting_date' - 'employee_id' from meeting_answers a where a.meeting_date = p_date and a.employee_id = p_emp) end,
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
                 'answers', (select to_jsonb(a) - 'meeting_date' - 'employee_id' from meeting_answers a where a.meeting_date = p_date and a.employee_id = e.id))
               order by lower(e.name))
             from employees e left join meeting_presence p on p.meeting_date = p_date and p.employee_id = e.id
             where (e.status = 'Active' or p.employee_id is not null or exists (select 1 from meeting_answers a where a.meeting_date = p_date and a.employee_id = e.id))
               and e.id is distinct from m.host_id), '[]'::jsonb)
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

-- ---------------------------------------------------------------------------
-- Settings (Admin): the time (30-minute steps), on / off and the Google Meet link.
-- ---------------------------------------------------------------------------
create or replace function public.meeting_settings_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  return jsonb_build_object('time', private.meeting_setting('meeting_time', '10:00'), 'on', private.meeting_setting('meeting_on', 'true') = 'true',
    'link', private.meeting_setting('meeting_link', ''));
end $$;

-- p_link: the Google Meet link everyone opens (same link every day; '' clears it).
drop function if exists public.meeting_settings_save(text, text, boolean);
create or replace function public.meeting_settings_save(p_token text, p_time text, p_on boolean, p_link text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role <> 'Admin' then raise exception 'Only an Admin can change the meeting settings.' using errcode = '42501'; end if;
  if p_time !~ '^([01][0-9]|2[0-3]):(00|30)$' then raise exception 'Pick a time on the hour or half hour.' using errcode = '22023'; end if;
  insert into app_settings (key, value) values ('meeting_time', to_jsonb(p_time)) on conflict (key) do update set value = excluded.value;
  insert into app_settings (key, value) values ('meeting_on', to_jsonb(case when coalesce(p_on, true) then 'true' else 'false' end))
  on conflict (key) do update set value = excluded.value;
  if p_link is not null then
    if btrim(p_link) <> '' and btrim(p_link) !~ '^https://meet\.google\.com/[A-Za-z0-9-]+/?(\?[^\s]*)?$' then
      raise exception 'Paste a Google Meet link, like https://meet.google.com/abc-defg-hij' using errcode = '22023';
    end if;
    insert into app_settings (key, value) values ('meeting_link', to_jsonb(btrim(p_link))) on conflict (key) do update set value = excluded.value;
  end if;
end $$;

-- Is this a signed-in session? (the TURN relay route asks before handing out relay details)
create or replace function public.meeting_session_ok(p_token text) returns boolean
language plpgsql stable security definer set search_path = public, private as $$
begin
  perform private.session_employee(p_token);
  return true;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('meeting_state','meeting_join','meeting_leave','meeting_signal','meeting_start','meeting_end',
      'meeting_spotlight','meeting_person','meeting_answer_save','meeting_mom','meeting_notes_save','meeting_settings_get','meeting_settings_save','meeting_session_ok','meeting_report','meeting_status','meeting_lower_hand','meeting_mute_all')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

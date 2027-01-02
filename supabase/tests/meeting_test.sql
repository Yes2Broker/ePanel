-- ===========================================================================
-- Test for meeting.sql with made-up people. Runs in a transaction and ROLLS BACK:
-- nothing is kept, safe on the live database. Prints "meeting_test: PASSED".
-- ===========================================================================
begin;

do $$
declare
  t_host text := 'mt-test-token-host-0001';
  t_a text := 'mt-test-token-a-0001';
  t_b text := 'mt-test-token-b-0001';
  t_adm text := 'mt-test-token-adm-0001';
  d date := private.today();
  r jsonb; x jsonb; pj uuid;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash, week_off) values
    ('TST961', 'Test Host Mt', 'x', 'Employee', 'Active', 'x', null), ('TST962', 'Test A Mt', 'x', 'Employee', 'Active', 'x', null),
    ('TST963', 'Test B Mt', 'x', 'Employee', 'Active', 'x', null), ('TST964', 'Test Admin Mt', 'x', 'Admin', 'Active', 'x', null);
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(t_host, 'sha256'), 'hex'), 'TST961', now() + interval '1 hour'),
    (encode(extensions.digest(t_a, 'sha256'), 'hex'), 'TST962', now() + interval '1 hour'),
    (encode(extensions.digest(t_b, 'sha256'), 'hex'), 'TST963', now() + interval '1 hour'),
    (encode(extensions.digest(t_adm, 'sha256'), 'hex'), 'TST964', now() + interval '1 hour');
  insert into employee_permissions values ('TST962', 'normalReport', true), ('TST963', 'normalReport', false), ('TST963', 'soleSelling', true);
  insert into projects (name) values ('Zz Mt Project') returning id into pj;
  insert into employee_projects values ('TST963', pj);

  -- Host = meetingHost permission or Admin; only they get the people list.
  if (public.meeting_state(t_host, null, 0) -> 'me' ->> 'isHost')::boolean then fails := fails || ' host-without-permission'; end if;
  insert into employee_permissions values ('TST961', 'meetingHost', true);
  if not (public.meeting_state(t_adm, null, 0) -> 'me' ->> 'isHost')::boolean then fails := fails || ' admin-host'; end if;
  if public.meeting_state(t_a, null, 0) -> 'roster' <> 'null'::jsonb then fails := fails || ' roster-for-employee'; end if;
  r := public.meeting_state(t_host, null, 0);
  x := (select v from jsonb_array_elements(r -> 'roster') v where v ->> 'id' = 'TST962');
  if x -> 'groups' <> '["Yes2Broker"]'::jsonb or (x ->> 'answered')::boolean then fails := fails || ' roster-a'; end if;
  x := (select v from jsonb_array_elements(r -> 'roster') v where v ->> 'id' = 'TST963');
  if x -> 'groups' <> '["Zz Mt Project"]'::jsonb then fails := fails || ' roster-b'; end if;
  if to_regprocedure('public.meeting_start(text, text)') is not null then fails := fails || ' old-functions'; end if;

  -- Answers: host and Admin; not a plain employee.
  begin perform public.meeting_answer_save(t_a, d, 'TST963', '{}'); fails := fails || ' guest-answers'; exception when insufficient_privilege then null; end;
  perform public.meeting_answer_save(t_host, d, 'TST962', '{"visitsToday":"3","builderMeeting":"Met a builder","leadQuality":"Good","suggestion":"More ads","requirements":"Laptop","remarks":"ok"}');
  begin perform public.meeting_answer_save(t_host, d, 'TST962', '{"leadQuality":"Great"}'); fails := fails || ' bad-lead'; exception when others then null; end;
  r := public.meeting_person(t_adm, 'TST962', d);
  if (r -> 'answers' ->> 'visits_today')::int <> 3 or r -> 'answers' ->> 'lead_quality' <> 'Good' then fails := fails || ' person'; end if;
  -- Previous meeting shows next day.
  if public.meeting_person(t_host, 'TST962', d + 1) -> 'prevAnswers' ->> 'builder_meeting' <> 'Met a builder' then fails := fails || ' prev-answers'; end if;

  -- MoM.
  perform public.meeting_notes_save(t_host, d, 'Push the new project this week.');
  r := public.meeting_mom(t_adm, d);
  if r ->> 'notes' <> 'Push the new project this week.' then fails := fails || ' mom'; end if;
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, null, 0) -> 'roster') v where v ->> 'id' = 'TST962');
  if not (x ->> 'answered')::boolean then fails := fails || ' answered'; end if;
  begin perform public.meeting_mom(t_a, d); fails := fails || ' guest-mom'; exception when insufficient_privilege then null; end;

  -- Everyone sees their own meeting (read-only); others: no.
  r := public.meeting_person(t_a, 'TST962', private.today());
  if r -> 'answers' ->> 'remarks' <> 'ok' or r ->> 'name' is null then fails := fails || ' self-person'; end if;
  if public.meeting_person(t_a, 'TST962', d + 1) -> 'prevAnswers' ->> 'remarks' <> 'ok' then fails := fails || ' self-prev'; end if;
  begin perform public.meeting_person(t_a, 'TST963', private.today()); fails := fails || ' other-person'; exception when insufficient_privilege then null; end;

  -- The host is in their own list.
  if not exists (select 1 from jsonb_array_elements(public.meeting_state(t_host, null, 0) -> 'roster') v where v ->> 'id' = 'TST961' and (v ->> 'me')::boolean)
    then fails := fails || ' host-self'; end if;

  -- Not attended: host only; shows in the list and the MoM; keeps answers.
  begin perform public.meeting_absent_set(t_a, d, 'TST963', true); fails := fails || ' guest-absent'; exception when insufficient_privilege then null; end;
  perform public.meeting_absent_set(t_host, d, 'TST963', true);
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, null, 0) -> 'roster') v where v ->> 'id' = 'TST963');
  if not (x ->> 'absent')::boolean or (x ->> 'answered')::boolean then fails := fails || ' absent-roster'; end if;
  if not (select (v ->> 'absent')::boolean from jsonb_array_elements(public.meeting_mom(t_host, d) -> 'people') v where v ->> 'id' = 'TST963') then fails := fails || ' absent-mom'; end if;
  perform public.meeting_absent_set(t_host, d, 'TST962', true);
  if public.meeting_person(t_host, 'TST962', d) -> 'answers' ->> 'remarks' <> 'ok' then fails := fails || ' absent-keeps'; end if;
  perform public.meeting_absent_set(t_host, d, 'TST962', false);

  -- To Do: host adds; carries over; the person ticks their own; others can't.
  declare v_t uuid; begin
    begin perform public.meeting_todo_add(t_a, 'TST962', 'x', null, d); fails := fails || ' guest-todo'; exception when insufficient_privilege then null; end;
    begin perform public.meeting_todo_add(t_host, 'TST962', '  ', null, d); fails := fails || ' empty-todo'; exception when invalid_parameter_value then null; end;
    v_t := public.meeting_todo_add(t_host, 'TST962', 'Call the builder', d + 2, d);
    if jsonb_array_length(public.meeting_person(t_host, 'TST962', d + 3) -> 'todos') <> 1 then fails := fails || ' todo-carry'; end if;
    if (select (v ->> 'todos')::int from jsonb_array_elements(public.meeting_state(t_host, null, 0) -> 'roster') v where v ->> 'id' = 'TST962') <> 1 then fails := fails || ' todo-count'; end if;
    if jsonb_array_length(public.meeting_mom(t_host, d) -> 'people' -> 0 -> 'todos') is null then fails := fails || ' todo-mom'; end if;
    begin perform public.meeting_todo_done(t_b, v_t, true); fails := fails || ' other-tick'; exception when insufficient_privilege then null; end;
    perform public.meeting_todo_done(t_a, v_t, true);
    r := public.meeting_mine(t_a);
    if r -> 'todos' -> 0 ->> 'doneAt' is null or r -> 'todos' -> 0 ->> 'doneBy' <> 'Test A Mt' then fails := fails || ' mine-todo'; end if;
    if r -> 'meetings' -> 0 -> 'answers' ->> 'remarks' <> 'ok' then fails := fails || ' mine-meetings'; end if;
    if jsonb_array_length(public.meeting_person(t_host, 'TST962', d + 3) -> 'todos') <> 0 then fails := fails || ' todo-done-hidden-later'; end if;
    begin perform public.meeting_todo_delete(t_a, v_t); fails := fails || ' guest-delete'; exception when insufficient_privilege then null; end;
    perform public.meeting_todo_delete(t_host, v_t);
  end;

  -- Short form: no report, still the previous meeting.
  insert into sales_reports (employee_id, report_date, report_type) values ('TST962', d - 1, 'Normal');
  if jsonb_array_length(public.meeting_person(t_host, 'TST962', d) -> 'prevReports') <> 1 then fails := fails || ' report-normal'; end if;
  insert into employee_permissions values ('TST962', 'meetingShort', true);
  r := public.meeting_person(t_host, 'TST962', d + 1);
  if not (r ->> 'short')::boolean or jsonb_array_length(r -> 'prevReports') <> 0 or r -> 'prevAnswers' ->> 'remarks' <> 'ok' then fails := fails || ' short'; end if;

  -- Expected closures: host sets it, it stays for the month, a new month is blank, non-host blocked.
  perform public.meeting_expected_set(t_host, d, 'TST962', 3);
  if (public.meeting_person(t_host, 'TST962', d) ->> 'expected')::int is distinct from 3 then fails := fails || ' expected-set'; end if;
  if (select (pp ->> 'expected')::int from jsonb_array_elements(public.meeting_mom(t_host, d) -> 'people') pp where pp ->> 'id' = 'TST962') is distinct from 3 then fails := fails || ' expected-mom'; end if;
  if (public.meeting_person(t_host, 'TST962', date_trunc('month', d)::date) ->> 'expected')::int is distinct from 3 then fails := fails || ' expected-same-month'; end if;
  if public.meeting_person(t_host, 'TST962', (date_trunc('month', d) - interval '1 day')::date) ->> 'expected' is not null then fails := fails || ' expected-other-month'; end if;
  if (public.meeting_mine(t_a) ->> 'expected')::int is distinct from 3 then fails := fails || ' expected-mine'; end if;
  perform public.meeting_expected_set(t_host, d, 'TST962', null);
  if public.meeting_person(t_host, 'TST962', d) ->> 'expected' is not null then fails := fails || ' expected-clear'; end if;
  begin perform public.meeting_expected_set(t_b, d, 'TST962', 1); fails := fails || ' expected-non-host'; exception when insufficient_privilege then null; end;
  begin perform public.meeting_expected_set(t_host, d, 'TST962', -1); fails := fails || ' expected-negative'; exception when others then null; end;

  if fails <> '' then raise exception 'meeting_test: FAILED:%', fails; end if;
  raise notice 'meeting_test: PASSED';
end $$;

rollback;

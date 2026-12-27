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

  -- Own previous day: everyone; others: no. Today's answers stay hidden from the person.
  r := public.meeting_person(t_a, 'TST962', private.today());
  if r -> 'answers' <> 'null'::jsonb or r ->> 'name' is null then fails := fails || ' self-person'; end if;
  if public.meeting_person(t_a, 'TST962', d + 1) -> 'prevAnswers' ->> 'remarks' <> 'ok' then fails := fails || ' self-prev'; end if;
  begin perform public.meeting_person(t_a, 'TST963', private.today()); fails := fails || ' other-person'; exception when insufficient_privilege then null; end;

  if fails <> '' then raise exception 'meeting_test: FAILED:%', fails; end if;
  raise notice 'meeting_test: PASSED';
end $$;

rollback;

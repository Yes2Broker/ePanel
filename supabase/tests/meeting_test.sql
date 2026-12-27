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

  -- Not a host yet.
  begin perform public.meeting_start(t_host, 'host-session-1'); fails := fails || ' start-without-permission'; exception when insufficient_privilege then null; end;
  insert into employee_permissions values ('TST961', 'meetingHost', true);

  -- Nobody joins before the host starts. Admin can host too.
  begin perform public.meeting_join(t_a, 'a-session-0001'); fails := fails || ' join-before-start'; exception when invalid_parameter_value then null; end;
  if not (public.meeting_state(t_adm, null, 0) -> 'me' ->> 'isHost')::boolean then fails := fails || ' admin-host'; end if;
  if (public.meeting_state(t_b, null, 0) -> 'me' ->> 'isHost')::boolean then fails := fails || ' b-not-host'; end if;
  perform public.meeting_start(t_host, 'host-session-1');
  r := public.meeting_join(t_a, 'a-session-0001');
  if r -> 'roster' <> 'null'::jsonb then fails := fails || ' roster-for-guest'; end if;
  r := public.meeting_state(t_host, 'host-session-1', 0);
  if not (r -> 'me' ->> 'isHost')::boolean or not (r -> 'host' ->> 'live')::boolean then fails := fails || ' host-live'; end if;
  x := (select v from jsonb_array_elements(r -> 'roster') v where v ->> 'id' = 'TST962');
  if not (x ->> 'joined')::boolean or x ->> 'session' <> 'a-session-0001' or x -> 'groups' <> '["Yes2Broker"]'::jsonb then fails := fails || ' roster-a'; end if;
  x := (select v from jsonb_array_elements(r -> 'roster') v where v ->> 'id' = 'TST963');
  if (x ->> 'joined')::boolean or x -> 'groups' <> '["Zz Mt Project"]'::jsonb then fails := fails || ' roster-b'; end if;
  if not exists (select 1 from notifications where employee_id = 'TST963' and type = 'meeting') then fails := fails || ' notified'; end if;

  -- Offer / answer.
  begin perform public.meeting_signal(t_a, 'TST963', 'x-session', 'offer', '{"sdp":"x"}'); fails := fails || ' guest-offer'; exception when insufficient_privilege then null; end;
  perform public.meeting_signal(t_host, 'TST962', 'a-session-0001', 'offer', '{"sdp":"offer-sdp","hostSession":"host-session-1"}');
  r := public.meeting_state(t_a, 'a-session-0001', 0);
  if jsonb_array_length(r -> 'signals') <> 1 or r -> 'signals' -> 0 -> 'payload' ->> 'sdp' <> 'offer-sdp' then fails := fails || ' guest-gets-offer'; end if;
  if jsonb_array_length((public.meeting_state(t_a, 'a-session-old1', 0)) -> 'signals') <> 0 then fails := fails || ' other-session'; end if;
  perform public.meeting_signal(t_a, 'TST961', 'host-session-1', 'answer', '{"sdp":"answer-sdp","session":"a-session-0001"}');
  r := public.meeting_state(t_host, 'host-session-1', 0);
  if r -> 'signals' -> 0 ->> 'from' <> 'TST962' then fails := fails || ' host-gets-answer'; end if;

  -- Hand, mic, mute everyone.
  perform public.meeting_status(t_a, false, true);
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, 'host-session-1', 0) -> 'roster') v where v ->> 'id' = 'TST962');
  if x ->> 'handAt' is null or (x ->> 'mic')::boolean then fails := fails || ' hand-up'; end if;
  begin perform public.meeting_lower_hand(t_a, 'TST962'); fails := fails || ' guest-lower'; exception when insufficient_privilege then null; end;
  perform public.meeting_status(t_a, true, true);
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, 'host-session-1', 0) -> 'roster') v where v ->> 'id' = 'TST962');
  if x ->> 'handAt' is not null or not (x ->> 'mic')::boolean then fails := fails || ' mic-on-lowers-hand'; end if;
  perform public.meeting_mute_all(t_host);
  r := public.meeting_state(t_a, 'a-session-0001', 0);
  if r ->> 'muteAllAt' is null then fails := fails || ' mute-all'; end if;
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, 'host-session-1', 0) -> 'roster') v where v ->> 'id' = 'TST962');
  if (x ->> 'mic')::boolean then fails := fails || ' muted'; end if;
  perform public.meeting_status(t_a, false, true);
  perform public.meeting_lower_hand(t_host, 'TST962');
  if public.meeting_state(t_a, 'a-session-0001', 0) -> 'me' ->> 'handAt' is not null then fails := fails || ' lowered'; end if;

  -- Spotlight, leave.
  perform public.meeting_spotlight(t_host, 'TST962');
  if public.meeting_state(t_a, 'a-session-0001', 0) -> 'spotlight' ->> 'id' <> 'TST962' then fails := fails || ' spotlight'; end if;
  perform public.meeting_leave(t_a);
  x := (select v from jsonb_array_elements(public.meeting_state(t_host, 'host-session-1', 0) -> 'roster') v where v ->> 'id' = 'TST962');
  if (x ->> 'joined')::boolean then fails := fails || ' left'; end if;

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
  if r ->> 'notes' <> 'Push the new project this week.' or (select v -> 'joinedAt' from jsonb_array_elements(r -> 'people') v where v ->> 'id' = 'TST962') = 'null'::jsonb
     then fails := fails || ' mom'; end if;
  begin perform public.meeting_mom(t_a, d); fails := fails || ' guest-mom'; exception when insufficient_privilege then null; end;

  -- Own previous day: everyone; others: no. Today's answers stay hidden from the person.
  r := public.meeting_person(t_a, 'TST962', private.today());
  if r -> 'answers' <> 'null'::jsonb or r ->> 'name' is null then fails := fails || ' self-person'; end if;
  if public.meeting_person(t_a, 'TST962', d + 1) -> 'prevAnswers' ->> 'remarks' <> 'ok' then fails := fails || ' self-prev'; end if;
  begin perform public.meeting_person(t_a, 'TST963', private.today()); fails := fails || ' other-person'; exception when insufficient_privilege then null; end;

  -- Settings: Admin only, half-hour steps.
  begin perform public.meeting_settings_save(t_host, '10:00', true, null); fails := fails || ' host-settings'; exception when insufficient_privilege then null; end;
  begin perform public.meeting_settings_save(t_adm, '10:15', true, null); fails := fails || ' bad-time'; exception when others then null; end;
  begin perform public.meeting_settings_save(t_adm, '09:30', true, 'https://evil.example/x'); fails := fails || ' bad-link'; exception when others then null; end;
  perform public.meeting_settings_save(t_adm, '09:30', true, 'https://meet.google.com/abc-defg-hij');
  if public.meeting_settings_get(t_a) ->> 'time' <> '09:30' then fails := fails || ' settings'; end if;
  if public.meeting_state(t_a, null, 0) ->> 'link' <> 'https://meet.google.com/abc-defg-hij' then fails := fails || ' link'; end if;
  perform public.meeting_settings_save(t_adm, '09:30', true, null);   -- null keeps the link
  if public.meeting_settings_get(t_a) ->> 'link' <> 'https://meet.google.com/abc-defg-hij' then fails := fails || ' link-kept'; end if;

  perform public.meeting_end(t_host);
  if not (public.meeting_state(t_a, null, 0) -> 'host' ->> 'ended')::boolean then fails := fails || ' ended'; end if;
  delete from app_settings where key = 'meeting_link';

  if fails <> '' then raise exception 'meeting_test: FAILED:%', fails; end if;
  raise notice 'meeting_test: PASSED';
end $$;

rollback;

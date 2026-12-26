-- ===========================================================================
-- Test for cost_per_lead.sql with made-up data (fake people and fake platforms).
-- Runs in a transaction and ROLLS BACK: nothing is kept, safe on the live database.
-- Run:  psql ... -f supabase/tests/cost_per_lead_test.sql   (prints "cost_per_lead_test: PASSED")
-- ===========================================================================
begin;

do $$
declare
  tok text := 'cpl-test-token-admin-0001';
  tok_emp text := 'cpl-test-token-emp-0001';
  d date := private.today();
  p1 uuid; p2 uuid; p3 uuid; s1 uuid; s2 uuid; s3 uuid; pr uuid; pr2 uuid; r jsonb; x jsonb; ok boolean;
  fails text := '';
begin
  insert into employees (id, name, department, role, status, password_hash) values
    ('TST981', 'Test Admin Cpl', 'x', 'Admin', 'Active', 'x'), ('TST982', 'Test Emp Cpl', 'x', 'Employee', 'Active', 'x');
  insert into sessions (token_hash, employee_id, expires_at) values
    (encode(extensions.digest(tok, 'sha256'), 'hex'), 'TST981', now() + interval '1 hour'),
    (encode(extensions.digest(tok_emp, 'sha256'), 'hex'), 'TST982', now() + interval '1 hour');
  insert into list_items (kind, name) values ('source', 'Zz Test Portal') returning id into p1;
  insert into list_items (kind, name) values ('source', 'Zz Later Portal') returning id into p2;
  insert into list_items (kind, name) values ('source', 'Zz Empty Portal') returning id into p3;

  -- 1. Off by default, even for Admin.
  begin perform public.cpl_get(tok); fails := fails || ' admin-without-permission'; exception when insufficient_privilege then null; end;
  insert into employee_permissions values ('TST981', 'cpl', true), ('TST982', 'cpl', true);
  r := public.cpl_get(tok_emp);   -- any employee with the switch
  if r -> 'platforms' is null then fails := fails || ' get'; end if;

  -- 2. Subscriptions.
  s1 := public.cpl_subscription_save(tok, null, jsonb_build_object('sourceId', p1, 'cost', '10000', 'projects', '5', 'validityDays', '30',
          'activationDate', d - 10, 'validityMonths', '3'));
  s2 := public.cpl_subscription_save(tok, null, jsonb_build_object('sourceId', p2, 'cost', 3000, 'projects', 1, 'validityDays', 60,
          'activationDate', d + 5, 'validityMonths', 1));
  begin perform public.cpl_subscription_save(tok, null, jsonb_build_object('sourceId', p1, 'cost', 1, 'projects', 0, 'validityDays', 1, 'activationDate', d, 'validityMonths', 1));
        fails := fails || ' zero-projects'; exception when sqlstate '22023' then null; end;

  -- 3. Projects: name + subscription + activation date (picked); termination from the subscription.
  pr := public.cpl_project_save(tok, null, '  Alpha   Heights ', s1, d);
  if not (select activation_date = d and termination_date = d + 30 and name = 'Alpha Heights' from cpl_projects where id = pr) then fails := fails || ' dates-running'; end if;
  pr2 := public.cpl_project_save(tok_emp, null, 'Beta Towers', s2, d + 5);   -- termination capped at the subscription end
  if not (select activation_date = d + 5 and termination_date = (d + 5 + interval '1 month' - interval '1 day')::date from cpl_projects where id = pr2) then
    fails := fails || ' dates-capped'; end if;
  begin perform public.cpl_project_save(tok, null, 'Gamma', s2, d + 6); fails := fails || ' package-full'; exception when sqlstate '22023' then null; end;
  begin perform public.cpl_project_save(tok, null, 'Gamma', null, d); fails := fails || ' no-subscription'; exception when sqlstate '22023' then null; end;
  begin perform public.cpl_project_save(tok, null, 'Gamma', s1, d - 11); fails := fails || ' before-subscription'; exception when sqlstate '22023' then null; end;
  begin perform public.cpl_project_save(tok, null, 'Gamma', s1, d + 400); fails := fails || ' after-subscription'; exception when sqlstate '22023' then null; end;
  begin perform public.cpl_project_save(tok, null, '   ', s1, d); fails := fails || ' blank-name'; exception when sqlstate '22023' then null; end;
  -- Back-dated activation is allowed (inside the subscription); then moved back to today.
  perform public.cpl_project_save(tok, pr, 'Alpha Heights', s1, d - 3);
  if not (select activation_date = d - 3 and termination_date = d + 27 from cpl_projects where id = pr) then fails := fails || ' backdate'; end if;
  perform public.cpl_project_save(tok, pr, 'Alpha Heights', s1, d);

  -- 4. CRM counts: project = platform + name (any spacing / case) + inside its dates.
  perform public.cpl_upload(tok, jsonb_build_array(
    jsonb_build_object('source', 'zz test portal', 'project', 'alpha  heights', 'date', d::text, 'count', 4),
    jsonb_build_object('source', 'ZZTestPortal', 'project', 'Other', 'date', (d - 5)::text, 'count', 6),
    jsonb_build_object('source', 'Zz Test Portal', 'project', 'Alpha Heights', 'date', (d - 200)::text, 'count', 100),   -- before the subscription
    jsonb_build_object('source', 'FB Test', 'project', 'x', 'date', d::text, 'count', 3)), 113, true);
  r := public.cpl_get(tok);
  select v into x from jsonb_array_elements(r -> 'projects') v where v ->> 'id' = pr::text;
  if (x ->> 'leads')::int <> 4 or (x ->> 'cost')::numeric <> 2000 or (x ->> 'cpl')::numeric <> 500 then fails := fails || ' project-cpl:' || x::text; end if;
  select v into x from jsonb_array_elements(r -> 'subscriptions') v where v ->> 'id' = s1::text;
  if (x ->> 'leads')::int <> 10 or (x ->> 'cpl')::numeric <> 1000 or (x ->> 'used')::int <> 1 or x ->> 'status' <> 'Active' then fails := fails || ' sub-cpl:' || x::text; end if;
  select v into x from jsonb_array_elements(r -> 'summary') v where v ->> 'sourceId' = p1::text;
  if (x ->> 'leads')::int <> 10 or (x ->> 'cpl')::numeric <> 1000 then fails := fails || ' summary:' || x::text; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'upload' -> 'unmatched') v where v ->> 'source' = 'FB Test' and (v ->> 'leads')::int = 3) then fails := fails || ' unmatched'; end if;
  if (select v ->> 'status' from jsonb_array_elements(r -> 'projects') v where v ->> 'id' = pr2::text) <> 'Upcoming' then fails := fails || ' upcoming'; end if;

  -- 5. Alias: "FB Test" counts for the test portal.
  perform public.cpl_alias_save(tok, 'FB Test', p1);
  r := public.cpl_get(tok);
  if (select (v ->> 'leads')::int from jsonb_array_elements(r -> 'subscriptions') v where v ->> 'id' = s1::text) <> 13 then fails := fails || ' alias'; end if;
  if jsonb_array_length(r -> 'upload' -> 'unmatched') <> 0 then fails := fails || ' alias-unmatched'; end if;

  -- 6. Editing a subscription: package not below the projects added; projects follow new dates.
  begin perform public.cpl_subscription_save(tok, s2, jsonb_build_object('sourceId', p2, 'cost', 3000, 'projects', 0, 'validityDays', 60, 'activationDate', d + 5, 'validityMonths', 1));
        fails := fails || ' shrink'; exception when sqlstate '22023' then null; end;
  perform public.cpl_subscription_save(tok, s1, jsonb_build_object('sourceId', p1, 'cost', 10000, 'projects', 5, 'validityDays', 10, 'activationDate', d + 2, 'validityMonths', 3));
  if not (select activation_date = d + 2 and termination_date = d + 12 from cpl_projects where id = pr) then fails := fails || ' follow-dates'; end if;
  begin perform public.cpl_subscription_save(tok, s1, jsonb_build_object('sourceId', p3, 'cost', 1, 'projects', 5, 'validityDays', 10, 'activationDate', d, 'validityMonths', 3));
        fails := fails || ' platform-change'; exception when sqlstate '22023' then null; end;
  begin perform public.cpl_subscription_delete(tok, s1); fails := fails || ' delete-with-projects'; exception when sqlstate '22023' then null; end;
  perform public.cpl_project_save(tok, pr, 'Alpha Heights Phase 2', s1, d + 2);
  perform public.cpl_project_delete(tok, pr);
  perform public.cpl_subscription_delete(tok, s1);
  if exists (select 1 from cpl_subscriptions where id = s1) then fails := fails || ' delete'; end if;

  -- 7. Bulk import: all rows or none, problems listed by row; projects find their subscription by date.
  begin
    perform public.cpl_import(tok, 'subscriptions', jsonb_build_array(
      jsonb_build_object('platform', 'zz empty portal', 'cost', '6000', 'projects', '3', 'validityDays', '30', 'activationDate', d::text, 'validityMonths', '2'),
      jsonb_build_object('platform', 'Nope Portal', 'cost', '1', 'projects', '1', 'validityDays', '1', 'activationDate', d::text, 'validityMonths', '1')));
    fails := fails || ' import-bad-row';
  exception when sqlstate '22023' then
    if sqlerrm not like '%Row 3:%Nope Portal%' then fails := fails || ' import-message:' || sqlerrm; end if;
  end;
  if exists (select 1 from cpl_subscriptions where source_id = p3) then fails := fails || ' import-not-atomic'; end if;
  if public.cpl_import(tok, 'subscriptions', jsonb_build_array(
       jsonb_build_object('platform', 'ZZ Empty Portal', 'cost', '6000', 'projects', '3', 'validityDays', '30', 'activationDate', (d - 1)::text, 'validityMonths', '2'))) <> 1 then fails := fails || ' import-subs'; end if;
  if public.cpl_import(tok, 'projects', jsonb_build_array(
       jsonb_build_object('project', 'Imp One', 'platform', 'Zz Empty Portal', 'activationDate', ''),
       jsonb_build_object('project', 'Imp Two', 'platform', 'Zz Empty Portal', 'activationDate', (d - 1)::text))) <> 2 then fails := fails || ' import-projects'; end if;
  if not exists (select 1 from cpl_projects p join cpl_subscriptions x on x.id = p.subscription_id where x.source_id = p3 and p.name = 'Imp One' and p.activation_date = d)
    then fails := fails || ' import-default-date'; end if;
  begin perform public.cpl_import(tok, 'projects', jsonb_build_array(jsonb_build_object('project', 'Imp Three', 'platform', 'Zz Empty Portal', 'activationDate', (d - 30)::text)));
        fails := fails || ' import-no-sub'; exception when sqlstate '22023' then null; end;

  -- 8. Leads per creation date for the Listings filter.
  perform public.cpl_upload(tok, jsonb_build_array(
    jsonb_build_object('source', 'Zz Empty Portal', 'project', 'Imp One', 'date', d::text, 'count', 2),
    jsonb_build_object('source', 'Zz Empty Portal', 'project', 'imp one', 'date', (d + 1)::text, 'count', 3),
    jsonb_build_object('source', 'Zz Empty Portal', 'project', 'Imp One', 'date', (d - 1)::text, 'count', 9)), 14, true);   -- before its activation
  select v into x from jsonb_array_elements(public.cpl_get(tok) -> 'projects') v where v ->> 'name' = 'Imp One';
  if (x ->> 'leads')::int <> 5 or (x -> 'byDate' ->> d::text)::int <> 2 or (x -> 'byDate' ->> (d + 1)::text)::int <> 3 or x -> 'byDate' ? (d - 1)::text then
    fails := fails || ' by-date:' || x::text; end if;

  -- 9. Same project listed twice (overlapping): allowed, each lead counted once, for the newest listing.
  pr := public.cpl_project_save(tok, null, 'Imp One', (select id from cpl_subscriptions where source_id = p3), d + 1);
  r := public.cpl_get(tok);
  if (select (v ->> 'leads')::int from jsonb_array_elements(r -> 'projects') v where v ->> 'id' = pr::text) <> 3 then fails := fails || ' repeat-newest'; end if;
  if (select sum((v ->> 'leads')::int) from jsonb_array_elements(r -> 'projects') v where v ->> 'name' = 'Imp One') <> 5 then fails := fails || ' repeat-once'; end if;

  -- 10. Typed end date: kept (even past the subscription rule), and a subscription edit leaves it alone.
  update cpl_subscriptions set projects_in_package = 10 where source_id = p3;
  pr := public.cpl_project_save(tok, null, 'Fixed End', (select id from cpl_subscriptions where source_id = p3), d + 1, d + 3);
  if (select termination_date from cpl_projects where id = pr) <> d + 3 or not (select fixed_end from cpl_projects where id = pr) then fails := fails || ' fixed-end'; end if;
  begin perform public.cpl_project_save(tok, null, 'Bad End', (select id from cpl_subscriptions where source_id = p3), d + 5, d + 4); fails := fails || ' end-before'; exception when others then null; end;
  perform public.cpl_import(tok, 'projects', jsonb_build_array(jsonb_build_object('project', 'Imp End', 'platform', 'Zz Empty Portal', 'activationDate', (d + 1)::text, 'terminationDate', (d + 6)::text)));
  if (select termination_date from cpl_projects where name = 'Imp End') <> d + 6 then fails := fails || ' import-end'; end if;

  -- 11. Other CRM spelling: its leads count for the listed project; removing the match undoes it.
  x := public.cpl_get(tok);
  perform public.cpl_upload(tok, jsonb_build_array(
    jsonb_build_object('source', 'Zz Empty Portal', 'project', 'Imp One', 'date', (d + 1)::text, 'count', 2),
    jsonb_build_object('source', 'Zz Empty Portal', 'project', 'Imp-One Alt', 'date', (d + 1)::text, 'count', 4)), 6, true);
  pr := (select id from cpl_projects where name = 'Imp One' order by activation_date desc, created_at desc limit 1);
  r := public.cpl_get(tok);
  if (select sum((v ->> 'leads')::int) from jsonb_array_elements(r -> 'projects') v where v ->> 'name' = 'Imp One') <> 2 then fails := fails || ' alias-before'; end if;
  perform public.cpl_project_alias_save(tok, 'Imp-One Alt', 'imp one');
  r := public.cpl_get(tok);
  if (select sum((v ->> 'leads')::int) from jsonb_array_elements(r -> 'projects') v where v ->> 'name' = 'Imp One') <> 6 then fails := fails || ' alias-after'; end if;
  if not exists (select 1 from jsonb_array_elements(r -> 'projectAliases') v where v ->> 'crmName' = 'Imp-One Alt' and v ->> 'target' = 'imp one') then fails := fails || ' alias-list'; end if;
  begin perform public.cpl_project_alias_save(tok, 'Imp One', 'Imp One'); fails := fails || ' alias-self'; exception when others then null; end;
  perform public.cpl_project_alias_save(tok, 'Imp-One Alt', null);
  r := public.cpl_get(tok);
  if (select sum((v ->> 'leads')::int) from jsonb_array_elements(r -> 'projects') v where v ->> 'name' = 'Imp One') <> 2 then fails := fails || ' alias-removed'; end if;

  -- 12. Someone without the switch can't change anything.
  delete from employee_permissions where employee_id = 'TST982' and module = 'cpl';
  begin perform public.cpl_project_delete(tok_emp, pr2); fails := fails || ' emp-after-off'; exception when insufficient_privilege then null; end;

  if fails <> '' then raise exception 'cost_per_lead_test: FAILED:%', fails; end if;
  raise notice 'cost_per_lead_test: PASSED';
end $$;

rollback;

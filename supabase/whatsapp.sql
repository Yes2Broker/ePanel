-- ===========================================================================
-- WhatsApp reports through the WABA provider (AT Social API), next to the 10 PM email.
--   * Daily report: right after the 10 PM email job (template y2b_daily_report).
--   * Fortnight report: the 15th and the last day of the month at 10:05 PM IST, for the period
--     ending that day (template y2b_fortnight_report). Scheduled by whatsapp_schedule.sql.
-- Settings (Admin only): recipients (employees and/or typed numbers), template names, on/off.
-- Every send is logged (last 30 shown). A scheduled report is claimed once per report + date
-- (unique index), so it can never go out twice.
-- The provider keys live only in Vercel (WABA_API_KEY, WABA_USER_ID, WABA_NUMBER), never here.
-- Run after reports.sql, notifications.sql and performance.sql. Safe to re-run; deletes no data.
-- ===========================================================================

create table if not exists wa_settings (
  id int primary key default 1 check (id = 1),
  daily_on boolean not null default true,
  fortnight_on boolean not null default true,
  daily_template text not null default 'y2b_daily_report',
  fortnight_template text not null default 'y2b_fortnight_report',
  daily_employees text[] not null default '{}',
  daily_numbers text[] not null default '{}',        -- 10-digit Indian mobiles
  fortnight_employees text[] not null default '{}',
  fortnight_numbers text[] not null default '{}',
  updated_by text references employees(id) on update cascade,
  updated_at timestamptz
);
insert into wa_settings (id) values (1) on conflict do nothing;

create table if not exists wa_sends (
  id uuid primary key default gen_random_uuid(),
  report text not null check (report in ('daily', 'fortnight')),
  period_key date not null,                          -- the report date / the fortnight's first day
  kind text not null check (kind in ('scheduled', 'test')),
  sent_at timestamptz not null default now(),
  recipients int not null default 0,
  status text not null default 'sending',            -- sending, sent, partial, failed, dry-run
  response text,
  error text,
  sent_by text references employees(id) on update cascade
);
-- Idempotent: one scheduled send per report + date, ever.
create unique index if not exists wa_sends_once on wa_sends (report, period_key) where kind = 'scheduled';
create index if not exists wa_sends_time on wa_sends (sent_at desc);
alter table wa_settings enable row level security;
alter table wa_sends enable row level security;
revoke all on wa_settings, wa_sends from anon, authenticated;

-- Public bucket for the report images (random UUID names; files older than 30 days are deleted by the job).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('wa-reports', 'wa-reports', true, 5242880, array['image/png'])
    on conflict (id) do nothing;
  end if;
end $$;

-- India time now (a function, so tests can pin the clock).
create or replace function private.wa_now() returns timestamp
language sql stable as $$ select now() at time zone private.tz() $$;

-- "98765 43210", "+91 98765-43210", "09876543210" -> "9876543210"; anything else -> null.
create or replace function private.wa_mobile(p text) returns text
language sql immutable as $$
  select case when d ~ '^[6-9][0-9]{9}$' then d end
  from (select regexp_replace(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), '^(91|0)(?=[0-9]{10}$)', '') as d) x
$$;

create or replace function private.wa_require_admin(p_token text) returns employees
language plpgsql stable set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
begin
  if me.role is distinct from 'Admin' then raise exception 'Only Admin can do this.' using errcode = '42501'; end if;
  return me;
end $$;

-- Recipient numbers for a report, as 91XXXXXXXXXX, no duplicates (active employees' mobiles + typed numbers).
create or replace function private.wa_numbers(p_report text) returns text[]
language sql stable set search_path = public, private as $$
  select coalesce(array_agg(distinct '91' || m order by '91' || m), '{}')
  from (
    select private.wa_mobile(e.mobile) as m from wa_settings s, employees e
    where s.id = 1 and e.status = 'Active' and e.id = any (case p_report when 'daily' then s.daily_employees else s.fortnight_employees end)
    union all
    select private.wa_mobile(n) from wa_settings s, unnest(case p_report when 'daily' then s.daily_numbers else s.fortnight_numbers end) n where s.id = 1
  ) x where m is not null
$$;

-- What one send needs: template, numbers, the body variables and the image data.
create or replace function private.wa_payload(p_report text, p_date date, p_numbers text[], p_log uuid) returns jsonb
language plpgsql stable set search_path = public, private as $$
declare
  s wa_settings := (select x from wa_settings x where id = 1);
  r jsonb; top jsonb;
begin
  if p_report = 'daily' then
    return jsonb_build_object('id', p_log, 'report', 'daily', 'template', s.daily_template, 'numbers', to_jsonb(p_numbers),
      'vars', jsonb_build_array(to_char(p_date, 'FMDD Mon YYYY')),
      'data', (select g from jsonb_array_elements(private.email_payload(p_date) -> 'groups') g where g ->> 'type' = 'Normal' limit 1),
      'date', p_date);
  end if;
  r := private.perf_report(p_date);
  top := (select a from jsonb_array_elements(r -> 'awards') a where a ->> 'key' = 'visits');
  return jsonb_build_object('id', p_log, 'report', 'fortnight', 'template', s.fortnight_template, 'numbers', to_jsonb(p_numbers),
    'vars', jsonb_build_array(r -> 'period' ->> 'label', coalesce(top ->> 'name', 'the whole team'), coalesce(top ->> 'value', '0')),
    'data', r, 'date', r -> 'period' ->> 'start');
end $$;

-- ---------------------------------------------------------------------------
-- Admin: settings page
-- ---------------------------------------------------------------------------
create or replace function public.wa_settings_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare
  me employees := private.wa_require_admin(p_token);
  s wa_settings := (select x from wa_settings x where id = 1);
begin
  return jsonb_build_object(
    'dailyOn', s.daily_on, 'fortnightOn', s.fortnight_on, 'dailyTemplate', s.daily_template, 'fortnightTemplate', s.fortnight_template,
    'dailyEmployees', to_jsonb(s.daily_employees), 'dailyNumbers', to_jsonb(s.daily_numbers),
    'fortnightEmployees', to_jsonb(s.fortnight_employees), 'fortnightNumbers', to_jsonb(s.fortnight_numbers),
    'myMobile', private.wa_mobile(me.mobile) is not null,
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'hasMobile', private.wa_mobile(e.mobile) is not null) order by e.name)
                        from employees e where e.status = 'Active'), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.sent_at, 'report', l.report, 'date', l.period_key, 'kind', l.kind,
                       'recipients', l.recipients, 'status', l.status, 'response', l.response, 'error', l.error) order by l.sent_at desc)
                     from (select * from wa_sends order by sent_at desc limit 30) l), '[]'::jsonb));
end $$;

create or replace function public.wa_settings_save(p_token text, p jsonb) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.wa_require_admin(p_token);
  v_bad text[];
  v_dt text := btrim(coalesce(p ->> 'dailyTemplate', ''));
  v_ft text := btrim(coalesce(p ->> 'fortnightTemplate', ''));
begin
  select array_agg(n) into v_bad
  from (select jsonb_array_elements_text(coalesce(p -> 'dailyNumbers', '[]')) n
        union all select jsonb_array_elements_text(coalesce(p -> 'fortnightNumbers', '[]'))) x
  where private.wa_mobile(n) is null;
  if v_bad is not null then
    raise exception 'Not a 10-digit Indian mobile: %', array_to_string(v_bad, ', ') using errcode = '22023';
  end if;
  if v_dt !~ '^[a-z0-9_]{1,100}$' or v_ft !~ '^[a-z0-9_]{1,100}$' then
    raise exception 'Template names use lowercase letters, digits and _ only.' using errcode = '22023';
  end if;
  update wa_settings set
    daily_on = coalesce((p ->> 'dailyOn')::boolean, daily_on),
    fortnight_on = coalesce((p ->> 'fortnightOn')::boolean, fortnight_on),
    daily_template = v_dt, fortnight_template = v_ft,
    daily_employees = array(select distinct x from jsonb_array_elements_text(coalesce(p -> 'dailyEmployees', '[]')) x where exists (select 1 from employees e where e.id = x)),
    fortnight_employees = array(select distinct x from jsonb_array_elements_text(coalesce(p -> 'fortnightEmployees', '[]')) x where exists (select 1 from employees e where e.id = x)),
    daily_numbers = array(select distinct private.wa_mobile(x) from jsonb_array_elements_text(coalesce(p -> 'dailyNumbers', '[]')) x),
    fortnight_numbers = array(select distinct private.wa_mobile(x) from jsonb_array_elements_text(coalesce(p -> 'fortnightNumbers', '[]')) x),
    updated_by = me.id, updated_at = now()
  where id = 1;
end $$;

-- "Send test to me": the Admin's own mobile only; logged as a test (never blocks the scheduled send).
create or replace function public.wa_test_claim(p_token text, p_report text) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.wa_require_admin(p_token);
  v_m text := private.wa_mobile(me.mobile);
  v_date date; v_id uuid;
begin
  if p_report not in ('daily', 'fortnight') then raise exception 'Unknown report.' using errcode = '22023'; end if;
  if v_m is null then raise exception 'Add your 10-digit mobile to your profile first.' using errcode = '22023'; end if;
  v_date := case p_report when 'daily' then private.today() else private.perf_start(private.perf_start(private.today()) - 1) end;
  insert into wa_sends (report, period_key, kind, recipients, sent_by) values (p_report, v_date, 'test', 1, me.id) returning id into v_id;
  return private.wa_payload(p_report, v_date, array['91' || v_m], v_id);
end $$;

-- ---------------------------------------------------------------------------
-- Scheduler (CRON_SECRET): claim a report once, then record the outcome
-- ---------------------------------------------------------------------------
-- Returns the payload when the report is due, switched on, has recipients and hasn't been claimed yet; else null.
--   daily: from the 10 PM email time until midnight (the email job calls right after sending).
--   fortnight: the 15th or the month's last day, from 10:05 PM, for the fortnight ending today.
create or replace function public.wa_claim(p_secret text, p_report text) returns jsonb
language plpgsql volatile security definer set search_path = public, private as $$
declare
  v_now timestamp := private.wa_now();
  v_today date := v_now::date;
  s wa_settings := (select x from wa_settings x where id = 1);
  v_nums text[]; v_key date; v_id uuid;
begin
  if not private.push_secret_ok(p_secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if p_report = 'daily' then
    if not s.daily_on or to_char(v_now, 'HH24:MI') < private.email_time() then return null; end if;
    v_key := v_today;
  elsif p_report = 'fortnight' then
    if not s.fortnight_on or to_char(v_now, 'HH24:MI') < '22:05'
       or v_today <> private.perf_end(private.perf_start(v_today)) then return null; end if;   -- the 15th or the month's last day
    v_key := private.perf_start(v_today);
  else
    raise exception 'Unknown report.' using errcode = '22023';
  end if;
  v_nums := private.wa_numbers(p_report);
  if cardinality(v_nums) = 0 then return null; end if;
  insert into wa_sends (report, period_key, kind, recipients) values (p_report, v_key, 'scheduled', cardinality(v_nums))
  on conflict (report, period_key) where kind = 'scheduled' do nothing
  returning id into v_id;
  if v_id is null then return null; end if;      -- already sent (or being sent)
  return private.wa_payload(p_report, case p_report when 'daily' then v_today else v_key end, v_nums, v_id);
end $$;

-- The outcome of a send (scheduler secret, or the Admin who sent the test).
create or replace function public.wa_log_result(p_auth text, p_id uuid, p_status text, p_response text, p_error text) returns void
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees;
begin
  if not private.push_secret_ok(p_auth) then
    me := private.wa_require_admin(p_auth);
    if not exists (select 1 from wa_sends where id = p_id and kind = 'test' and sent_by = me.id) then
      raise exception 'Not allowed.' using errcode = '42501';
    end if;
  end if;
  update wa_sends set status = left(coalesce(p_status, 'failed'), 20), response = left(p_response, 1000), error = left(p_error, 500)
  where id = p_id;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('wa_settings_get', 'wa_settings_save', 'wa_test_claim', 'wa_claim', 'wa_log_result')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;

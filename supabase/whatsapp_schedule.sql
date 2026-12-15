-- OPTIONAL, like email_schedule.sql. Calls /api/cron/whatsapp every day at 10:05 PM IST
-- (16:35 UTC). That call sends the fortnight report on the 15th and the month's last day, and
-- the daily report if the 10 PM email job's call missed it. The daily report itself goes out
-- from the email job (daily-report-email) right after the email; nothing is ever sent twice.
-- Run after whatsapp.sql and email_schedule.sql. Safe to re-run (replaces this job only).
--
-- BEFORE RUNNING: replace the two values on the lines marked "EDIT" (same as email_schedule.sql).
-- Don't save this file with the real secret in it, and don't commit it.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_secret text := 'PASTE-THE-SAME-VALUE-AS-CRON_SECRET-HERE';   -- EDIT
  v_url text := 'https://epanel.yes2broker.in';                  -- EDIT if your domain differs
begin
  if v_secret like 'PASTE-%' or length(v_secret) < 24 then
    raise exception 'Set v_secret to your CRON_SECRET (at least 24 characters) before running.';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-reports';
  perform cron.schedule(
    'whatsapp-reports',
    '35 16 * * *',
    format(
      $job$select net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb, timeout_milliseconds := 60000)$job$,
      v_url || '/api/cron/whatsapp',
      jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json')::text
    )
  );
end $$;

-- Check: one row, schedule "35 16 * * *".
select jobname, schedule, active from cron.job where jobname = 'whatsapp-reports';

-- הצבות 2.20: בריאות המערכת, התראות שנתקעו, וניקוי יומני ריצה. No table is changed, no customer data is touched. Safe to run again.

-- what the manager sees under "הגדרות": space, waiting messages, faults, last backup, who has no notifications
create or replace function public.hz_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.hz_role(),'') <> 'manager' then raise exception 'not_allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'filesMb', (select round(coalesce(sum((metadata->>'size')::bigint),0) / 1048576.0) from storage.objects),
    'dbMb', round(pg_database_size(current_database()) / 1048576.0),
    'pushStuck', (select count(*) from public.hz_push_queue where sent_at is null and at between now() - interval '1 day' and now() - interval '15 minutes'),
    'errors24', (select count(*) from public.hz_errors where at > now() - interval '24 hours'),
    'bellBad', (select count(*) from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                 where j.jobname = 'hz-bell' and d.status = 'failed' and d.start_time > now() - interval '24 hours'),
    'bellLast', (select max(d.start_time) from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'hz-bell'),
    'backupAt', (select data->'at' from public.hz_docs where path = 'settings/backup' and not deleted),
    'noPush', (select coalesce(jsonb_agg(u.display_name order by u.display_name), '[]'::jsonb) from public.hz_users u
                where u.active and u.display_name not like 'קלוד%' and not exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id)));
end $$;
revoke all on function public.hz_health() from public, anon, authenticated;
grant execute on function public.hz_health() to authenticated;

-- every 10 minutes: the 24 hour reminders, and also a message that a phone queued but could not send (at most a day old)
create or replace function public.hz_bell_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.hz_bell_remind() > 0 or exists (select 1 from public.hz_push_queue
       where sent_at is null and at between now() - interval '1 day' and now() - interval '2 minutes') then
    perform net.http_post(url := 'https://yajugfebxmehsiegoutp.supabase.co/functions/v1/hatzavot-bell', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hz-cron', (select value #>> '{}' from public.hz_config where key = 'cron')));
  end if;
end $$;
revoke all on function public.hz_bell_tick() from public, anon, authenticated;

-- not used since hz_bell_send
drop function if exists public.hz_bell_push(text, jsonb, text);

-- the scheduler's own run log grew for ever (36 MB of 500). Runs older than 7 days are dropped every night
select cron.schedule('hz-cron-log', '17 0 * * *', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);

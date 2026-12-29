-- גשר לוואן דרייב: עותק מאומת של קובצי ההצבות והאחזקה. Only adds objects named hz_od*, and one cron job.
-- Nothing here deletes or changes a file. Safe to run again. Needs pg_cron, pg_net and the function onedrive-bridge.
create table if not exists public.hz_od_files (
  bucket text not null, name text not null, etag text not null default '', size bigint not null default 0,
  item text, hash text, copied_at timestamptz, tries integer not null default 0, err text, tried_at timestamptz,
  primary key (bucket, name));
alter table public.hz_od_files enable row level security;
revoke all on public.hz_od_files from anon, authenticated;

-- files that have no verified copy of their present version. A file that failed waits longer each time
create or replace function public.hz_od_open() returns table (bucket text, name text, etag text, size bigint, mime text, created timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name, coalesce(o.metadata->>'eTag',''), coalesce((o.metadata->>'size')::bigint,0), o.metadata->>'mimetype', o.created_at
    from storage.objects o left join public.hz_od_files f on f.bucket = o.bucket_id and f.name = o.name and f.etag = coalesce(o.metadata->>'eTag','')
   where o.bucket_id in ('hatzavot','maintenance-reports') and o.metadata is not null and f.copied_at is null
     and (f.tried_at is null or f.tried_at < now() - least(f.tries * f.tries, 288) * interval '5 minutes')
$$;

-- one batch at a time: at most 25 files and about 60 MB
create or replace function public.hz_od_claim() returns table (bucket text, name text, etag text, size bigint, mime text)
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into public.hz_config (key, value) values ('od_lock', to_jsonb(extract(epoch from now())))
    on conflict (key) do update set value = excluded.value where (public.hz_config.value #>> '{}')::numeric < extract(epoch from now()) - 240;
  if not found then return; end if;
  return query select x.bucket, x.name, x.etag, x.size, x.mime from (
      select o.*, sum(o.size) over (order by o.created, o.bucket, o.name) run, row_number() over (order by o.created, o.bucket, o.name) n from public.hz_od_open() o) x
     where x.n = 1 or (x.n <= 25 and x.run <= 60000000) order by x.n;
  if not found then delete from public.hz_config where key = 'od_lock'; end if;
end $$;
create or replace function public.hz_od_release() returns void
language sql security definer set search_path = '' as $$ delete from public.hz_config where key = 'od_lock' $$;

create or replace function public.hz_od_done(p_bucket text, p_name text, p_etag text, p_size bigint, p_item text, p_hash text, p_err text) returns void
language sql security definer set search_path = '' as $$
  insert into public.hz_od_files as f (bucket, name, etag, size, item, hash, copied_at, tries, err, tried_at)
  values (p_bucket, p_name, p_etag, p_size, p_item, p_hash, case when p_err is null then now() end, 1, p_err, now())
  on conflict (bucket, name) do update set etag = excluded.etag, size = excluded.size, item = coalesce(excluded.item, f.item), hash = excluded.hash,
    copied_at = excluded.copied_at, err = excluded.err, tried_at = now(), tries = case when f.etag = excluded.etag then f.tries + 1 else 1 end
$$;

-- the drive was disconnected: one push message to Nadav, at most once in 24 hours, not on Shabbat
create or replace function public.hz_od_alert(p_why text, p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t timestamp := p_now at time zone 'Asia/Jerusalem';
begin
  if (extract(dow from t) = 5 and t::time >= '16:00') or (extract(dow from t) = 6 and t::time < '21:00') then return false; end if;
  if exists (select 1 from public.hz_config where key = 'od_alert' and (value #>> '{}')::timestamptz > p_now - interval '24 hours') then return false; end if;
  insert into public.hz_config values ('od_alert', to_jsonb(p_now)) on conflict (key) do update set value = excluded.value;
  insert into public.hz_push_queue (user_id, title, body, client_id)
  select public.hz_bell_user(), 'הגיבוי לוואן דרייב נעצר', case p_why when 'full' then 'אין מקום בדרייב של PV' when 'secret' then 'המפתח של האפליקציה פג או הוחלף' else 'צריך לאשר שוב את החיבור עם PV' end || ' – הגדרות באפליקציה', null
   where exists (select 1 from public.hz_push_subs where user_id = public.hz_bell_user());
  return true;
end $$;

create or replace function public.hz_od_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare s jsonb;
begin
  if not exists (select 1 from public.hz_config where key = 'od_token') then return; end if;
  select value into s from public.hz_config where key = 'od_status';
  if s->>'ok' = 'false' then
    perform public.hz_od_alert(s->>'why');
    if s->>'why' <> 'full' or (s->>'at')::numeric / 1000 > extract(epoch from now()) - 21600 then return; end if;  -- a full drive is tried again every 6 hours
  end if;
  if exists (select 1 from public.hz_od_open()) then
    perform net.http_post(url := 'https://yajugfebxmehsiegoutp.supabase.co/functions/v1/onedrive-bridge', body := '{}'::jsonb, timeout_milliseconds := 120000,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hz-cron', (select value #>> '{}' from public.hz_config where key = 'cron')));
  end if;
end $$;

create or replace function public.hz_od_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.hz_role(),'') <> 'manager' then raise exception 'not_allowed' using errcode = '42501'; end if;
  return jsonb_build_object('connected', exists (select 1 from public.hz_config where key = 'od_token'),
    'status', (select value - 'x' from public.hz_config where key = 'od_status'),
    'total', (select count(*) from storage.objects where bucket_id in ('hatzavot','maintenance-reports')),
    'copied', (select count(*) from storage.objects o join public.hz_od_files f on f.bucket = o.bucket_id and f.name = o.name and f.etag = coalesce(o.metadata->>'eTag','') where f.copied_at is not null),
    'failed', (select count(*) from public.hz_od_files where copied_at is null and tries >= 3),
    'last', (select max(copied_at) from public.hz_od_files));
end $$;

revoke all on function public.hz_od_open(), public.hz_od_claim(), public.hz_od_release(), public.hz_od_tick(), public.hz_od_state(),
  public.hz_od_done(text,text,text,bigint,text,text,text), public.hz_od_alert(text,timestamptz) from public, anon, authenticated;
grant execute on function public.hz_od_claim(), public.hz_od_release(), public.hz_od_done(text,text,text,bigint,text,text,text), public.hz_od_alert(text,timestamptz) to service_role;
grant execute on function public.hz_od_state() to authenticated;
select cron.schedule('hz-od', '*/5 * * * *', 'select public.hz_od_tick()');

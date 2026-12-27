-- הצבות: פעמון ליד "הערות תפעול" – התראה לנדב, ותזכורת כל 24 שעות עד שמסומן "טופל".
-- Only adds objects whose names start with "hz_bell", one hz_config row and one cron job.
-- Safe to run more than once. Needs pg_cron and pg_net (both already on) and the function hatzavot-bell.
-- installs.opsBell = { at, byName, added, text, doneAt, doneBy }   open = has "at" and no "doneAt"

create table if not exists public.hz_bell_sent (path text primary key, last_at timestamptz not null);
alter table public.hz_bell_sent enable row level security;
revoke all on public.hz_bell_sent from anon, authenticated;

create or replace function public.hz_bell_user() returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.hz_users where lower(login) = 'pv@menergy.co.il' and active limit 1
$$;

create or replace function public.hz_bell_push(p_id text, d jsonb, p_title text) returns void
language sql security definer set search_path = '' as $$
  insert into public.hz_push_queue (user_id, title, body, client_id)
  select public.hz_bell_user(), left(p_title || coalesce(d->>'name',''), 120), left(coalesce(d#>>'{opsBell,added}',''), 180), 'i:' || p_id
   where exists (select 1 from public.hz_push_subs where user_id = public.hz_bell_user())
$$;

-- a new ring goes out at once: hz_write sees the queued message and the app asks to send it
create or replace function public.hz_bell_ring() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.coll = 'installs' and not new.deleted and jsonb_typeof(new.data#>'{opsBell,at}') = 'number'
     and coalesce(new.data#>>'{opsBell,doneAt}','') = ''
     and (tg_op = 'INSERT' or (new.data#>'{opsBell,at}') is distinct from (old.data#>'{opsBell,at}')) then
    insert into public.hz_bell_sent values (new.path, now()) on conflict (path) do update set last_at = now();
    perform public.hz_bell_push(new.id, new.data, 'הערת תפעול – ');
  end if;
  return null;
end $$;
drop trigger if exists hz_bell_ring on public.hz_docs;
create trigger hz_bell_ring after insert or update on public.hz_docs for each row execute function public.hz_bell_ring();

-- every 24 hours for a bell that is still open. Nothing from Friday 16:00 to Saturday 21:00 (Israel);
-- what fell due then goes out right after.
create or replace function public.hz_bell_remind(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare t timestamp := p_now at time zone 'Asia/Jerusalem'; x record; n integer := 0;
begin
  if (extract(dow from t) = 5 and t::time >= '16:00') or (extract(dow from t) = 6 and t::time < '21:00') then return 0; end if;
  for x in select h.path, h.id, h.data from public.hz_docs h left join public.hz_bell_sent s on s.path = h.path
            where h.coll = 'installs' and not h.deleted and jsonb_typeof(h.data#>'{opsBell,at}') = 'number'
              and coalesce(h.data#>>'{opsBell,doneAt}','') = ''
              and coalesce(s.last_at, to_timestamp((h.data#>>'{opsBell,at}')::numeric / 1000)) <= p_now - interval '24 hours' loop
    insert into public.hz_bell_sent values (x.path, p_now) on conflict (path) do update set last_at = p_now;
    perform public.hz_bell_push(x.id, x.data, 'תזכורת, טרם טופל – ');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.hz_bell_tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.hz_bell_remind() > 0 then
    perform net.http_post(url := 'https://yajugfebxmehsiegoutp.supabase.co/functions/v1/hatzavot-bell', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-hz-cron', (select value #>> '{}' from public.hz_config where key = 'cron')));
  end if;
end $$;

-- does Nadav have a device with notifications on?
create or replace function public.hz_bell_ready() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.hz_role() in ('manager','office'), false)
     and exists (select 1 from public.hz_push_subs where user_id = public.hz_bell_user())
$$;

revoke all on function public.hz_bell_user(), public.hz_bell_push(text, jsonb, text), public.hz_bell_ring(),
  public.hz_bell_remind(timestamptz), public.hz_bell_tick(), public.hz_bell_ready() from public, anon, authenticated;
grant execute on function public.hz_bell_ready() to authenticated;

insert into public.hz_config (key, value)
  values ('cron', to_jsonb(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))) on conflict (key) do nothing;
select cron.schedule('hz-bell', '*/10 * * * *', 'select public.hz_bell_tick()');

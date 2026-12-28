-- הצבות: פעמון לכל משתמש משרד. ההתראה, התזכורת כל 24 שעות וה"טופל" הם של מי שסומן.
-- installs.opsBell = הפעמון של נדב (כמו קודם) · installs."bell_<user_id>" = הפעמון של משתמש משרד אחר
-- Replaces functions of 20261227_hatzavot_bell.sql only. No table is changed, no data is touched. Safe to run again.

-- who can be rung: active office users. The user of the automatic tasks ("קלוד") is not a person
create or replace function public.hz_bell_can(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hz_users where user_id = p_user and active and role in ('manager','office') and display_name not like 'קלוד%')
$$;

-- the bells of one installation: key in the document, who it is for, the bell itself
create or replace function public.hz_bells(d jsonb) returns table (k text, uid uuid, b jsonb)
language sql stable security definer set search_path = '' as $$
  select e.key, case when e.key = 'opsBell' then public.hz_bell_user() else substr(e.key, 6)::uuid end, e.value
    from jsonb_each(case when jsonb_typeof(d) = 'object' then d else '{}'::jsonb end) e
   where (e.key = 'opsBell' or e.key ~ '^bell_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     and jsonb_typeof(e.value->'at') = 'number' and coalesce(e.value->>'doneAt','') = ''
$$;

create or replace function public.hz_bell_send(p_uid uuid, p_id text, p_name text, b jsonb, p_title text) returns void
language sql security definer set search_path = '' as $$
  insert into public.hz_push_queue (user_id, title, body, client_id)
  select p_uid, left(p_title || coalesce(p_name,''), 120), left(coalesce(b->>'added',''), 180), 'i:' || p_id
   where public.hz_bell_can(p_uid) and exists (select 1 from public.hz_push_subs where user_id = p_uid)
$$;

create or replace function public.hz_bell_ring() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  if new.coll = 'installs' and not new.deleted then
    for x in select * from public.hz_bells(new.data) loop
      if tg_op = 'INSERT' or (x.b->'at') is distinct from (old.data->x.k->'at') then
        insert into public.hz_bell_sent values (new.path || case when x.k = 'opsBell' then '' else '#' || x.k end, now())
          on conflict (path) do update set last_at = now();
        perform public.hz_bell_send(x.uid, new.id, new.data->>'name', x.b, 'הערת תפעול – ');
      end if;
    end loop;
  end if;
  return null;
end $$;

create or replace function public.hz_bell_remind(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as $$
declare t timestamp := p_now at time zone 'Asia/Jerusalem'; x record; n integer := 0;
begin
  if (extract(dow from t) = 5 and t::time >= '16:00') or (extract(dow from t) = 6 and t::time < '21:00') then return 0; end if;
  for x in select q.* from (select h.id, h.data->>'name' as name, z.uid, z.b, h.path || case when z.k = 'opsBell' then '' else '#' || z.k end as sp
             from public.hz_docs h cross join lateral public.hz_bells(h.data) z where h.coll = 'installs' and not h.deleted) q
           left join public.hz_bell_sent s on s.path = q.sp
           where coalesce(s.last_at, to_timestamp((q.b->>'at')::numeric / 1000)) <= p_now - interval '24 hours' loop
    insert into public.hz_bell_sent values (x.sp, p_now) on conflict (path) do update set last_at = p_now;
    perform public.hz_bell_send(x.uid, x.id, x.name, x.b, 'תזכורת, טרם טופל – ');
    n := n + 1;
  end loop;
  return n;
end $$;

-- for the bell buttons: names, and whether each has a device with notifications on
create or replace function public.hz_bell_users() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when coalesce(public.hz_role(),'') in ('manager','office','viewer') then
    coalesce((select jsonb_agg(jsonb_build_object('id', u.user_id, 'name', u.display_name, 'main', u.user_id = public.hz_bell_user(),
        'device', exists (select 1 from public.hz_push_subs p where p.user_id = u.user_id))
        order by (u.user_id = public.hz_bell_user()) desc, u.display_name)
      from public.hz_users u where public.hz_bell_can(u.user_id)), '[]'::jsonb)
  else '[]'::jsonb end
$$;

revoke all on function public.hz_bell_can(uuid), public.hz_bells(jsonb), public.hz_bell_send(uuid, text, text, jsonb, text),
  public.hz_bell_ring(), public.hz_bell_remind(timestamptz), public.hz_bell_users() from public, anon, authenticated;
grant execute on function public.hz_bell_users() to authenticated;

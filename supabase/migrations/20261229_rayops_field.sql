-- RayOps 2.29: מיקום לפי כתובת, ובירור מונה מהשטח. Changes four existing functions by exact text; stops if the text is not there. Safe to run again.
-- who gets the meter questions: Natali; nobody by that name -> the whole office
create or replace function public.hz_meter_user() returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.hz_users where active and role in ('manager','office') and display_name like 'נטלי%' order by created_at limit 1
$$;
revoke all on function public.hz_meter_user() from public, anon, authenticated;

do $m$
declare
  x text[][] := array[
    ['hz_field_view', 'meterAsk', $a$'structure','siteClass')$a$, $b$'structure','siteClass','geo','meterAsk')$b$],
    ['hz_field_bad', 'meterAsk', $a$when k in ('preRoof','measureFile','entryForm') then$a$, $b$when k = 'geo' then jsonb_typeof(v) <> 'object' or length(v::text) > 1500 or jsonb_typeof(v->'lat') is distinct from 'number' or jsonb_typeof(v->'lng') is distinct from 'number'
    when k = 'meterAsk' then jsonb_typeof(v) <> 'object' or length(coalesce(v->>'site','')) not between 1 and 40
    when k in ('preRoof','measureFile','entryForm') then$b$],
    ['hz_write', 'meterAsk', $a$'contactReqAt','updatedAt'];$a$, $b$'contactReqAt','updatedAt','geo','meterAsk'];$b$],
    ['hz_write', 'hz_meter_user', $a$        if d ? 'entryForm' then$a$, $b$        if jsonb_typeof(d->'meterAsk') = 'object' then
          -- who, when and the order's number come from the server
          d := d || jsonb_build_object('meterAsk', jsonb_build_object('site', d#>>'{meterAsk,site}', 'at', now_ms, 'order', coalesce(cur.data->>'meterNumber',''),
            'byName', (select display_name from public.hz_users where user_id = auth.uid())));
        end if;
        if d ? 'entryForm' then$b$],
    ['hz_write', $q$'contact','meter'$q$, $a$'workDone','contact')$a$, $b$'workDone','contact','meter')$b$],
    ['hz_write', $q$'type' = 'meter' and$q$, $a$'read', false, 'sentAt', null, 'at', now_ms);$a$, $b$'read', false, 'sentAt', null, 'at', now_ms)
          || case when d->>'type' = 'meter' and public.hz_meter_user() is not null then jsonb_build_object('toUserId', public.hz_meter_user()) else '{}'::jsonb end;$b$],
    ['hz_push_events', 'meterAsk', $a$  -- to the office: the field asks for the client's phone number$a$, $b$  -- the meter on site differs from the order: to Natali, or to the whole office
  if not p_office and jsonb_typeof(n->'meterAsk') = 'object' and (n#>>'{meterAsk,at}') is distinct from (o#>>'{meterAsk,at}') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, 'מונה שונה באתר – לבירור', left(b || ' · באתר ' || coalesce(n#>>'{meterAsk,site}','') || ', בהזמנה ' || coalesce(n->>'meterNumber','אין'), 180), p_id from public.hz_users u
     where u.active and u.role in ('manager','office') and u.user_id = coalesce(public.hz_meter_user(), u.user_id)
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- to the office: the field asks for the client's phone number$b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 and not (x[i][1] = 'hz_write' and x[i][2] = 'meterAsk' and position(x[i][3] in d) > 0) then continue; end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;

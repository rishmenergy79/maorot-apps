-- RayOps 2.30: "נדרשת השלמה" (רק הזמנה מלאה, או באישור אנה, עוברת ל"הסתיימו") ומועד כניסה מהשטח.
-- Changes existing functions by exact text; stops if the text is not there. Safe to run again.
create or replace function public.hz_anna_user() returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.hz_users where active and role in ('manager','office') and display_name like 'אנה%' order by created_at limit 1
$$;
revoke all on function public.hz_anna_user() from public, anon, authenticated;

-- a finished job has all its materials. The same list as compMissing() in app.js
create or replace function public.hz_full(d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(d#>>'{entryForm,submittedAt}','') <> '' and coalesce(d#>>'{preRoof,at}','') <> ''
    and (coalesce(jsonb_path_exists(d, 'lax $.entryForm.panelPhotos[*].id'), false) or coalesce(jsonb_path_exists(d, 'lax $.reportPhotos[*] ? (@.item == "panel").id'), false))
    and (upg or coalesce(d#>>'{entryForm,meterPhoto,id}','') <> '' or coalesce(jsonb_path_exists(d, 'lax $.reportPhotos[*] ? (@.item == "meter").id'), false))
    and (upg or not case when coalesce(d#>>'{entryForm,prodMeter}','') <> '' then d#>>'{entryForm,prodMeter}' = 'כן' else coalesce(d->>'hasProdMeter','') = 'true' end
         or coalesce(d#>>'{entryForm,prodMeterPhoto,id}','') <> '')
    and coalesce(d#>>'{layouts,-1,status}','') = 'approved' and coalesce(d#>>'{layouts,-1,file,id}','') <> ''
  from (select coalesce(d->>'upgradeManual', d->>'upgradeAuto', case when d->>'orderType' = 'upgrade' then 'true' else 'false' end) = 'true' upg) z
$$;
revoke all on function public.hz_full(jsonb) from public, anon, authenticated;

-- the date the field goes in: the open installation on the board that belongs to the file. One only, otherwise the office decides
create or replace function public.hz_enter_date(p_client text, p_data jsonb, p_day text, p_name text, p_ms bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare a public.hz_docs[]; i public.hz_docs; so text := coalesce(p_data->>'soNumber','');
begin
  select array_agg(x) into a from public.hz_docs x where x.coll = 'installs' and not x.deleted and coalesce(x.data->>'status','') <> 'done'
    and (x.data->>'clientId' = p_client or (coalesce(x.data->>'clientId','') = '' and so <> '' and so in (x.data->>'soNumber', x.data->>'priSo', x.data->>'priNotesSo')));
  if a is null then return 'none'; end if;
  if array_length(a, 1) > 1 then return 'many'; end if;
  i := a[1];
  if i.data->>'date' is not distinct from p_day then return 'ok'; end if;
  insert into public.hz_history (path, op, old, by) values (i.path, 'update', i.data, auth.uid());
  update public.hz_docs set version = version + 1, seq = nextval('public.hz_seq'), updated_at = now(), updated_by = auth.uid(),
    data = i.data || jsonb_build_object('date', p_day, 'month', left(p_day, 7), 'updatedAt', p_ms, 'updatedBy', auth.uid(),
      'log', (case when jsonb_typeof(i.data->'log') = 'array' then i.data->'log' else '[]'::jsonb end)
        || jsonb_build_object('at', p_ms, 'by', p_name, 'text', 'מועד הכניסה נקבע מהשטח: ' || to_char(p_day::date, 'FMDD.FMMM.YYYY')))
   where path = i.path;
  return 'ok';
end $$;
revoke all on function public.hz_enter_date(text, jsonb, text, text, bigint) from public, anon, authenticated;

do $m$
declare
  x text[][] := array[
    ['hz_field_view', 'workRepAt', $a$'geo','meterAsk')$a$, $b$'geo','meterAsk','workRepAt','workRepByName','finAsk','fieldDate','fieldDateAt','upgradeManual','upgradeAuto')$b$],
    ['hz_field_bad', 'finAsk', $a$when k in ('preRoof','measureFile','entryForm') then$a$, $b$when k = 'finAsk' then jsonb_typeof(v) <> 'object' or length(btrim(coalesce(v->>'reason',''))) not between 2 and 400
    when k = 'fieldDate' then jsonb_typeof(v) <> 'string' or (v #>> '{}') !~ '^20[2-4]\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
    when k in ('preRoof','measureFile','entryForm') then$b$],
    ['hz_write', $q$'workRepAt','finAsk','fieldDate'];$q$, $a$'updatedAt','geo','meterAsk'];$a$, $b$'updatedAt','geo','meterAsk','workRepAt','finAsk','fieldDate'];$b$],
    ['hz_write', $q${finAsk,reason}$q$, $a$        if jsonb_typeof(d->'meterAsk') = 'object' then$a$, $b$        -- "work finished" on a file with something missing is a report only; it becomes "finished" when the file is full (below)
        if jsonb_typeof(d->'workDoneAt') = 'number' and coalesce(cur.data->>'workDoneAt','') = '' and not public.hz_full(cur.data || d) and coalesce(cur.data#>>'{finAsk,result}','') <> 'ok' then
          d := (d - 'workDoneAt' - 'workDoneByName') || '{"workRepAt":1}'::jsonb;
        end if;
        if jsonb_typeof(d->'workRepAt') = 'number' then
          d := d || jsonb_build_object('workRepAt', now_ms, 'workRepByName', (select display_name from public.hz_users where user_id = auth.uid()));
        elsif d ? 'workRepAt' then d := d || '{"workRepByName":null,"finAsk":null}'::jsonb; end if;
        if jsonb_typeof(d->'finAsk') = 'object' then
          if coalesce(cur.data->>'workRepAt','') = '' then raise exception 'bad_request: finAsk'; end if;
          d := d || jsonb_build_object('finAsk', jsonb_build_object('reason', btrim(d#>>'{finAsk,reason}'), 'at', now_ms,
            'byName', (select display_name from public.hz_users where user_id = auth.uid())));
        end if;
        if jsonb_typeof(d->'fieldDate') = 'string' then
          select display_name into k from public.hz_users where user_id = auth.uid();
          d := d || jsonb_build_object('fieldDateAt', now_ms, 'fieldDateBy', k, 'execDate', d->>'fieldDate',
            'fieldDateBoard', public.hz_enter_date(v_id, cur.data, d->>'fieldDate', k, now_ms));
        end if;
        if jsonb_typeof(d->'meterAsk') = 'object' then$b$],
    ['hz_write', 'not_allowed: finAsk', $a$    -- log rows written by people: author and time come from the server.$a$, $b$    -- finishing without the missing materials: only Anna, or the manager
    if off and v_coll = 'clients' and v_op = 'update' and coalesce(d#>>'{finAsk,result}','') <> '' and (d#>>'{finAsk,result}') is distinct from (cur.data#>>'{finAsk,result}') then
      if r <> 'manager' and auth.uid() is distinct from public.hz_anna_user() then raise exception 'not_allowed: finAsk' using errcode = '42501'; end if;
      if d#>>'{finAsk,result}' not in ('ok','no') or jsonb_typeof(cur.data->'finAsk') is distinct from 'object' then raise exception 'bad_request: finAsk'; end if;
      d := d || jsonb_build_object('finAsk', (cur.data->'finAsk') || jsonb_build_object('result', d#>>'{finAsk,result}', 'note', left(coalesce(d#>>'{finAsk,note}',''), 400), 'doneAt', now_ms,
        'doneByName', (select display_name from public.hz_users where user_id = auth.uid())));
    end if;
    -- log rows written by people: author and time come from the server.$b$],
    ['hz_write', $q$nd->'workRepByName'$q$, $a$    if cur.path is not null then
      insert into public.hz_history$a$, $b$    -- a reported file that became full, or was approved, is finished
    if v_coll = 'clients' and v_op <> 'delete' and coalesce(nd->>'workRepAt','') <> '' and coalesce(nd->>'workDoneAt','') = ''
       and (public.hz_full(nd) or coalesce(nd#>>'{finAsk,result}','') = 'ok') then
      nd := nd || jsonb_build_object('workDoneAt', now_ms, 'workDoneByName', nd->'workRepByName');
    end if;
    if cur.path is not null then
      insert into public.hz_history$b$],
    ['hz_write', $q$'finAsk','enter'$q$, $a$'workDone','contact','meter')$a$, $b$'workDone','contact','meter','finAsk','enter')$b$],
    ['hz_write', $q$'type' = 'finAsk' and$q$, $a$jsonb_build_object('toUserId', public.hz_meter_user()) else '{}'::jsonb end;$a$, $b$jsonb_build_object('toUserId', public.hz_meter_user())
                  when d->>'type' = 'finAsk' and public.hz_anna_user() is not null then jsonb_build_object('toUserId', public.hz_anna_user()) else '{}'::jsonb end;$b$],
    ['hz_push_events', 'finAsk', $a$  -- to the office: the field asks for the client's phone number$a$, $b$  -- finishing without the missing materials: the question to Anna, her answer to the field
  if not p_office and jsonb_typeof(n->'finAsk') = 'object' and (n#>>'{finAsk,at}') is distinct from (o#>>'{finAsk,at}') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, 'בקשה לסיום בלי השלמה', left(b || ' · ' || coalesce(n#>>'{finAsk,reason}',''), 180), p_id from public.hz_users u
     where u.active and u.role in ('manager','office') and u.user_id = coalesce(public.hz_anna_user(), u.user_id)
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  if p_office and coalesce(n#>>'{finAsk,result}','') <> '' and (n#>>'{finAsk,doneAt}') is distinct from (o#>>'{finAsk,doneAt}') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, case when n#>>'{finAsk,result}' = 'ok' then 'הסיום אושר' else 'הסיום לא אושר – נדרשת השלמה' end, left(concat_ws(' · ', b, nullif(n#>>'{finAsk,note}','')), 180), p_id from public.hz_users u
     where u.active and u.role in ('field','contractor') and public.hz_client_visible(n, u.role, u.contractor)
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- the field set the day it goes in: Anna and Betael
  if not p_office and coalesce(n->>'fieldDate','') <> '' and (n->>'fieldDateAt') is distinct from (o->>'fieldDateAt') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, coalesce(n->>'fieldDateBy','השטח') || ' נכנס להתקנה ב-' || to_char((n->>'fieldDate')::date, 'FMDD.FMMM'), b, p_id from public.hz_users u
     where u.active and u.role in ('manager','office') and (u.user_id = public.hz_anna_user() or u.display_name like 'בתאל%')
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- to the office: the field asks for the client's phone number$b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;

-- RayOps 2.31: the documents Hagai issues. Tables and functions for supabase/functions/rayops-docs. Safe to run again.
insert into storage.buckets (id, name, public) values ('hatzavot-tpl', 'hatzavot-tpl', false) on conflict (id) do nothing; -- no policy: only the service role
-- hz_config needs: docs_mail = [addresses], docs_consent = the engineer's words (set by hand, not kept in this public repository)

create table if not exists public.hz_mail_queue (
  id bigint generated always as identity primary key, client_id text not null, rcpt text[] not null, subject text not null, body text not null, files jsonb not null,
  at timestamptz not null default now(), tries int not null default 0, busy_until timestamptz, sent_at timestamptz, err text);
alter table public.hz_mail_queue enable row level security;
revoke all on public.hz_mail_queue from public, anon, authenticated;

-- an order is Hagai's when he is its contractor or its surveyor, or its installer on the board
create or replace function public.hz_docs_linked(p_client text, d jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select 'חגי' in (public.hz_norm(d->>'contractor'), public.hz_norm(d->>'measurer')) or exists (
    select 1 from public.hz_docs i where i.coll = 'installs' and not i.deleted and public.hz_norm(i.data->>'installer') = 'חגי'
      and (i.data->>'clientId' = p_client or (coalesce(i.data->>'clientId','') = '' and coalesce(d->>'soNumber','') <> '' and d->>'soNumber' in (i.data->>'soNumber', i.data->>'priSo', i.data->>'priNotesSo'))))
$$;
create or replace function public.hz_docs_may(p_user uuid, p_client text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare u public.hz_users; d jsonb;
begin
  select * into u from public.hz_users where user_id = p_user and active and not must_change;
  if u.user_id is null or u.role not in ('field','contractor') or public.hz_norm(u.contractor) <> 'חגי' then return 'not_allowed'; end if;
  select data into d from public.hz_docs where path = 'clients/' || p_client and not deleted;
  if d is null or not public.hz_client_visible(d, u.role, u.contractor) then return 'not_allowed'; end if;
  return case when public.hz_docs_linked(p_client, d) then 'ok' else 'not_linked' end;
end $$;

create or replace function public.hz_docs_issued(p_client text, p_user uuid, p_docs jsonb, p_changed jsonb, p_owner text) returns int
language plpgsql security definer set search_path = '' as $$
declare cur public.hz_docs; nm text; now_ms bigint; t text; add jsonb; s bigint; u record;
begin
  if public.hz_docs_may(p_user, p_client) <> 'ok' then raise exception 'not_allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('hz_write'));
  select * into cur from public.hz_docs where path = 'clients/' || p_client for update;
  select display_name into nm from public.hz_users where user_id = p_user;
  now_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  select jsonb_agg(x || jsonb_build_object('at', now_ms, 'by', p_user, 'byName', nm, 'changed', p_changed)), string_agg(x->>'label', ', ') into add, t from jsonb_array_elements(p_docs) x;
  insert into public.hz_history (path, op, old, by) values (cur.path, 'update', cur.data, p_user);
  s := nextval('public.hz_seq');
  update public.hz_docs set version = version + 1, seq = s, updated_at = now(), updated_by = p_user,
    data = cur.data || jsonb_build_object('updatedAt', now_ms, 'issuedDocs', (case when jsonb_typeof(cur.data->'issuedDocs') = 'array' then cur.data->'issuedDocs' else '[]'::jsonb end) || add)
      || case when jsonb_typeof(cur.data->'docReq') = 'object' then jsonb_build_object('docReq', (cur.data->'docReq') || jsonb_build_object('doneAt', now_ms)) else '{}'::jsonb end
      || case when coalesce(p_owner,'') <> '' and coalesce(cur.data->>'ownerId','') = '' then jsonb_build_object('ownerId', p_owner) else '{}'::jsonb end
   where path = cur.path;
  -- a message in the app to Natali and to Anna, each with her own "read"
  for u in select user_id from public.hz_users where active and role in ('manager','office') and user_id in (public.hz_meter_user(), public.hz_anna_user()) loop
    s := nextval('public.hz_seq');
    insert into public.hz_docs (path, coll, id, data, version, seq, deleted, updated_at, updated_by)
      values ('notifications/doc_' || p_client || '_' || now_ms || '_' || left(md5(u.user_id::text), 8), 'notifications', 'doc_' || p_client || '_' || now_ms || '_' || left(md5(u.user_id::text), 8),
        jsonb_build_object('type','docs','to','anna','toUserId',u.user_id,'clientId',p_client,'text', left(nm || ' הנפיק מסמכים – ' || coalesce(cur.data->>'name','') || ': ' || t, 300),'read',false,'sentAt',null,'at',now_ms), 1, s, false, now(), p_user);
    insert into public.hz_push_queue (user_id, title, body, client_id) select u.user_id, 'מסמכים חדשים מ' || nm, left(coalesce(cur.data->>'name','') || ' · ' || t, 180), p_client
      where exists (select 1 from public.hz_push_subs q where q.user_id = u.user_id);
  end loop;
  insert into public.hz_mail_queue (client_id, rcpt, subject, body, files) values (p_client, (select array(select jsonb_array_elements_text(value)) from public.hz_config where key = 'docs_mail'),
    'מסמכים חתומים – ' || coalesce(cur.data->>'name','') || coalesce(' – ' || nullif(cur.data->>'soNumber',''), ''),
    'שלום נטלי ואנה,' || chr(10) || chr(10) || nm || ' הנפיק מסמכים להזמנה של ' || coalesce(cur.data->>'name','') || coalesce(', ' || nullif(cur.data->>'address',''), '') || coalesce(' (' || nullif(cur.data->>'soNumber','') || ')', '') || ':' || chr(10)
      || (select string_agg('• ' || (x->>'label'), chr(10)) from jsonb_array_elements(p_docs) x) || chr(10) || chr(10) || 'הקבצים מצורפים, ונמצאים גם בתיק ב-RayOps. הם יעלו לנספחי ההזמנה בפריוריטי בסבב הקרוב.' || chr(10) || chr(10) || 'RayOps – הודעה אוטומטית',
    (select jsonb_agg(x->'file') from jsonb_array_elements(p_docs) x));
  return jsonb_array_length(p_docs);
end $$;

create or replace function public.hz_mail_claim() returns setof public.hz_mail_queue
language sql security definer set search_path = '' as $$
  update public.hz_mail_queue set busy_until = now() + interval '3 minutes', tries = tries + 1
   where id in (select id from public.hz_mail_queue where sent_at is null and tries < 60 and (busy_until is null or busy_until < now()) order by id limit 5 for update skip locked) returning *
$$;
create or replace function public.hz_mail_done(p_id bigint, p_err text) returns void
language sql security definer set search_path = '' as $$
  update public.hz_mail_queue set sent_at = case when p_err is null then now() end, err = p_err, busy_until = case when p_err is null then null else now() + interval '4 minutes' end where id = p_id
$$;
create or replace function public.hz_mail_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.hz_users where user_id = auth.uid() and active and role = 'manager') then
    jsonb_build_object('waiting', (select count(*) from public.hz_mail_queue where sent_at is null), 'why', (select err from public.hz_mail_queue where sent_at is null order by id desc limit 1), 'last', (select max(sent_at) from public.hz_mail_queue), 'on', (select value->>'mail' from public.hz_config where key = 'od_token')) end
$$;
revoke all on function public.hz_docs_linked(text, jsonb), public.hz_docs_may(uuid, text), public.hz_docs_issued(text, uuid, jsonb, jsonb, text), public.hz_mail_claim(), public.hz_mail_done(bigint, text), public.hz_mail_state() from public, anon, authenticated;
grant execute on function public.hz_docs_may(uuid, text), public.hz_docs_issued(text, uuid, jsonb, jsonb, text), public.hz_mail_claim(), public.hz_mail_done(bigint, text) to service_role;
grant execute on function public.hz_mail_state() to authenticated;

do $m$
declare
  x text[][] := array[
    ['hz_field_view', 'issuedDocs', $a$    || case when jsonb_typeof(d->'manualOk') = 'object'$a$, $b$    -- which documents were issued, without the files: they carry the client's ID number. Hagai opens them through rayops-docs
    || case when jsonb_typeof(d->'issuedDocs') = 'array'
            then jsonb_build_object('issuedDocs', (select coalesce(jsonb_agg(jsonb_build_object('kind', i->'kind', 'label', i->'label', 'at', i->'at', 'byName', i->'byName')), '[]'::jsonb) from jsonb_array_elements(d->'issuedDocs') i)) else '{}'::jsonb end
    || case when jsonb_typeof(d->'docReq') = 'object' then jsonb_build_object('docReq', d->'docReq') else '{}'::jsonb end
    -- equipment to collect: a slip that shows prices is not shown to the field, only its list
    || case when jsonb_typeof(d->'pickups') = 'array'
            then jsonb_build_object('pickups', (select coalesce(jsonb_agg(case when i->>'priced' = 'false' then i else i - 'file' end), '[]'::jsonb) from jsonb_array_elements(d->'pickups') i)) else '{}'::jsonb end
    || case when jsonb_typeof(d->'manualOk') = 'object'$b$],
    ['hz_push_events', 'docReq', $a$  -- to the office: the field asks for the client's phone number$a$, $b$  -- the equipment is ready to be collected: to the contractor of the order
  if p_office and jsonb_typeof(n->'pickups') = 'array' and jsonb_array_length(n->'pickups') > (case when jsonb_typeof(o->'pickups') = 'array' then jsonb_array_length(o->'pickups') else 0 end) then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, 'הציוד מוכן למשיכה', left(concat_ws(' · ', b, nullif(n#>>'{pickups,-1,wh}','')), 180), p_id from public.hz_users u
     where u.active and u.role in ('field','contractor') and public.hz_client_visible(n, u.role, u.contractor)
       and (public.hz_norm(u.contractor) in (public.hz_norm(n->>'contractor'), public.hz_norm(n->>'measurer')) and public.hz_norm(u.contractor) <> '' or (public.hz_norm(u.contractor) = 'חגי' and public.hz_docs_linked(p_id, n)))
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- the office asks Hagai for signed documents
  if p_office and jsonb_typeof(n->'docReq') = 'object' and (n#>>'{docReq,at}') is distinct from (o#>>'{docReq,at}') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, 'בקשה למסמכים חתומים', left(b || ' · ' || coalesce(n#>>'{docReq,text}',''), 180), p_id from public.hz_users u
     where public.hz_docs_may(u.user_id, p_id) in ('ok','not_linked') and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- to the office: the field asks for the client's phone number$b$],
    ['hz_od_tick', 'hz_mail_queue', $a$  if exists (select 1 from public.hz_od_open()) then$a$, $b$  if exists (select 1 from public.hz_od_open()) or (exists (select 1 from public.hz_mail_queue where sent_at is null and tries < 60)
     and (select value->>'mail' from public.hz_config where key = 'od_token') = 'true') then$b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;

-- הצבות וכניסה לפרויקט — מסד הנתונים של האפליקציה העצמאית.
-- Project: yajugfebxmehsiegoutp (shared with taom-techni / off-grid / maintenance).
-- Only adds objects whose names start with "hz_" and one private bucket
-- ("hatzavot"). Nothing that belongs to other apps is changed.
-- Safe to run more than once.
--
-- Security model: the browser has NO direct access to the tables. Everything
-- goes through the functions below, which look up the caller's role.
--   manager    office + users            office   full access to files
--   viewer     office, read only
--   field      only the field view of a client (see hz_field_view)
--   contractor as field, only clients handed over to that contractor

create table if not exists public.hz_users (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  login        text not null,
  display_name text not null default '',
  role         text not null check (role in ('manager','office','viewer','field','contractor')),
  contractor   text not null default '',
  active       boolean not null default true,
  must_change  boolean not null default false,
  created_here boolean not null default false,  -- account was created by this app
  created_at   timestamptz not null default now(),
  last_seen    timestamptz
);

create sequence if not exists public.hz_seq;

-- push messages: devices, outgoing queue, and the server's own key pair
create table if not exists public.hz_push_subs (
  endpoint   text primary key check (endpoint ~ '^https?://' and length(endpoint) < 1000),
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.hz_push_queue (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users (id) on delete cascade,
  title     text not null,
  body      text not null default '',
  client_id text,
  at        timestamptz not null default now(),
  sent_at   timestamptz
);
create index if not exists hz_push_queue_open on public.hz_push_queue (at) where sent_at is null;
create table if not exists public.hz_config (key text primary key, value jsonb not null);

create table if not exists public.hz_docs (
  path       text primary key,
  coll       text not null,
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  version    integer not null default 1,
  seq        bigint not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists hz_docs_seq on public.hz_docs (seq);
create index if not exists hz_docs_coll on public.hz_docs (coll) where not deleted;

-- Every previous state of every document (recovery from mistakes).
create table if not exists public.hz_history (
  hid  bigint generated always as identity primary key,
  path text not null,
  op   text not null,
  old  jsonb,
  at   timestamptz not null default now(),
  by   uuid
);
create index if not exists hz_history_path on public.hz_history (path, at);

alter table public.hz_users   enable row level security;
alter table public.hz_docs    enable row level security;
alter table public.hz_history enable row level security;
alter table public.hz_push_subs  enable row level security;
alter table public.hz_push_queue enable row level security;
alter table public.hz_config     enable row level security;
revoke all on public.hz_users, public.hz_docs, public.hz_history,
  public.hz_push_subs, public.hz_push_queue, public.hz_config from anon, authenticated;
revoke all on sequence public.hz_seq from anon, authenticated;
-- (no policies on purpose: access is only through the functions)

-- ---------------------------------------------------------------- helpers
create or replace function public.hz_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.hz_users where user_id = auth.uid() and active
$$;

create or replace function public.hz_norm(t text) returns text
language sql immutable set search_path = '' as $$
  select lower(btrim(regexp_replace(regexp_replace(coalesce(t,''), '["''״׳(),.–-]', ' ', 'g'), '\s+', ' ', 'g')))
$$;

-- The only fields the field panel may see. A field that is not listed here
-- never leaves the server for a field user or a contractor.
create or replace function public.hz_field_view(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce((select jsonb_object_agg(k, v) from jsonb_each(d) e(k, v) where k in (
      'name','phone','address','roofLocation','roofGeo','roof','meterNumber','meterVerify',
      'acKw','dcKw','panelsAc3','storageKw','inverter','connection','hasProdMeter',
      'pvApproved','pvRef','orderType','execDate','contractor','sentToContractorAt','measurer','order',
      'measured','measuredAt','simReady','simReadyAt','simApproved','simApprovedAt','otherCheck','otherCheckAt',
      'workDoneAt','workDoneByName','roofPhotos','reportPhotos','layouts','preRoof','measureFile','fieldNote','createdAt','updatedAt',
      'pvFile','pvCandidates','pvChoiceRef','pvChoiceAt','installWhen','contactReqAt','contactReqByName')), '{}'::jsonb)
    || case when jsonb_typeof(d->'entryForm') = 'object'
            then jsonb_build_object('entryForm', (d->'entryForm') - 'snapshot') else '{}'::jsonb end
    || case when jsonb_typeof(d->'manualOk') = 'object' or coalesce(d#>>'{adminNote,flag}','') <> ''
            then '{"manualOk":{"at":1}}'::jsonb else '{}'::jsonb end
$$;

-- May this client be shown to a field user / contractor?
-- A finished job stays in his panel; it is never taken away because time passed.
create or replace function public.hz_client_visible(d jsonb, p_role text, p_contractor text) returns boolean
language sql stable set search_path = '' as $$
  -- coalesce: a missing field must read as "no", never as "unknown"
  select coalesce(case p_role
    when 'manager' then true when 'office' then true when 'viewer' then true
    when 'field' then (d->>'pvApproved' = 'true' or d->>'orderType' = 'upgrade'
         or jsonb_typeof(d->'manualOk') = 'object' or coalesce(d#>>'{adminNote,flag}','') <> ''
         or coalesce(d->>'execDate','') <> '' or coalesce(d->>'sentToContractorAt','') <> ''
         or coalesce(d->>'measurer','') <> '' or coalesce(d->>'workDoneAt','') <> ''
         or (jsonb_typeof(d->'layouts') = 'array' and d#>>'{layouts,-1,status}' = 'approved'))
    when 'contractor' then public.hz_norm(p_contractor) <> ''
         and public.hz_norm(d->>'contractor') = public.hz_norm(p_contractor)
         and (coalesce(d->>'sentToContractorAt','') <> '' or coalesce(d->>'execDate','') <> '')
    else false end, false)
$$;
-- The former 24-hour rule, no longer used.
drop function if exists public.hz_still_open(jsonb);

-- What a field user sends must have the right shape, so one bad phone cannot break the office screen.
create or replace function public.hz_field_bad(k text, v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'null' then false
    when k in ('roofLocation','roofGeo','roof','workDoneByName') then jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 1000
    when k in ('measured','simReady','simApproved','otherCheck') then jsonb_typeof(v) <> 'boolean'
    when k in ('preRoof','measureFile','entryForm') then jsonb_typeof(v) <> 'object'
    when k in ('roofPhotos','reportPhotos','layouts') then jsonb_typeof(v) <> 'array'
      or jsonb_path_exists(v, 'strict $[*] ? (@.type() <> "object")') or jsonb_array_length(v) > 300
    else jsonb_typeof(v) <> 'number' end
$$;

-- ---------------------------------------------------------------- session
create or replace function public.hz_me() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.hz_users;
begin
  update public.hz_users set last_seen = now() where user_id = auth.uid() returning * into u;
  if not found then return null; end if;
  return jsonb_build_object('id', u.user_id, 'name', u.display_name, 'login', u.login, 'role', u.role,
    'contractor', u.contractor, 'active', u.active, 'must_change', u.must_change);
end $$;

create or replace function public.hz_password_changed() returns void
language sql security definer set search_path = '' as $$
  update public.hz_users set must_change = false where user_id = auth.uid() and active
$$;

create or replace function public.hz_names() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.hz_role(),'') not in ('manager','office','viewer') then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(user_id, display_name) from public.hz_users), '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------- read
-- Everything that changed since p_since, already cut to what the caller may see.
-- {seq, docs:[{path,coll,id,data,version}], gone:[path]}
create or replace function public.hz_changes(p_since bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r text; c text; mc boolean; v_seq bigint; v_docs jsonb; v_gone jsonb; off boolean;
begin
  select role, contractor, must_change into r, c, mc from public.hz_users where user_id = auth.uid() and active;
  if r is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if mc then raise exception 'must_change' using errcode = '42501'; end if;  -- a temporary password opens nothing
  off := r in ('manager','office','viewer');
  select coalesce(max(seq), 0) into v_seq from public.hz_docs;
  if p_since >= v_seq and p_since > 0 then  -- nothing new: the usual case, answered without reading the documents
    return jsonb_build_object('seq', v_seq, 'docs', '[]'::jsonb, 'gone', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object('path', path, 'coll', coll, 'id', id, 'version', version,
           'data', case when off then data else public.hz_field_view(data) end)), '[]'::jsonb)
    into v_docs from public.hz_docs
   where seq > p_since and not deleted
     and (off or (coll = 'clients' and public.hz_client_visible(data, r, c)));
  if p_since = 0 then v_gone := '[]'::jsonb;
  elsif off then
    select coalesce(jsonb_agg(path), '[]'::jsonb) into v_gone from public.hz_docs where seq > p_since and deleted;
  else
    select coalesce(jsonb_agg(path), '[]'::jsonb) into v_gone from public.hz_docs
     where seq > p_since and coll = 'clients' and (deleted or not public.hz_client_visible(data, r, c));
  end if;
  return jsonb_build_object('seq', v_seq, 'docs', v_docs, 'gone', v_gone);
end $$;

-- ---------------------------------------------------------------- push
create or replace function public.hz_push_save(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.hz_role() is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.hz_push_subs (endpoint, user_id, p256dh, auth)
    values (p->>'endpoint', auth.uid(), p#>>'{keys,p256dh}', p#>>'{keys,auth}')
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- at most 10 devices for one person; the oldest go first
  delete from public.hz_push_subs where endpoint in (
    select endpoint from public.hz_push_subs where user_id = auth.uid() and endpoint <> p->>'endpoint'
     order by created_at desc offset 9);
end $$;
create or replace function public.hz_push_drop(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.hz_push_subs where endpoint = p_endpoint and user_id = auth.uid()
$$;
-- for the Edge Function only (service role): takes the waiting messages, once each
create or replace function public.hz_push_claim() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  delete from public.hz_push_queue where at < now() - interval '7 days';
  with c as (
    update public.hz_push_queue q set sent_at = now()
     where q.id in (select id from public.hz_push_queue where sent_at is null and at > now() - interval '1 day'
                     order by id limit 100 for update skip locked)
    returning q.*)
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
      'title', c.title, 'body', c.body, 'client_id', c.client_id)), '[]'::jsonb) into r
    from c join public.hz_users u on u.user_id = c.user_id and u.active
           join public.hz_push_subs s on s.user_id = c.user_id;
  return r;
end $$;
-- decides who hears about a change in a client file
create or replace function public.hz_push_events(p_id text, o jsonb, n jsonb, p_actor uuid, p_office boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t text; b text := concat_ws(' · ', nullif(n->>'name',''), nullif(n->>'address',''));
begin
  if not exists (select 1 from public.hz_push_subs) then return; end if;
  -- to the field: a new job, or a change the office made in an open one
  insert into public.hz_push_queue (user_id, title, body, client_id)
  select u.user_id, case when v.was then 'עדכון בעבודה' else 'עבודה חדשה' end, b, p_id
    from public.hz_users u
    cross join lateral (select public.hz_client_visible(coalesce(o,'{}'::jsonb), u.role, u.contractor) was,
                               public.hz_client_visible(n, u.role, u.contractor) is_now) v
   where u.active and u.role in ('field','contractor') and u.user_id is distinct from p_actor
     and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id)
     and v.is_now and coalesce(n->>'workDoneAt','') = ''
     and (not v.was or (p_office and ((n->>'execDate') is distinct from (o->>'execDate')
          or (n->>'fieldNote') is distinct from (o->>'fieldNote') or (n->>'address') is distinct from (o->>'address')
          or (n->>'phone') is distinct from (o->>'phone') or (n->>'installWhen') is distinct from (o->>'installWhen')
          or (n#>>'{pvFile,id}') is distinct from (o#>>'{pvFile,id}'))));
  -- to the office: the field asks for the client's phone number
  if not p_office and (n->>'contactReqAt') is distinct from (o->>'contactReqAt') then
    insert into public.hz_push_queue (user_id, title, body, client_id)
    select u.user_id, coalesce(n->>'contactReqByName','השטח') || ' מבקש פרטי קשר של הלקוח', b, p_id from public.hz_users u
     where u.active and u.role in ('manager','office') and u.user_id is distinct from p_actor
       and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
  end if;
  -- to the office: the contractor returned a file, or corrected one he returned
  if coalesce(n->>'workDoneAt','') <> '' and not p_office then
    t := case when (n->>'workDoneAt') is distinct from (o->>'workDoneAt') then 'תיק לקוח חזר – העבודה הסתיימה'
              when (n->'layouts') is distinct from (o->'layouts')
                or (n#>>'{entryForm,submittedAt}') is distinct from (o#>>'{entryForm,submittedAt}') then 'עדכון בתיק שחזר' end;
    if t is not null then
      insert into public.hz_push_queue (user_id, title, body, client_id)
      select u.user_id, t, b, p_id from public.hz_users u
       where u.active and u.role in ('manager','office') and u.user_id is distinct from p_actor
         and exists (select 1 from public.hz_push_subs s where s.user_id = u.user_id);
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- write
-- p_ops: [{op: set|update|append|delete, path, data, ifVersion?}], all or nothing.
--   update  merges top-level fields; a null value removes the field
--   append  {field:[items]} adds to the end of an array (two phones can add photos at once)
create or replace function public.hz_write(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r text; c text; o jsonb; v_op text; v_path text; v_coll text; v_id text; d jsonb; cur public.hz_docs;
  nd jsonb; off boolean; k text; v jsonb; s bigint; ver int; res jsonb := '[]'::jsonb; now_ms bigint;
  allowed text[] := array['roofLocation','roofGeo','roof','roofPhotos','reportPhotos','preRoof','layouts',
    'measured','measuredAt','simReady','simReadyAt','simApproved','simApprovedAt','otherCheck','otherCheckAt',
    'measureFile','entryForm','workDoneAt','workDoneByName','contactReqAt','updatedAt'];
begin
  select role, contractor into r, c from public.hz_users where user_id = auth.uid() and active and not must_change;
  if r is null or r = 'viewer' then raise exception 'not_allowed' using errcode = '42501'; end if;
  off := r in ('manager','office');
  if jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) not between 1 and 200 then
    raise exception 'bad_request'; end if;
  -- one writer at a time, so readers never miss a sequence number
  perform pg_advisory_xact_lock(hashtext('hz_write'));
  now_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  for o in select * from jsonb_array_elements(p_ops) loop
    v_op := o->>'op'; v_path := o->>'path'; d := coalesce(o->'data', '{}'::jsonb);
    if v_path is null or jsonb_typeof(d) <> 'object' or length(d::text) > 900000
       or v_path !~ '^(clients|installs|pvInbox|notifications|settings|meta)/[A-Za-z0-9_@.-]{1,120}(/entryLog/[A-Za-z0-9_@.-]{1,120})?$'
       or (v_path like '%/entryLog/%' and v_path not like 'clients/%') then
      raise exception 'bad_path'; end if;
    v_id := substring(v_path from '[^/]+$');
    v_coll := left(v_path, length(v_path) - length(v_id) - 1);
    select * into cur from public.hz_docs where path = v_path for update;
    if o ? 'ifVersion' and (cur.path is null or cur.deleted or cur.version <> (o->>'ifVersion')::int) then
      raise exception 'conflict' using errcode = 'PT409'; end if;

    if not off then
      if v_coll = 'clients' then
        if v_op not in ('update','append') or cur.path is null or cur.deleted
           or not public.hz_client_visible(cur.data, r, c) then
          raise exception 'not_allowed' using errcode = '42501'; end if;
        for k in select jsonb_object_keys(d) loop
          if not k = any(allowed) then raise exception 'not_allowed: %', k using errcode = '42501'; end if;
          if public.hz_field_bad(k, d->k) then raise exception 'bad_request: %', k; end if;
        end loop;
        -- a file may be attached only by someone who uploaded it or may already open it
        if exists (select 1 from (select distinct x #>> '{}' f from jsonb_path_query(d, '$.**.id') x
                                  union select distinct x #>> '{}' from jsonb_path_query(d, '$.**.originalId') x) z
                    where f ~ '^[0-9a-f]{32}$' and position('"' || f || '"' in public.hz_field_view(cur.data)::text) = 0
                      and not exists (select 1 from storage.objects s where s.bucket_id = 'hatzavot' and s.name = f
                                        and s.owner_id = auth.uid()::text)
                      and not public.hz_can_read_file(f)) then
          raise exception 'not_allowed: file' using errcode = '42501'; end if;
        if d ? 'workDoneByName' and not d ? 'workDoneAt' then d := d - 'workDoneByName'; end if;
        -- the name and the time of "work finished" come from the server
        if d ? 'workDoneAt' and jsonb_typeof(d->'workDoneAt') = 'number' then
          d := d || jsonb_build_object('workDoneAt', now_ms, 'workDoneByName',
            (select display_name from public.hz_users where user_id = auth.uid()));
        end if;
        if d ? 'contactReqAt' then
          d := d || jsonb_build_object('contactReqAt', now_ms, 'contactReqByName',
            (select display_name from public.hz_users where user_id = auth.uid()));
        end if;
        if d ? 'entryForm' then
          if jsonb_typeof(d->'entryForm') <> 'object' then raise exception 'bad_request'; end if;
          -- the field user never sees the office half of the form, so the server completes it
          v := (d->'entryForm') - 'snapshot';
          if coalesce(v->>'submittedAt','') <> '' and
             (v->>'submittedAt') is distinct from (cur.data#>>'{entryForm,submittedAt}') then
            v := v || jsonb_build_object('snapshot',
              (v - array['tourFile','panelPhotos','meterPhoto','prodMeterPhoto','savedAt','savedBy','submittedAt','submittedBy'])
              || jsonb_build_object(
                'owner', coalesce(cur.data->>'name',''), 'ownerId', coalesce(cur.data->>'ownerId',''),
                'mobile', coalesce(cur.data->>'phone',''),
                'location', coalesce(nullif(cur.data->>'address',''), cur.data->>'roofGeo', ''),
                'gushHelka', coalesce(cur.data->>'gushHelka',''), 'acApproved', coalesce(cur.data->>'acKw',''),
                'dc', coalesce(cur.data->>'dcKw',''), 'pvOrder', coalesce(cur.data->>'pvRef',''),
                'panelsAc3', coalesce(cur.data->>'panelsAc3',''), 'storage', coalesce(cur.data->>'storageKw',''),
                'billName', coalesce(cur.data->>'billName',''), 'contract', coalesce(cur.data->>'contractNo',''),
                'consMeter', coalesce(cur.data->>'meterNumber',''), 'connExisting', coalesce(cur.data->>'connection',''),
                'increaseNo', coalesce(cur.data->>'increaseNo',''), 'connIncrease', coalesce(cur.data->>'connIncrease',''),
                'panelPhotos', case when jsonb_typeof(v->'panelPhotos') = 'array' then jsonb_array_length(v->'panelPhotos') else 0 end,
                'meterPhoto', jsonb_typeof(v->'meterPhoto') is not distinct from 'object',
                'prodMeterPhoto', jsonb_typeof(v->'prodMeterPhoto') is not distinct from 'object'));
          elsif cur.data#>'{entryForm,snapshot}' is not null then
            v := v || jsonb_build_object('snapshot', cur.data#>'{entryForm,snapshot}');
          end if;
          d := jsonb_set(d, '{entryForm}', v);
        end if;
      elsif v_coll like 'clients/%/entryLog' and v_op = 'set' and cur.path is null and exists (
          select 1 from public.hz_docs p where p.path = split_part(v_path,'/',1)||'/'||split_part(v_path,'/',2)
             and not p.deleted and public.hz_client_visible(p.data, r, c)) then
        if d->>'action' not in ('save','submit') then raise exception 'not_allowed' using errcode = '42501'; end if;
        d := jsonb_build_object('action', d->'action', 'changes', coalesce(d->'changes','{}'::jsonb));
      elsif v_coll = 'notifications' and v_op = 'set' and cur.path is null
          and d->>'type' in ('entryForm','report','layoutApproved','workDone','contact') and exists (
          select 1 from public.hz_docs p where p.path = 'clients/'||(d->>'clientId')
             and not p.deleted and public.hz_client_visible(p.data, r, c)) then
        d := jsonb_build_object('type', d->>'type', 'clientId', d->>'clientId', 'text', left(d->>'text', 300),
          'to', case when d->>'type' = 'layoutApproved' then 'amit' else 'anna' end,
          'read', false, 'sentAt', null, 'at', now_ms);
      else
        raise exception 'not_allowed' using errcode = '42501';
      end if;
    end if;
    -- log rows written by people: author and time come from the server.
    -- The office may keep them as sent only for imported / automatic rows.
    if v_coll like 'clients/%/entryLog' and v_op = 'set' and (not off or not (d ? 'at')) then
      d := d || jsonb_build_object('at', now_ms, 'by', auth.uid());
    end if;

    if v_op = 'delete' then
      if cur.path is null or cur.deleted then continue; end if;
      nd := cur.data;
    elsif v_op = 'set' then nd := d;
    elsif v_op = 'update' then
      if cur.path is null or cur.deleted then raise exception 'not_found'; end if;
      nd := cur.data || d;
    elsif v_op = 'append' then
      if cur.path is null or cur.deleted then raise exception 'not_found'; end if;
      nd := cur.data;
      for k, v in select * from jsonb_each(d) loop
        if k = 'updatedAt' then nd := nd || jsonb_build_object(k, v); continue; end if;
        if jsonb_typeof(v) <> 'array' then raise exception 'bad_request'; end if;
        nd := nd || jsonb_build_object(k, (case when jsonb_typeof(nd->k) = 'array' then nd->k else '[]'::jsonb end) || v);
      end loop;
    else raise exception 'bad_request'; end if;
    if v_op <> 'delete' then
      select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into nd
        from jsonb_each(nd) e where jsonb_typeof(e.value) <> 'null' or not (v_op = 'update' and d ? e.key);
    end if;

    if cur.path is not null then
      insert into public.hz_history (path, op, old, by) values (v_path, v_op, cur.data, auth.uid());
    end if;
    s := nextval('public.hz_seq');
    insert into public.hz_docs as t (path, coll, id, data, version, seq, deleted, updated_at, updated_by)
      values (v_path, v_coll, v_id, nd, 1, s, v_op = 'delete', now(), auth.uid())
    on conflict (path) do update set data = excluded.data, version = t.version + 1, seq = excluded.seq,
      deleted = excluded.deleted, updated_at = now(), updated_by = excluded.updated_by
    returning version into ver;
    if v_coll = 'clients' and v_op <> 'delete' then
      perform public.hz_push_events(v_id, case when cur.path is null or cur.deleted then null else cur.data end, nd, auth.uid(), off);
    end if;
    res := res || jsonb_build_object('path', v_path, 'version', ver);
  end loop;
  -- tells the app whether a push message is waiting, so it calls the push service only when there is one
  if exists (select 1 from public.hz_push_queue where sent_at is null and at > now() - interval '1 day') then
    res := jsonb_set(res, '{0,push}', 'true'::jsonb); end if;
  return res;
end $$;

-- ---------------------------------------------------------------- files
insert into storage.buckets (id, name, public, file_size_limit)
  values ('hatzavot', 'hatzavot', false, 52428800)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- A field user may open a file only if it appears in the field view of a client he sees.
create or replace function public.hz_can_read_file(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r text; c text;
begin
  select role, contractor into r, c from public.hz_users where user_id = auth.uid() and active and not must_change;
  if r is null then return false; end if;
  if r in ('manager','office','viewer') then return true; end if;
  if p_name !~ '^[0-9a-f]{32}$' then return false; end if;
  return exists (select 1 from public.hz_docs where coll = 'clients' and not deleted
    and case when position(p_name in data::text) = 0 then false  -- cheap test first
        else public.hz_client_visible(data, r, c) and jsonb_path_exists(public.hz_field_view(data),
          '$.** ? (@.id == $f || @.originalId == $f)', jsonb_build_object('f', p_name)) end);
end $$;

create or replace function public.hz_can_upload() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.hz_role() in ('manager','office','field','contractor'), false)
$$;

drop policy if exists hz_files_read on storage.objects;
create policy hz_files_read on storage.objects for select to authenticated
  using (bucket_id = 'hatzavot' and (owner_id = (select auth.uid())::text and public.hz_can_upload() or public.hz_can_read_file(name)));
drop policy if exists hz_files_insert on storage.objects;
create policy hz_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'hatzavot' and name ~ '^[0-9a-f]{32}$' and public.hz_can_upload());
-- (no update / delete policies: an uploaded file is never overwritten)

-- ---------------------------------------------------------------- grants
revoke all on function public.hz_role(), public.hz_norm(text), public.hz_field_view(jsonb),
  public.hz_client_visible(jsonb, text, text), public.hz_me(), public.hz_password_changed(), public.hz_names(),
  public.hz_changes(bigint), public.hz_write(jsonb), public.hz_can_read_file(text), public.hz_can_upload(),
  public.hz_push_save(jsonb), public.hz_push_drop(text), public.hz_push_claim(), public.hz_field_bad(text, jsonb),
  public.hz_push_events(text, jsonb, jsonb, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.hz_push_claim() to service_role;
grant execute on function public.hz_me(), public.hz_password_changed(), public.hz_names(),
  public.hz_changes(bigint), public.hz_write(jsonb), public.hz_can_read_file(text), public.hz_can_upload(),
  public.hz_push_save(jsonb), public.hz_push_drop(text)
  to authenticated;

-- ---------------------------------------------------------------- first manager
-- Nadav's existing account in this project (the owner of the Off Grid user list).
insert into public.hz_users (user_id, login, display_name, role)
select id, email, 'נדב שילה', 'manager' from auth.users where lower(email) = 'pv@menergy.co.il'
on conflict (user_id) do update set role = 'manager', active = true;

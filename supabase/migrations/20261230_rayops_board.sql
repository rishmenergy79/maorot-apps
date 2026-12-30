-- RayOps 2.34: the field gets only its own work, the installation board is known in the file, and an approved layout is mailed to finance.
-- hz_config needs: layout_mail = {"to":[..],"cc":[..]} (set by hand, not kept in this public repository). Safe to run again.

-- what the installation board says about a client file: {st, in, lay0}. lay0 = past the layout step (being installed, installed, or 90% was paid)
create or replace function public.hz_board(p_client text, d jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'st', case when bool_or(s = 'inprogress') then 'inprogress' when bool_and(s = 'done') then 'done' when bool_or(s <> 'done' and dt <> '') then 'dated' else 'listed' end,
    'in', coalesce(string_agg(distinct nullif(public.hz_norm(ins), ''), ','), ''),
    'lay0', bool_or(s in ('inprogress','done') or pay ~ '(שילם|שילמה|שילמו|שולם)[^0-9]{0,8}(9[0-9]|100) ?%')) end
  from (select coalesce(i.data->>'status','') s, coalesce(i.data->>'date','') dt, coalesce(i.data->>'installer','') ins, coalesce(i.data->>'payStatus','') pay
    from public.hz_docs i where i.coll = 'installs' and not i.deleted and (i.data->>'clientId' = p_client
      or (coalesce(i.data->>'clientId','') = '' and coalesce(d->>'soNumber','') <> '' and d->>'soNumber' in (i.data->>'soNumber', i.data->>'priSo', i.data->>'priNotesSo', i.data#>>'{priSt,so}')))) z
$$;
create or replace function public.hz_board_client() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b jsonb;
begin
  b := public.hz_board(new.id, new.data);
  new.data := case when b is null then new.data - 'board' else new.data || jsonb_build_object('board', b) end;
  return new;
end $$;
create or replace function public.hz_board_install() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c text[]; s text[];
begin
  c := array[new.data->>'clientId']; s := array[new.data->>'soNumber', new.data->>'priSo', new.data->>'priNotesSo', new.data#>>'{priSt,so}'];
  if tg_op = 'UPDATE' then c := c || (old.data->>'clientId'); s := s || array[old.data->>'soNumber', old.data->>'priSo', old.data->>'priNotesSo', old.data#>>'{priSt,so}']; end if;
  update public.hz_docs x set version = version + 1, seq = nextval('public.hz_seq')
   where x.coll = 'clients' and not x.deleted and (x.id = any (array_remove(array_remove(c, null), '')) or x.data->>'soNumber' = any (array_remove(array_remove(s, null), '')))
     and public.hz_board(x.id, x.data) is distinct from x.data->'board';
  return null;
end $$;
drop trigger if exists hz_board_client on public.hz_docs;
create trigger hz_board_client before insert or update on public.hz_docs for each row when (new.coll = 'clients' and not new.deleted) execute function public.hz_board_client();
drop trigger if exists hz_board_install on public.hz_docs;
create trigger hz_board_install after insert or update on public.hz_docs for each row when (new.coll = 'installs') execute function public.hz_board_install();

-- whose work it is. The same rule as fieldFor() in app.js
create or replace function public.hz_client_visible(d jsonb, p_role text, p_contractor text) returns boolean
language sql stable set search_path = '' as $$
  -- coalesce: a missing field must read as "no", never as "unknown"
  select coalesce(case p_role
    when 'manager' then true when 'office' then true when 'viewer' then true
    when 'field' then
      (me = 'חגי' and jsonb_typeof(d->'docReq') = 'object' and coalesce(d#>>'{docReq,at}','') <> '' and coalesce(d#>>'{docReq,off}','') = '' and coalesce(d#>>'{docReq,doneAt}','') = '')
      or (me <> '' and me in (con, public.hz_norm(d->>'measurer')))
      or case when me <> '' and ins <> '' and position(me in ins) = 0 then false          -- another installer on the board
              when me <> '' and ins = '' and con <> '' then false                          -- another contractor
              else coalesce(d#>>'{board,st}','') in ('inprogress','dated','done') or coalesce(d->>'execDate','') <> '' or coalesce(d->>'sentToContractorAt','') <> ''
                or coalesce(d#>>'{adminNote,flag}','') <> '' or coalesce(d->>'workRepAt','') <> '' or coalesce(d->>'workDoneAt','') <> '' end
    when 'contractor' then me <> '' and con = me and (coalesce(d->>'sentToContractorAt','') <> '' or coalesce(d->>'execDate','') <> '')
    else false end, false)
  from (select public.hz_norm(p_contractor) me, public.hz_norm(d->>'contractor') con, coalesce(d#>>'{board,in}','') ins) z
$$;

-- an approved layout: a mail to finance, once for an order. It waits 5 minutes, and an approval that was taken back in that time is not mailed
alter table public.hz_mail_queue add column if not exists cc text[] not null default '{}';
alter table public.hz_mail_queue add column if not exists kind text not null default 'docs';
create or replace function public.hz_layout_mail(p_id text, o jsonb, n jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare a boolean; b boolean; m jsonb;
begin
  a := coalesce(o#>>'{layouts,-1,status}','') = 'approved' or coalesce(o->>'simApproved','') = 'true';
  b := coalesce(n#>>'{layouts,-1,status}','') = 'approved' or coalesce(n->>'simApproved','') = 'true';
  if a and not b then delete from public.hz_mail_queue where client_id = p_id and kind = 'layout' and sent_at is null and tries = 0; return; end if;
  if a or not b or exists (select 1 from public.hz_mail_queue where client_id = p_id and kind = 'layout') then return; end if;
  select value into m from public.hz_config where key = 'layout_mail';
  if jsonb_typeof(m->'to') is distinct from 'array' then return; end if;
  insert into public.hz_mail_queue (client_id, kind, rcpt, cc, subject, body, files, busy_until) values (p_id, 'layout',
    array(select jsonb_array_elements_text(m->'to')), array(select jsonb_array_elements_text(coalesce(m->'cc','[]'::jsonb))),
    'הצבה אושרה סופית – ' || coalesce(n->>'name','') || coalesce(' – ' || nullif(n->>'soNumber',''), ''),
    'בתאל שלום,' || chr(10) || chr(10) || 'בהזמנה מספר: ' || coalesce(nullif(n->>'pvRef',''), 'לא רשום') || chr(10) || 'על שם הלקוח: ' || coalesce(nullif(n->>'name',''), 'לא רשום') || chr(10)
      || 'מזהה פריוריטי: ' || coalesce(nullif(n->>'soNumber',''), 'לא רשום') || chr(10) || chr(10) || 'אושרה סופית ההצבה, ניתן לפנות ללקוח לצורך גבייה.' || chr(10) || chr(10) || 'RayOps – הודעה אוטומטית',
    '[]'::jsonb, now() + interval '5 minutes');
end $$;
revoke all on function public.hz_board(text, jsonb), public.hz_board_client(), public.hz_board_install(), public.hz_layout_mail(text, jsonb, jsonb) from public, anon, authenticated;

do $m$
declare
  x text[][] := array[
    ['hz_field_view', $q$'board'$q$, $a$'upgradeManual','upgradeAuto')$a$, $b$'upgradeManual','upgradeAuto','board')$b$],
    ['hz_full', 'lay0', $a$and coalesce(d#>>'{layouts,-1,status}','') = 'approved' and coalesce(d#>>'{layouts,-1,file,id}','') <> ''$a$, $b$and (coalesce(d#>>'{board,lay0}','') = 'true' or (coalesce(d#>>'{layouts,-1,status}','') = 'approved' and coalesce(d#>>'{layouts,-1,file,id}','') <> ''))$b$],
    ['hz_full', 'lay0}'',''''), ''true''', $a$and (coalesce(d#>>'{layouts,-1,partial}','') <> 'true' or$a$, $b$and (coalesce(d#>>'{layouts,-1,partial}','') <> 'true' or coalesce(nullif(d#>>'{board,lay0}',''), 'false') = 'true' or$b$],
    ['hz_write', 'hz_layout_mail', $a$      perform public.hz_push_events(v_id, $a$, $b$      perform public.hz_layout_mail(v_id, case when cur.path is null or cur.deleted then null else cur.data end, nd);
      perform public.hz_push_events(v_id, $b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 or position(x[i][4] in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;

-- the first time: write the board into every file it belongs to, and take away files the field should not have
update public.hz_docs x set version = version + 1, seq = nextval('public.hz_seq') where coll = 'clients' and not deleted
  and (public.hz_board(id, data) is distinct from data->'board' or not exists (select 1 from public.hz_config where key = 'board_v1'));
insert into public.hz_config (key, value) values ('board_v1', 'true'::jsonb) on conflict (key) do nothing;

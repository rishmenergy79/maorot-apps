-- RayOps 2.38: one source for the file and for the field panel. Safe to run again.
-- sum {st, conn} = the Priority status and the meter connection date. The server writes it into the file on every change of the file or of its board line.
create or replace function public.hz_sum(p_client text, d jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  with l as (select i.data x from public.hz_docs i where i.coll = 'installs' and not i.deleted and coalesce(i.data->>'dupOf','') = '' and (i.data->>'clientId' = p_client
      or (coalesce(i.data->>'clientId','') = '' and coalesce(d->>'soNumber','') <> '' and d->>'soNumber' in (i.data->>'soNumber', i.data->>'priSo', i.data->>'priNotesSo', i.data#>>'{priSt,so}'))))
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'st', coalesce(nullif(d#>>'{pri,st}',''), (select max(x#>>'{priSt,st}') from l where x#>>'{priSt,so}' = d->>'soNumber')),
    'conn', coalesce(nullif(d#>>'{priConn,at}',''), (select max(nullif(x->>'meterConnAt','')) from l)))), '{}'::jsonb)
$$;
create or replace function public.hz_board_client() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b jsonb; s jsonb;
begin
  b := public.hz_board(new.id, new.data); s := public.hz_sum(new.id, new.data);
  new.data := (new.data - 'board' - 'sum') || jsonb_strip_nulls(jsonb_build_object('board', b, 'sum', s));
  -- a reported file that has nothing missing is finished also when the change came from the board
  if coalesce(new.data->>'workRepAt','') <> '' and coalesce(new.data->>'workDoneAt','') = '' and public.hz_full(new.data) then
    new.data := new.data || jsonb_build_object('workDoneAt', (extract(epoch from clock_timestamp()) * 1000)::bigint, 'workDoneByName', new.data->'workRepByName');
  end if;
  return new;
end $$;
revoke all on function public.hz_sum(text, jsonb), public.hz_board_client() from public, anon, authenticated;

do $m$
declare
  x text[][] := array[
    ['hz_board_install', 'hz_sum', $a$and public.hz_board(x.id, x.data) is distinct from x.data->'board'$a$, $b$and (public.hz_board(x.id, x.data) is distinct from x.data->'board' or public.hz_sum(x.id, x.data) is distinct from x.data->'sum')$b$],
    ['hz_field_view', $q$,'sum')$q$, $a$'upgradeManual','upgradeAuto','board')$a$, $b$'upgradeManual','upgradeAuto','board','sum')$b$],
    -- frozen or cancelled in Priority: not the field's work. A request for documents still opens it
    ['hz_client_visible', '{sum,st}', $a$or (me <> '' and me in (con,$a$, $b$or coalesce(d#>>'{sum,st}','') not in ('מוקפא','מבוטלת') and ((me <> '' and me in (con,$b$],
    ['hz_client_visible', $q$workDoneAt','') <> '' end)$q$, $a$or coalesce(d->>'workDoneAt','') <> '' end$a$, $b$or coalesce(d->>'workDoneAt','') <> '' end)$b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 then continue; end if;
    if i = 3 then -- the two changes of this function belong together
      if position(x[3][3] in d) = 0 or position(x[4][3] in d) = 0 then raise exception 'pattern 3/4'; end if;
      execute replace(replace(d, x[3][3], x[3][4]), x[4][3], x[4][4]); continue;
    end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;
update public.hz_docs set version = version + 1, seq = nextval('public.hz_seq') where coll = 'clients' and not deleted
  and (public.hz_sum(id, data) is distinct from data->'sum' or (coalesce(data->>'workRepAt','') <> '' and coalesce(data->>'workDoneAt','') = '' and public.hz_full(data)));

-- הצבות 2.22: העברת שורה מ"התקנות פעילות" ל"חובר מונה". Adds two functions. Safe to run again.
-- The row is copied to the other tab as a new row (written to Excel by the task), and the original is marked as moved. Nothing is lost on the way.
create or replace function public.hz_xl_move(p_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl; v jsonb; v_id text := 'n' || replace(gen_random_uuid()::text, '-', ''); t bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  select * into r from public.hz_xl where id = p_id and not gone for update;
  if r.id is null or r.tab <> 'act' then raise exception 'not_found'; end if;
  if r.added is not null or r.del is not null or r.conf <> '{}'::jsonb then raise exception 'not_ready'; end if;
  select jsonb_object_agg(k, jsonb_build_object('v', x, 'was', '', 'by', n, 'at', t)) into v from (
    select k, coalesce(r.pend #>> array[k,'v'], r.base->>k, '') x from (select jsonb_object_keys(r.base) k union select jsonb_object_keys(r.pend)) q) z where x <> '';
  if v is null then raise exception 'bad_request'; end if;
  insert into public.hz_xl (id, tab, pend, meta, link, added, seq) values (v_id, 'meter', v, r.meta || '{"name":"A","town":"B"}'::jsonb, r.link, jsonb_build_object('by', n, 'at', t, 'from', p_id), nextval('public.hz_xl_seq'));
  update public.hz_xl set pend = '{}', del = jsonb_build_object('by', n, 'at', t, 'to', v_id, 'pend', r.pend), -- its unsaved changes went with the copy
    seq = nextval('public.hz_xl_seq') where id = p_id;
  insert into public.hz_xl_log (by, name, row_id, tab, kind) values (auth.uid(), n, p_id, 'act', 'move'), (auth.uid(), n, v_id, 'meter', 'moved');
  return v_id;
end $$;

-- back, as long as the new row was not written to Excel yet
create or replace function public.hz_xl_unmove(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl;
begin
  select * into r from public.hz_xl where id = p_id and not gone for update;
  if r.id is null or r.del->>'to' is null then raise exception 'not_found'; end if;
  if not exists (select 1 from public.hz_xl where id = r.del->>'to' and added is not null and not gone) then raise exception 'conflict' using errcode = 'PT409'; end if;
  update public.hz_xl set gone = true, seq = nextval('public.hz_xl_seq') where id = r.del->>'to';
  update public.hz_xl set del = null, pend = coalesce(r.del->'pend', '{}'), seq = nextval('public.hz_xl_seq') where id = p_id;
  insert into public.hz_xl_log (by, name, row_id, tab, kind) values (auth.uid(), n, p_id, 'act', 'unmove');
end $$;
revoke all on function public.hz_xl_move(text), public.hz_xl_unmove(text) from public, anon, authenticated;
grant execute on function public.hz_xl_move(text), public.hz_xl_unmove(text) to authenticated;

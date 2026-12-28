-- הצבות 2.24: צבעי השורות מהאקסל של דרור. Replaces two functions, no data is changed. Safe to run again.
-- The colours of a row live next to its cells under the key "#": one colour per column from A on, e.g. FFFF00,-*2,BDD7EE (- = none, *n = repeated).
-- hz_xl_edit: also accepts "#", only in that form. hz_xl_import: does not log the first time a row gets its colours.
create or replace function public.hz_xl_edit(p_id text, p_col text, p_was text, p_val text) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl; cur text; b text;
begin
  p_val := btrim(coalesce(p_val, ''));
  if p_col !~ '^([A-Z]{1,2}|#)$' or length(p_val) > 2000 or (p_col = '#' and p_val !~ '^$|^(-|[0-9A-F]{6})(\*[0-9]{1,2})?(,(-|[0-9A-F]{6})(\*[0-9]{1,2})?)*$') then raise exception 'bad_request'; end if;
  select * into r from public.hz_xl where id = p_id and not gone for update;
  if r.id is null then raise exception 'not_found'; end if;
  b := coalesce(r.base->>p_col, ''); cur := coalesce(r.pend #>> array[p_col,'v'], b);
  if cur is distinct from coalesce(p_was, '') then raise exception 'conflict' using errcode = 'PT409'; end if;
  if cur = p_val then return; end if;
  update public.hz_xl set conf = conf - p_col, seq = nextval('public.hz_xl_seq'),
    pend = case when p_val = b and r.added is null then pend - p_col
           else pend || jsonb_build_object(p_col, jsonb_build_object('v', p_val, 'was', b, 'by', n, 'at', (extract(epoch from now()) * 1000)::bigint)) end
   where id = p_id;
  insert into public.hz_xl_log (by, name, row_id, tab, col, old, new, kind) values (auth.uid(), n, p_id, r.tab, p_col, cur, p_val, 'edit');
end $$;

create or replace function public.hz_xl_import(p_tab text, p_title text, p_cols jsonb, p_rows jsonb, p_gone jsonb, p_done boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x jsonb; r public.hz_xl; nb jsonb; np jsonb; nc jsonb; k text; e text; c integer := 0; f integer := 0; w integer := 0;
begin
  if not exists (select 1 from public.hz_users where user_id = auth.uid() and active and not must_change and (role = 'manager' or (role = 'office' and display_name like 'קלוד%'))) then
    raise exception 'not_allowed' using errcode = '42501'; end if;
  set local lock_timeout = '8s'; perform pg_advisory_xact_lock(hashtext('hz_xl'));
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 or jsonb_typeof(p_cols) <> 'array' or p_tab !~ '^[a-z0-9]{2,10}$' then raise exception 'bad_request'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    nb := coalesce(x->'base', '{}'::jsonb);
    if coalesce(x->>'id','') !~ '^[a-z0-9]{2,40}$' or jsonb_typeof(nb) <> 'object' then raise exception 'bad_request'; end if;
    select * into r from public.hz_xl where id = x->>'id' for update;
    if r.id is null then
      insert into public.hz_xl (id, tab, pos, base, meta, seq) values (x->>'id', p_tab, (x->>'pos')::int, nb, coalesce(x->'meta','{}'::jsonb), nextval('public.hz_xl_seq')); c := c + 1; continue;
    end if;
    if r.tab <> p_tab then raise exception 'bad_request: tab'; end if;
    np := r.pend; nc := r.conf;
    for k in select jsonb_object_keys(r.pend) loop
      e := coalesce(nb->>k, '');
      if e = r.pend #>> array[k,'v'] then np := np - k; nc := nc - k; w := w + 1;                       -- it is in Excel now
      elsif e is distinct from coalesce(r.pend #>> array[k,'was'], '') then nc := nc || jsonb_build_object(k, e); f := f + 1; -- changed in both
      else nc := nc - k; end if;
    end loop;
    insert into public.hz_xl_log (name, row_id, tab, col, old, new, kind)
      select 'אקסל', r.id, p_tab, z.key, r.base->>z.key, nb->>z.key, 'excel' from (select key from jsonb_each(r.base) union select key from jsonb_each(nb)) z
       where r.added is null and (z.key <> '#' or r.base ? '#') and coalesce(r.base->>z.key,'') is distinct from coalesce(nb->>z.key,'') and coalesce(nb->>z.key,'') is distinct from coalesce(r.pend #>> array[z.key,'v'],'');
    if r.base is distinct from nb or r.pend is distinct from np or r.conf is distinct from nc or r.pos is distinct from (x->>'pos')::int or r.gone or r.added is not null
       or r.meta is distinct from coalesce(x->'meta','{}'::jsonb) then
      update public.hz_xl set base = nb, pend = np, conf = nc, pos = (x->>'pos')::int, meta = coalesce(x->'meta','{}'::jsonb), gone = false, added = null, seq = nextval('public.hz_xl_seq') where id = r.id;
      c := c + 1;
    end if;
  end loop;
  update public.hz_xl set gone = true, seq = nextval('public.hz_xl_seq') where tab = p_tab and added is null and not gone and p_gone ? id;
  if p_done then
    insert into public.hz_xl_tabs values (p_tab, p_title, p_cols, now(), nextval('public.hz_xl_seq'))
      on conflict (tab) do update set title = excluded.title, cols = excluded.cols, synced_at = now(), seq = excluded.seq;
    delete from public.hz_xl_log where at < now() - interval '365 days';
  end if;
  return jsonb_build_object('changed', c, 'conflicts', f, 'written', w);
end $$;

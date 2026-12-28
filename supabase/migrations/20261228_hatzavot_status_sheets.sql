-- הצבות 2.21: לשוניות "סטטוס פרויקטים" (האקסל של דרור) בתוך האפליקציה, עם עריכה דו-כיוונית.
-- Only adds objects whose names start with "hz_xl". Nothing existing is changed. Safe to run again.
-- A cell shown in the app = pend (changed in the app, not yet written to Excel) or else base (as last read from Excel).

create sequence if not exists public.hz_xl_seq;
create table if not exists public.hz_xl_tabs (tab text primary key, title text not null, cols jsonb not null default '[]', synced_at timestamptz, seq bigint not null);
create table if not exists public.hz_xl (
  id text primary key, tab text not null, pos integer, base jsonb not null default '{}', pend jsonb not null default '{}',
  conf jsonb not null default '{}', meta jsonb not null default '{}', link text, added jsonb, del jsonb, gone boolean not null default false, seq bigint not null);
create index if not exists hz_xl_seq_i on public.hz_xl (seq);
create table if not exists public.hz_xl_log (id bigserial primary key, at timestamptz not null default now(), by uuid, name text, row_id text not null, tab text not null, col text, old text, new text, kind text not null);
create index if not exists hz_xl_log_i on public.hz_xl_log (tab, id desc);
alter table public.hz_xl enable row level security; alter table public.hz_xl_tabs enable row level security; alter table public.hz_xl_log enable row level security;
revoke all on public.hz_xl, public.hz_xl_tabs, public.hz_xl_log from public, anon, authenticated;
revoke all on sequence public.hz_xl_seq from public, anon, authenticated;

-- who may change cells: only the people Nadav named (28.12.2026: נדב, אנה, דניאל, נטלי, דרור). Everyone else in the office only reads
create table if not exists public.hz_xl_editors (user_id uuid primary key);
alter table public.hz_xl_editors enable row level security; revoke all on public.hz_xl_editors from public, anon, authenticated;
insert into public.hz_xl_editors select user_id from public.hz_users
  where active and role in ('manager','office') and (lower(login) = 'pv@menergy.co.il' or display_name ~ '^(נדב|אנה|דניאל|נטלי|דרור)( |$)') on conflict do nothing;

-- One writer at a time, so a reader never misses a number
create or replace function public.hz_xl_gate(p_write boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare r text; n text;
begin
  select role, display_name into r, n from public.hz_users where user_id = auth.uid() and active and not must_change;
  if r is null or r not in ('manager','office','viewer') or (p_write and (r = 'viewer' or not exists (select 1 from public.hz_xl_editors where user_id = auth.uid()))) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_write then set local lock_timeout = '8s'; perform pg_advisory_xact_lock(hashtext('hz_xl')); end if;
  return coalesce(n, '');
end $$;

create or replace function public.hz_xl_get(p_since bigint default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s bigint; ed boolean;
begin
  perform public.hz_xl_gate(false);
  ed := exists (select 1 from public.hz_xl_editors e join public.hz_users u on u.user_id = e.user_id where e.user_id = auth.uid() and u.role in ('manager','office'));
  p_since := greatest(coalesce(p_since, 0), 0);
  select greatest((select coalesce(max(seq),0) from public.hz_xl), (select coalesce(max(seq),0) from public.hz_xl_tabs)) into s;
  if s <= p_since then return jsonb_build_object('seq', p_since, 'edit', ed, 'tabs', '[]'::jsonb, 'rows', '[]'::jsonb); end if;
  return jsonb_build_object('seq', s, 'edit', ed,
    'tabs', (select coalesce(jsonb_agg(jsonb_build_object('tab', tab, 'title', title, 'cols', cols, 'at', synced_at)), '[]'::jsonb) from public.hz_xl_tabs where seq > p_since),
    'rows', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', id, 'tab', tab, 'pos', pos, 'base', base, 'pend', nullif(pend, '{}'), 'conf', nullif(conf, '{}'),
        'meta', nullif(meta, '{}'), 'link', link, 'added', added, 'del', del, 'gone', nullif(gone, false)))), '[]'::jsonb)
      from public.hz_xl where seq > p_since and (p_since > 0 or not gone)));
end $$;

-- one cell. p_was = what the person saw: if someone changed it meanwhile the answer is "conflict"
create or replace function public.hz_xl_edit(p_id text, p_col text, p_was text, p_val text) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl; cur text; b text;
begin
  p_val := btrim(coalesce(p_val, ''));
  if p_col !~ '^[A-Z]{1,2}$' or length(p_val) > 2000 then raise exception 'bad_request'; end if;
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

create or replace function public.hz_xl_add(p_tab text, p_vals jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); v_id text := 'n' || replace(gen_random_uuid()::text, '-', ''); t bigint := (extract(epoch from now()) * 1000)::bigint; p jsonb;
begin
  if not exists (select 1 from public.hz_xl_tabs where tab = p_tab) or jsonb_typeof(p_vals) <> 'object' or length(p_vals::text) > 20000 then raise exception 'bad_request'; end if;
  select jsonb_object_agg(key, jsonb_build_object('v', btrim(value), 'was', '', 'by', n, 'at', t)) into p from jsonb_each_text(p_vals) where key ~ '^[A-Z]{1,2}$' and btrim(coalesce(value,'')) <> '';
  if p is null then raise exception 'bad_request'; end if;
  insert into public.hz_xl (id, tab, pend, added, seq) values (v_id, p_tab, p, jsonb_build_object('by', n, 'at', t), nextval('public.hz_xl_seq'));
  insert into public.hz_xl_log (by, name, row_id, tab, kind) values (auth.uid(), n, v_id, p_tab, 'add');
  return v_id;
end $$;

-- a row is never deleted in Excel by the app: it is marked, and Dror decides. A new row that was not written yet just goes away
create or replace function public.hz_xl_del(p_id text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl;
begin
  select * into r from public.hz_xl where id = p_id and not gone for update; if r.id is null then raise exception 'not_found'; end if;
  update public.hz_xl set gone = (p_on and r.added is not null), seq = nextval('public.hz_xl_seq'),
    del = case when p_on then jsonb_build_object('by', n, 'at', (extract(epoch from now()) * 1000)::bigint) end where id = p_id;
  insert into public.hz_xl_log (by, name, row_id, tab, kind) values (auth.uid(), n, p_id, r.tab, case when p_on then 'del' else 'undel' end);
end $$;

create or replace function public.hz_xl_link(p_id text, p_client text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.hz_xl_gate(true);
  if p_client is not null and p_client <> '-' and not exists (select 1 from public.hz_docs where path = 'clients/' || p_client and not deleted) then raise exception 'not_found'; end if;
  update public.hz_xl set link = p_client, seq = nextval('public.hz_xl_seq') where id = p_id;
end $$;

-- the same cell was changed in both places: keep ours (it will be written) or take what is in Excel
create or replace function public.hz_xl_solve(p_id text, p_col text, p_ours boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare n text := public.hz_xl_gate(true); r public.hz_xl;
begin
  select * into r from public.hz_xl where id = p_id for update; if r.id is null or not r.conf ? p_col then return; end if;
  update public.hz_xl set conf = conf - p_col, seq = nextval('public.hz_xl_seq'),
    pend = case when p_ours then jsonb_set(pend, array[p_col,'was'], to_jsonb(coalesce(base->>p_col, ''))) else pend - p_col end where id = p_id;
  insert into public.hz_xl_log (by, name, row_id, tab, col, old, new, kind) values (auth.uid(), n, p_id, r.tab, p_col,
    case when p_ours then r.base->>p_col else r.pend #>> array[p_col,'v'] end, case when p_ours then r.pend #>> array[p_col,'v'] else r.base->>p_col end, 'solve');
end $$;

create or replace function public.hz_xl_history(p_tab text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.hz_xl_gate(false);
  return coalesce((select jsonb_agg(x) from (select at, name, row_id, col, old, new, kind from public.hz_xl_log where tab = p_tab order by id desc limit 150) x), '[]'::jsonb);
end $$;

-- the scheduled task brings what it read from Excel. p_rows: [{id,pos,base,meta}]; p_gone: rows that are no longer there; p_done: last part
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
       where r.added is null and coalesce(r.base->>z.key,'') is distinct from coalesce(nb->>z.key,'') and coalesce(nb->>z.key,'') is distinct from coalesce(r.pend #>> array[z.key,'v'],'');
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

-- the manager gives or takes the right to change cells
create or replace function public.hz_xl_editor(p_user uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select role from public.hz_users where user_id = auth.uid() and active and not must_change), '') <> 'manager' then raise exception 'not_allowed' using errcode = '42501'; end if;
  if p_user is not null and p_on then insert into public.hz_xl_editors select user_id from public.hz_users where user_id = p_user and role in ('manager','office') on conflict do nothing;
  elsif p_user is not null then delete from public.hz_xl_editors where user_id = p_user; end if;
  return (select coalesce(jsonb_agg(user_id), '[]'::jsonb) from public.hz_xl_editors);
end $$;

revoke all on function public.hz_xl_editor(uuid,boolean), public.hz_xl_gate(boolean), public.hz_xl_get(bigint), public.hz_xl_edit(text,text,text,text), public.hz_xl_add(text,jsonb), public.hz_xl_del(text,boolean),
  public.hz_xl_link(text,text), public.hz_xl_solve(text,text,boolean), public.hz_xl_history(text), public.hz_xl_import(text,text,jsonb,jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.hz_xl_editor(uuid,boolean), public.hz_xl_get(bigint), public.hz_xl_edit(text,text,text,text), public.hz_xl_add(text,jsonb), public.hz_xl_del(text,boolean),
  public.hz_xl_link(text,text), public.hz_xl_solve(text,text,boolean), public.hz_xl_history(text), public.hz_xl_import(text,text,jsonb,jsonb,jsonb,boolean) to authenticated;

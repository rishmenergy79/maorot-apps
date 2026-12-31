-- Central password reset (passwords/index.html + Edge Function central-passwords).
-- Project: yajugfebxmehsiegoutp. Additive only: no existing table or function changes.
-- Passwords are never stored or logged here; only hashes go to each app's own table.
begin;

create table if not exists public.cp_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null, app text not null, target text not null, result text not null
);
alter table public.cp_log enable row level security;
revoke all on public.cp_log from public, anon, authenticated;
grant select, insert on public.cp_log to service_role;

-- every user of every app in this project. id = key inside the app, uid = sign-in account (if any)
create or replace function public.cp_list()
returns table (app text, id text, uid uuid, login text, name text, role text, active boolean)
language sql stable security definer set search_path = '' as $$
  select 'rayops', h.user_id::text, h.user_id, h.login, h.display_name, h.role, h.active from public.hz_users h
  union all
  select 'taom', u.id::text, u.id, u.email::text, null, case when a.user_id is null then 'user' else 'admin' end, coalesce(u.banned_until < now(), true)
    from auth.users u left join public.tt_admins a on a.user_id = u.id
   where a.user_id is not null or exists (select 1 from public.tt_members m where m.user_id = u.id)
  union all
  select 'offgrid', o.user_id::text, o.user_id, u.email::text, o.display_name, case when o.is_admin then 'admin' else 'user' end, true
    from public.offgrid_users o join auth.users u on u.id = o.user_id
  union all
  select 'tasks', u.id::text, u.id, u.email::text, null, 'user', true
    from auth.users u where exists (select 1 from public.personal_tasks t where t.user_id = u.id)
  union all
  select 'maintenance', a.id::text, null, a.username, a.full_name, case when a.is_admin then 'admin' else a.role end, a.active from public.app_users a
  union all
  select 'tofes', t.id::text, null, t.username, null, t.role, t.active from public.tm_users t
  union all
  select 'borer', b.name, null, b.name, null, b.role, not b.locked from public.borer_users b
  union all
  select 'ata', x.name, null, x.name, null, x.role, not coalesce(x.locked, false) from public.ata_users x
$$;

-- after the sign-in account got a new password: sign out everywhere, and make RayOps ask for a personal one
create or replace function public.cp_after_auth(p_uid uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare forced boolean;
begin
  delete from auth.sessions where user_id = p_uid;
  -- false first, so the hz_users trigger takes a snapshot of the NEW password
  update public.hz_users set must_change = false where user_id = p_uid;
  update public.hz_users set must_change = true  where user_id = p_uid;
  forced := found;
  return forced;
end $$;

-- apps that keep their own password hash. Returns the previous hash for ata (used to undo), else null.
create or replace function public.cp_set(p_app text, p_id text, p_password text, p_hash text) returns text
language plpgsql security definer set search_path = '' as $$
declare old text; n int;
begin
  if p_app = 'maintenance' then
    if length(coalesce(p_password,'')) < 8 then raise exception 'weak_password'; end if;
    update public.app_users set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)) where id::text = p_id;
  elsif p_app = 'tofes' then
    if length(coalesce(p_password,'')) < 8 then raise exception 'weak_password'; end if;
    update public.tm_users set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)) where id::text = p_id;
    get diagnostics n = row_count;
    delete from public.tm_sessions where user_id::text = p_id;
    if n <> 1 then raise exception 'not_found'; end if;
    return null;
  elsif p_app = 'borer' then
    if coalesce(p_hash,'') !~ '^scrypt\$' then raise exception 'bad_hash'; end if;
    update public.borer_users set hash = p_hash, fail_n = 0, fail_until = null, updated_at = now() where name = p_id;
    get diagnostics n = row_count;
    delete from public.borer_sessions where name = p_id;
    if n <> 1 then raise exception 'not_found'; end if;
    return null;
  elsif p_app = 'ata' then
    if coalesce(p_hash,'') = '' then raise exception 'bad_hash'; end if;
    select hash into old from public.ata_users where name = p_id for update;
    update public.ata_users set hash = p_hash where name = p_id;
  else
    raise exception 'bad_app';
  end if;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'not_found'; end if;
  return old;
end $$;

-- ata only. ok: drop every session (the check itself opened one). not ok: put the old hash back.
create or replace function public.cp_ata_finish(p_id text, p_ok boolean, p_old text, p_new text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_ok then
    update public.ata_users set must_change = true, updated_at = now() where name = p_id;
    delete from public.ata_sessions where name = p_id;
  else update public.ata_users set hash = p_old where name = p_id and hash = p_new; end if;
end $$;

revoke all on function public.cp_list(), public.cp_after_auth(uuid), public.cp_set(text,text,text,text),
  public.cp_ata_finish(text,boolean,text,text) from public, anon, authenticated;
grant execute on function public.cp_list(), public.cp_after_auth(uuid), public.cp_set(text,text,text,text),
  public.cp_ata_finish(text,boolean,text,text) to service_role;
commit;

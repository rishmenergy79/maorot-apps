-- Central password reset, second project: gpbzqmcexkikozevnvob (SightX + Permito). Additive only.
begin;
create table if not exists public.cp_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null, app text not null, target text not null, result text not null
);
alter table public.cp_log enable row level security;
revoke all on public.cp_log from public, anon, authenticated;
grant select, insert on public.cp_log to service_role;

create or replace function public.cp_list()
returns table (app text, id text, uid uuid, login text, name text, role text, active boolean)
language sql stable security definer set search_path = '' as $$
  select 'sightx', p.id::text, p.id, u.email::text, p.full_name, p.role::text, p.active
    from public.profiles p join auth.users u on u.id = p.id
   where p.active or not exists (select 1 from permito.profiles q where q.id = p.id and q.role::text <> 'pending')
  union all
  select 'permito', q.id::text, q.id, u.email::text, q.full_name, q.role::text, q.active
    from permito.profiles q join auth.users u on u.id = q.id where q.role::text <> 'pending'
$$;

create or replace function public.cp_after_auth(p_uid uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.sessions where user_id = p_uid;
  update permito.profiles set must_set_password = true where id = p_uid and role::text <> 'pending';
  return found;
end $$;
revoke all on function public.cp_list(), public.cp_after_auth(uuid) from public, anon, authenticated;
grant execute on function public.cp_list(), public.cp_after_auth(uuid) to service_role;
commit;

-- =============================================================================
-- taom-techni — row level security for coordinations and coordination_logs
-- Project: yajugfebxmehsiegoutp (shared with maintenance, tofes-merkaz and the
-- task apps). This file touches ONLY public.coordinations,
-- public.coordination_logs and the new public.tt_admins table / tt_is_admin().
--
-- !!! READ BEFORE RUNNING !!!
-- 1. Run STEP 0 (read-only) first and save the output. It is your rollback
--    reference (it lists the current policies, which STEP 2 drops).
-- 2. Rows whose owner (user_id) is NULL, or belongs to a user that no longer
--    exists, become invisible to everyone except admins once RLS is on.
--    STEP 0 counts them. Assign them to the right user BEFORE running, e.g.
--      update public.coordinations set user_id = '<uuid of the owner>' where user_id is null;
-- 3. The script aborts by itself if user_id is not of type uuid.
-- 4. Deploy order: run this SQL first, THEN publish the new index.html
--    (the new page no longer sends user_id for the activity log and relies on
--    the column default added here).
-- 5. Fill public.tt_admins (STEP 4) — until then nobody has admin read access
--    (the app itself does not need it: it only lists the user's own rows).
--
-- Admin detection: the tt-admin edge function decides who is admin, but its
-- source is not in the repo and the role is not visible to SQL with certainty
-- (it may be app_metadata.role or a table). So admin read access here uses a
-- small dedicated table public.tt_admins(user_id). It is named tt_ (not a
-- generic app_admins) on purpose: the project is shared with other apps, and an
-- admin of another app must not automatically become admin here.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- STEP 0 — read-only checks (run alone, before anything else)
-- -----------------------------------------------------------------------------
-- -- RLS on/off
-- select relname, relrowsecurity, relforcerowsecurity
-- from pg_class where oid in ('public.coordinations'::regclass, 'public.coordination_logs'::regclass);
--
-- -- current policies (will be dropped in STEP 2 — keep this output)
-- select tablename, policyname, permissive, roles, cmd, qual, with_check
-- from pg_policies
-- where schemaname = 'public' and tablename in ('coordinations','coordination_logs')
-- order by tablename, policyname;
--
-- -- column types (user_id must be uuid)
-- select table_name, column_name, data_type, column_default, is_nullable
-- from information_schema.columns
-- where table_schema = 'public' and table_name in ('coordinations','coordination_logs')
--   and column_name = 'user_id';
--
-- -- rows that would disappear for their users (should be 0 before you run)
-- select 'coordinations: null owner' as what, count(*) from public.coordinations where user_id is null
-- union all
-- select 'coordinations: owner not in auth.users', count(*)
--   from public.coordinations c where c.user_id is not null
--   and not exists (select 1 from auth.users u where u.id = c.user_id)
-- union all
-- select 'coordination_logs: null user', count(*) from public.coordination_logs where user_id is null;
--
-- -- who owns what (sanity check)
-- select c.user_id, u.email, count(*) from public.coordinations c
-- left join auth.users u on u.id = c.user_id group by 1,2 order by 3 desc;
-- -----------------------------------------------------------------------------

begin;

-- ---------- safety: abort if user_id is not uuid ----------
do $$
declare t text;
begin
  select data_type into t from information_schema.columns
   where table_schema='public' and table_name='coordinations' and column_name='user_id';
  if t is distinct from 'uuid' then
    raise exception 'public.coordinations.user_id is % (expected uuid) — adjust the policies (auth.uid()::text) before running', t;
  end if;
  select data_type into t from information_schema.columns
   where table_schema='public' and table_name='coordination_logs' and column_name='user_id';
  if t is distinct from 'uuid' then
    raise exception 'public.coordination_logs.user_id is % (expected uuid) — adjust the policies (auth.uid()::text) before running', t;
  end if;
end $$;

-- ---------- STEP 1: admin list ----------
create table if not exists public.tt_admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.tt_admins enable row level security;   -- no policies: not readable/writable from the browser
revoke all on table public.tt_admins from anon, authenticated;

create or replace function public.tt_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.tt_admins where user_id = auth.uid());
$$;
revoke all on function public.tt_is_admin() from public, anon;
grant execute on function public.tt_is_admin() to authenticated;

-- ---------- STEP 2: drop every existing policy on the two tables ----------
-- (they may include "authenticated can do everything", which would OR with
--  the owner policies below and keep everything open)
do $$
declare r record;
begin
  for r in
    select policyname, tablename from pg_policies
     where schemaname = 'public' and tablename in ('coordinations','coordination_logs')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ---------- STEP 3a: coordinations — owner only, admins may read ----------
alter table public.coordinations alter column user_id set default auth.uid();
alter table public.coordinations enable row level security;
revoke all on table public.coordinations from anon;
grant select, insert, update, delete on table public.coordinations to authenticated;

create index if not exists coordinations_user_id_idx on public.coordinations (user_id);

create policy tt_coord_select on public.coordinations
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.tt_is_admin()));

create policy tt_coord_insert on public.coordinations
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy tt_coord_update on public.coordinations
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));       -- cannot hand a row to someone else

create policy tt_coord_delete on public.coordinations
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- STEP 3b: coordination_logs — insert-only audit log ----------
alter table public.coordination_logs alter column user_id set default auth.uid();
alter table public.coordination_logs enable row level security;
revoke all on table public.coordination_logs from anon;
revoke update, delete on table public.coordination_logs from authenticated;
grant select, insert on table public.coordination_logs to authenticated;

create policy tt_logs_insert on public.coordination_logs
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- users do not read the log; only admins (no UPDATE / DELETE policy at all)
create policy tt_logs_select_admin on public.coordination_logs
  for select to authenticated
  using ((select public.tt_is_admin()));

commit;

-- -----------------------------------------------------------------------------
-- STEP 4 — add admins (run after reviewing the list)
-- -- candidates: whoever tt-admin treats as admin. If tt-admin keeps the role in
-- -- app_metadata (NOT user_metadata — that one is user-editable), this lists them:
-- select id, email, raw_app_meta_data->>'role' as app_role
-- from auth.users where raw_app_meta_data->>'role' = 'admin';
-- -- then, for each confirmed taom-techni admin:
-- insert into public.tt_admins (user_id)
--   select id from auth.users where email = '<admin email>'
-- on conflict do nothing;
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- VERIFY (read-only)
-- select tablename, policyname, cmd, roles from pg_policies
--  where schemaname='public' and tablename in ('coordinations','coordination_logs','tt_admins');
-- As a normal user in the app: own list loads, editing/saving works, history
-- delete works. A REST call with that user's token for another user's row id
-- returns [] / updates 0 rows.
-- -----------------------------------------------------------------------------

-- ROLLBACK (emergency only): disables the new protection.
-- alter table public.coordinations disable row level security;
-- alter table public.coordination_logs disable row level security;
-- then re-create the old policies from the STEP 0 output if needed.

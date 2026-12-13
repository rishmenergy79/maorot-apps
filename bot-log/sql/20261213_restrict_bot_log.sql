-- bot-log: restrict the WhatsApp bot request log to a fixed list of viewers.
-- Project: ezxgapokgrrexumxrrrj (the project bot-log/index.html connects to).
-- Table:   public.bot_log (read with select('*'), live updates via Realtime,
--          and the page updates only the "note" column).
--
-- Result after this migration:
--   * Only users listed in public.bot_log_viewers can read bot_log (also via Realtime).
--   * Those users can change ONLY the note column (column privilege + RLS).
--   * No signed-in user can insert or delete log rows; anon gets nothing.
--
-- ===========================================================================
-- BEFORE YOU RUN THIS — check how the bot itself writes to bot_log
-- ===========================================================================
-- The bot (server side, not in this repo) inserts rows and updates status/reply.
-- This migration assumes it writes with the SERVICE ROLE / secret key, which
-- bypasses RLS and is not affected here.
-- If the bot writes with the publishable (anon) key or as a signed-in user,
-- this migration will (correctly) stop it: such a setup means anyone holding the
-- public key can also read/alter the log. In that case switch the bot to the
-- secret key first, then run this.
--
-- 1) See the current policies on bot_log (run this first and keep the output):
--
--    select policyname, cmd, roles, permissive, qual, with_check
--    from pg_policies
--    where schemaname = 'public' and tablename = 'bot_log'
--    order by policyname;
--
-- 2) See current table/column grants:
--
--    select grantee, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'bot_log' order by 1, 2;
--
-- The whole file runs in one transaction: if the safety check near the end
-- finds a policy it cannot classify, nothing is changed.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- Viewers list
-- ---------------------------------------------------------------------------
create table if not exists public.bot_log_viewers (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

comment on table public.bot_log_viewers is
  'Users allowed to read public.bot_log and edit its note column. Managed in the SQL editor only.';

alter table public.bot_log_viewers enable row level security;

drop policy if exists bot_log_viewers_select_own on public.bot_log_viewers;
create policy bot_log_viewers_select_own
  on public.bot_log_viewers
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Nobody changes the list through the API.
revoke all on public.bot_log_viewers from anon;
revoke insert, update, delete, truncate, references, trigger on public.bot_log_viewers from authenticated;
grant select on public.bot_log_viewers to authenticated;

-- ---------------------------------------------------------------------------
-- bot_log: RLS on
-- ---------------------------------------------------------------------------
alter table public.bot_log enable row level security;

-- Drop the usual permissive policies. Names below are the Supabase dashboard
-- templates and common hand-written names; "if exists" makes each a no-op when
-- the name is not there.
-- TODO(owner): compare with the output of query 1 above. Any other SELECT /
-- UPDATE / DELETE / ALL policy for anon, authenticated or public must be
-- dropped by hand (drop policy "<name>" on public.bot_log;). The safety check
-- below refuses to finish while one remains.
drop policy if exists "Enable read access for all users"              on public.bot_log;
drop policy if exists "Enable read access for authenticated users"    on public.bot_log;
drop policy if exists "Enable read access for authenticated users only" on public.bot_log;
drop policy if exists "Enable update for authenticated users only"    on public.bot_log;
drop policy if exists "Enable update for users based on email"        on public.bot_log;
drop policy if exists "Enable delete for authenticated users only"    on public.bot_log;
drop policy if exists "Allow authenticated read"                      on public.bot_log;
drop policy if exists "Allow authenticated update"                    on public.bot_log;
drop policy if exists "authenticated can read"                        on public.bot_log;
drop policy if exists "authenticated can update"                      on public.bot_log;
drop policy if exists "authenticated read"                            on public.bot_log;
drop policy if exists "authenticated update"                          on public.bot_log;
drop policy if exists "auth read"                                     on public.bot_log;
drop policy if exists "auth update"                                   on public.bot_log;
drop policy if exists "auth_read"                                     on public.bot_log;
drop policy if exists "auth_update"                                   on public.bot_log;
drop policy if exists bot_log_select                                  on public.bot_log;
drop policy if exists bot_log_update                                  on public.bot_log;
drop policy if exists bot_log_read                                    on public.bot_log;
drop policy if exists bot_log_all                                     on public.bot_log;

-- Our policies (recreated idempotently).
drop policy if exists bot_log_viewers_select on public.bot_log;
create policy bot_log_viewers_select
  on public.bot_log
  for select
  to authenticated
  using (exists (select 1 from public.bot_log_viewers v where v.user_id = (select auth.uid())));

drop policy if exists bot_log_viewers_update_note on public.bot_log;
create policy bot_log_viewers_update_note
  on public.bot_log
  for update
  to authenticated
  using      (exists (select 1 from public.bot_log_viewers v where v.user_id = (select auth.uid())))
  with check (exists (select 1 from public.bot_log_viewers v where v.user_id = (select auth.uid())));

-- Column-level: signed-in users may update only "note". Reads stay granted
-- (filtered by RLS above). Insert/delete are not for browser users.
revoke update on public.bot_log from authenticated;
grant update (note) on public.bot_log to authenticated;
revoke insert, delete, truncate on public.bot_log from authenticated;
grant select on public.bot_log to authenticated;
-- anon: no policy exists for anon, so RLS already returns nothing. Not revoking
-- anon grants here on purpose, so a bot that (wrongly) uses the anon key fails
-- only on RLS and shows up in the safety check rather than silently.

-- ---------------------------------------------------------------------------
-- Safety check: refuse to finish if any other read/update/delete policy for
-- browser roles is still on bot_log (permissive policies are OR-ed, so one
-- leftover "using (true)" would undo this whole fix).
-- INSERT-only policies are reported but allowed (they cannot leak data).
-- ---------------------------------------------------------------------------
do $$
declare
  p record;
  bad text := '';
begin
  for p in
    select policyname, cmd, roles
    from pg_policies
    where schemaname = 'public' and tablename = 'bot_log'
      and policyname not in ('bot_log_viewers_select', 'bot_log_viewers_update_note')
      and roles && array['public', 'anon', 'authenticated']::name[]
  loop
    if p.cmd = 'INSERT' then
      raise warning 'bot_log: INSERT policy "%" for % left in place (cannot leak data; remove it if the bot uses the secret key).', p.policyname, p.roles;
    else
      bad := bad || format(E'\n  %I (%s, roles %s)', p.policyname, p.cmd, p.roles);
    end if;
  end loop;
  if bad <> '' then
    raise exception 'bot_log still has other policies for browser roles; drop them (or move the bot to the secret key) and run again:%', bad;
  end if;
end $$;

commit;

-- ---------------------------------------------------------------------------
-- Add viewers (after the migration). Example:
--
-- insert into public.bot_log_viewers (user_id)
-- select id from auth.users where lower(email) = lower('<viewer email>')
-- on conflict do nothing;
--
-- Also: Authentication > Sign In / Providers > turn OFF "Allow new users to sign up".
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Verification (run after the migration):
--
-- -- RLS is on and only our two policies remain for browser roles:
-- select relname, relrowsecurity from pg_class where oid = 'public.bot_log'::regclass;
-- select policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename = 'bot_log';
--
-- -- authenticated can update only the note column:
-- select grantee, column_name, privilege_type
-- from information_schema.column_privileges
-- where table_schema = 'public' and table_name = 'bot_log' and grantee = 'authenticated' and privilege_type = 'UPDATE';
--
-- -- Simulate a signed-in NON-viewer (replace the uuid with a real non-viewer user id): expect 0 rows.
-- begin;
--   set local role authenticated;
--   select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated"}', true);
--   select count(*) from public.bot_log;
-- rollback;
--
-- -- Simulate a viewer: expect rows; updating note works, updating status fails with
-- -- "permission denied for table bot_log".
-- begin;
--   set local role authenticated;
--   select set_config('request.jwt.claims', '{"sub":"<viewer uuid>","role":"authenticated"}', true);
--   select count(*) from public.bot_log;
--   update public.bot_log set note = note where id = (select max(id) from public.bot_log);
--   update public.bot_log set status = status where id = (select max(id) from public.bot_log); -- must fail
-- rollback;
-- ---------------------------------------------------------------------------

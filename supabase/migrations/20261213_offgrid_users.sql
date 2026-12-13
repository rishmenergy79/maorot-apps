-- Off Grid inspection form: allowlist of staff who may use the form.
-- Project: yajugfebxmehsiegoutp (same project as taom-techni / maintenance).
--
-- Used by the Edge Function supabase/functions/offgrid-proxy, which reads the
-- caller's own row with the caller's own token. The browser never writes the
-- table: rows are added by the owner through offgrid-proxy (service role,
-- owner-only actions) or by an admin in the SQL editor.

create table if not exists public.offgrid_users (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  email        text,
  display_name text,
  is_admin     boolean not null default false,  -- may delete reports
  created_at   timestamptz not null default now()
);

comment on table public.offgrid_users is
  'Off Grid form allowlist. Checked server-side by the offgrid-proxy Edge Function. is_admin = may delete reports.';

-- Row level security: a signed-in user may read only their own row.
-- No insert/update/delete policies: nobody can change the list through the API.
alter table public.offgrid_users enable row level security;

drop policy if exists offgrid_users_select_own on public.offgrid_users;
create policy offgrid_users_select_own
  on public.offgrid_users
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Defence in depth: Supabase grants all table privileges to anon/authenticated
-- by default; keep only SELECT for authenticated (still filtered by RLS).
revoke all on public.offgrid_users from anon;
revoke insert, update, delete, truncate, references, trigger on public.offgrid_users from authenticated;
grant select on public.offgrid_users to authenticated;

-- ---------------------------------------------------------------------------
-- After creating the staff accounts (Authentication > Users > Add user, with
-- "Auto Confirm User"), add them to the allowlist. Example (run per user):
--
-- insert into public.offgrid_users (user_id, email, display_name, is_admin)
-- select id, email, '<name>', false
-- from auth.users
-- where lower(email) = lower('<staff email>')
-- on conflict (user_id) do update
--   set email = excluded.email, display_name = excluded.display_name, is_admin = excluded.is_admin;
--
-- Give delete rights only to the people who manage the report log:
-- update public.offgrid_users set is_admin = true where lower(email) = lower('<admin email>');
--
-- Check:
-- select u.email, o.display_name, o.is_admin from public.offgrid_users o join auth.users u on u.id = o.user_id order by 1;
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Owner (super-admin): the one person who may add, remove and re-invite users
-- from the app's "ניהול משתמשים" screen (users.html, via offgrid-proxy).
-- Run after the table exists. Safe to run more than once.
alter table public.offgrid_users
  add column if not exists is_owner boolean not null default false;

update public.offgrid_users
   set is_owner = true, is_admin = true
 where lower(email) = 'pv@menergy.co.il';

-- Join links land on the app. In the dashboard, add this address under
-- Authentication > URL Configuration > Redirect URLs:
--   https://rishmenergy79.github.io/maorot-apps/off-grid/
-- ---------------------------------------------------------------------------

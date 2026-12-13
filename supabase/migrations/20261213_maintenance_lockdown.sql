-- =============================================================================
-- 20261213_maintenance_lockdown.sql
-- Project: yajugfebxmehsiegoutp (shared with tofes-merkaz and the task apps)
--
-- !!! APPLY ONLY AFTER ALL OF THESE ARE DONE !!!
--   1. Edge function `maintenance-submit` is deployed, MAINT_TOKEN_SECRET is set,
--      and a test report with photos was submitted successfully through it.
--   2. The new maintenance/index.html (version 2026.12.13.1) is live on the site.
--      Phones still running the old page keep writing with the anon key; once
--      this migration runs, their "send" fails until the page reloads (the page
--      reloads itself within 10 minutes / when brought to the foreground).
-- Running this earlier breaks report submission from the field app.
--
-- What it does:
--   * public.maintenance_reports: browser roles (anon, authenticated) can no
--     longer INSERT. New reports are written only by maintenance-submit with the
--     service role (service_role bypasses RLS and keeps its grants).
--   * storage bucket `maintenance-reports`: anon/authenticated can no longer
--     INSERT, UPDATE or DELETE objects. Uploads now go through signed upload
--     URLs issued by maintenance-submit (those run as the storage superuser and
--     are not affected by these policies).
--   * Nothing here touches other tables or other buckets, so tofes-merkaz and
--     the task apps are unaffected.
--
-- Policy names of the existing rules are not in the repo. The `drop policy if
-- exists` lines use likely names; the RESTRICTIVE policies below are what
-- actually guarantees the lock, whatever the existing permissive policies are
-- called (restrictive policies are ANDed with every permissive one).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- STEP 0 (read-only) — run this first and keep the output.
-- Shows every policy on the reports table and every storage policy that
-- mentions the bucket, plus the table grants and whether RLS is on.
-- -----------------------------------------------------------------------------
-- select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
-- from pg_policies
-- where (schemaname = 'public' and tablename = 'maintenance_reports')
--    or (schemaname = 'storage' and tablename = 'objects'
--        and (coalesce(qual,'') ilike '%maintenance-reports%'
--             or coalesce(with_check,'') ilike '%maintenance-reports%'))
-- order by schemaname, tablename, policyname;
--
-- select grantee, privilege_type
-- from information_schema.role_table_grants
-- where table_schema = 'public' and table_name = 'maintenance_reports'
-- order by grantee, privilege_type;
--
-- select relname, relrowsecurity from pg_class
-- where oid = 'public.maintenance_reports'::regclass;
--
-- select id, public, file_size_limit, allowed_mime_types
-- from storage.buckets where id = 'maintenance-reports';
-- -----------------------------------------------------------------------------

begin;

-- ---------- 1. reports table ----------
-- Grant level: works whether RLS is on or off.
revoke insert on table public.maintenance_reports from anon, authenticated;

-- Likely names of the old "anyone can insert" policy (harmless if absent).
drop policy if exists "anon insert"                          on public.maintenance_reports;
drop policy if exists "anon_insert"                          on public.maintenance_reports;
drop policy if exists "allow anon insert"                    on public.maintenance_reports;
drop policy if exists "Allow anon insert"                    on public.maintenance_reports;
drop policy if exists "Allow anonymous insert"               on public.maintenance_reports;
drop policy if exists "Enable insert for anon"               on public.maintenance_reports;
drop policy if exists "Enable insert for anon users"         on public.maintenance_reports;
drop policy if exists "Enable insert for all users"          on public.maintenance_reports;
drop policy if exists "Enable insert access for all users"   on public.maintenance_reports;
drop policy if exists "maintenance_reports_insert"           on public.maintenance_reports;
drop policy if exists "maintenance_reports_anon_insert"      on public.maintenance_reports;

-- Belt and braces: if RLS is on, no browser role may insert, whatever other
-- policies say. (Has no effect while RLS is off; the revoke above covers that.)
drop policy if exists maint_reports_no_client_insert on public.maintenance_reports;
create policy maint_reports_no_client_insert
  on public.maintenance_reports
  as restrictive
  for insert
  to anon, authenticated
  with check (false);

-- ---------- 2. storage bucket maintenance-reports ----------
-- Likely names of the old upload policy (harmless if absent).
drop policy if exists "anon upload"                                   on storage.objects;
drop policy if exists "anon insert"                                   on storage.objects;
drop policy if exists "anon_insert"                                   on storage.objects;
drop policy if exists "Allow anon uploads"                            on storage.objects;
drop policy if exists "Allow public uploads"                          on storage.objects;
drop policy if exists "maintenance anon insert"                       on storage.objects;
drop policy if exists "maintenance-reports anon insert"               on storage.objects;
drop policy if exists "maintenance-reports insert"                    on storage.objects;
drop policy if exists "maintenance_reports_upload"                    on storage.objects;
drop policy if exists "Allow uploads to maintenance-reports"          on storage.objects;

-- Restrictive guards scoped to this bucket only: other buckets pass the check,
-- so tofes-merkaz / task-app storage keeps working exactly as before.
drop policy if exists maint_bucket_no_client_insert on storage.objects;
create policy maint_bucket_no_client_insert
  on storage.objects
  as restrictive
  for insert
  to anon, authenticated
  with check (bucket_id <> 'maintenance-reports');

drop policy if exists maint_bucket_no_client_update on storage.objects;
create policy maint_bucket_no_client_update
  on storage.objects
  as restrictive
  for update
  to anon, authenticated
  using (bucket_id <> 'maintenance-reports')
  with check (bucket_id <> 'maintenance-reports');

drop policy if exists maint_bucket_no_client_delete on storage.objects;
create policy maint_bucket_no_client_delete
  on storage.objects
  as restrictive
  for delete
  to anon, authenticated
  using (bucket_id <> 'maintenance-reports');

commit;

-- -----------------------------------------------------------------------------
-- OPTIONAL hardening (not run by default) — review STEP 0 output first.
-- a) Only JPEG photos and the HTML report may be stored in the bucket.
--    Test one edit + one new report afterwards: the report is uploaded as
--    "text/html;charset=utf-8".
-- update storage.buckets
--    set allowed_mime_types = array['image/jpeg','text/html'],
--        file_size_limit   = 15728640   -- 15 MB
--  where id = 'maintenance-reports';
--
-- b) The browser never reads the table directly (list-reports/update-report do,
--    presumably with the service role). If STEP 0 shows anon SELECT/UPDATE/DELETE
--    rights, close them too — but first confirm in the dashboard that the
--    list-reports, update-report and send-report functions use
--    SUPABASE_SERVICE_ROLE_KEY, otherwise the office page stops loading:
-- revoke select, update, delete on table public.maintenance_reports from anon, authenticated;
-- alter table public.maintenance_reports enable row level security;
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- VERIFY (read-only) after applying: expected no rows with INSERT for anon.
-- select grantee, privilege_type from information_schema.role_table_grants
-- where table_schema='public' and table_name='maintenance_reports'
--   and grantee in ('anon','authenticated');
-- select policyname, permissive, roles, cmd from pg_policies
-- where policyname like 'maint\_%';
-- -----------------------------------------------------------------------------

-- ROLLBACK (only if something critical broke):
-- grant insert on table public.maintenance_reports to anon;
-- drop policy if exists maint_reports_no_client_insert on public.maintenance_reports;
-- drop policy if exists maint_bucket_no_client_insert on storage.objects;
-- drop policy if exists maint_bucket_no_client_update on storage.objects;
-- drop policy if exists maint_bucket_no_client_delete on storage.objects;
-- (and re-create any dropped policy from the STEP 0 output)

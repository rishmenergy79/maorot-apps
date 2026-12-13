-- Off Grid reports move from Power Automate to Supabase (2026-12-13).
-- Run once in the SQL editor of project yajug. Safe to run twice.
-- Only the offgrid-proxy Edge Function (service role) reads or writes these.

create table if not exists public.offgrid_reports (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  subject       text,
  project       text,
  report_date   text,
  inspector     text,
  verdict       text,
  file_name     text,
  storage_path  text not null,
  file_type     text,
  sent_by       uuid,
  sent_by_email text,
  mail_status   text,
  mail_error    text
);
create index if not exists offgrid_reports_created_idx on public.offgrid_reports (created_at desc);

alter table public.offgrid_reports enable row level security;
-- No policies: browsers (anon / authenticated) get nothing; the function uses the service role.
revoke all on public.offgrid_reports from anon, authenticated;

-- Private bucket for the report files (PDF, or HTML when the browser could not make a PDF).
insert into storage.buckets (id, name, public, file_size_limit)
values ('offgrid-reports', 'offgrid-reports', false, 52428800)
on conflict (id) do nothing;

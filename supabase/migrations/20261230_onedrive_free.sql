-- Frees space in the storage: the separate photo files of maintenance reports older than 30 days.
-- The reports themselves (report.html, with the photos inside) stay, so no link that was sent changes. The separate photos
-- are read only when the office edits a report; maintenance-submit "restore" brings them back from OneDrive before that.
-- Run by hand: select net.http_post(...onedrive-bridge, {"action":"purge","limit":200}). Nothing runs it by itself.
alter table public.hz_od_files add column if not exists freed_at timestamptz;

create or replace function public.hz_od_purgeable(p_limit int) returns table (name text, item text, hash text, size bigint)
language sql stable security definer set search_path = '' as $$
  select o.name, f.item, f.hash, f.size from storage.objects o join public.hz_od_files f on f.bucket = o.bucket_id and f.name = o.name
   where o.bucket_id = 'maintenance-reports' and o.name ~ '^reports/.+\.jpg$' and o.created_at < now() - interval '30 days' and o.updated_at < now() - interval '30 days'
     and f.copied_at is not null and f.item is not null and f.hash is not null and f.etag = coalesce(o.metadata->>'eTag','') and f.size = (o.metadata->>'size')::bigint
   order by o.created_at, o.name limit least(p_limit, 400)
$$;
create or replace function public.hz_od_freed(p_names text[]) returns int
language sql security definer set search_path = '' as $$
  with x as (update public.hz_od_files f set freed_at = now() where f.bucket = 'maintenance-reports' and f.name = any(p_names)
    and not exists (select 1 from storage.objects o where o.bucket_id = f.bucket and o.name = f.name) returning 1) select count(*)::int from x
$$;
-- what is missing from the storage and is kept in OneDrive
create or replace function public.hz_od_archived(p_names text[]) returns table (name text, item text, hash text, size bigint)
language sql stable security definer set search_path = '' as $$
  select f.name, f.item, f.hash, f.size from public.hz_od_files f where f.bucket = 'maintenance-reports' and f.name = any(p_names) and f.copied_at is not null
    and not exists (select 1 from storage.objects o where o.bucket_id = f.bucket and o.name = f.name)
$$;
revoke all on function public.hz_od_purgeable(int), public.hz_od_freed(text[]), public.hz_od_archived(text[]) from public, anon, authenticated;
grant execute on function public.hz_od_purgeable(int), public.hz_od_freed(text[]), public.hz_od_archived(text[]) to service_role;

-- taom-techni — אפליקציה משותפת: כל משתמשי תאום טכני רואים ועורכים את כל התיאומים.
-- פרויקט yajugfebxmehsiegoutp (משותף עם אפליקציות אחרות), ולכן הגישה לא פתוחה לכל משתמש מחובר,
-- אלא רק למי שברשימה public.tt_members. מנהלים (tt_admins) נחשבים חברים.
-- נוגע רק בטבלאות coordinations, coordination_logs ו-tt_members.

begin;

create table if not exists public.tt_members (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.tt_members enable row level security;
revoke all on table public.tt_members from anon, authenticated;

create or replace function public.tt_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tt_members where user_id = auth.uid())
      or exists (select 1 from public.tt_admins  where user_id = auth.uid());
$$;
revoke all on function public.tt_is_member() from public, anon;
grant execute on function public.tt_is_member() to authenticated;

-- חברים ראשונים: כל מי שכבר עבד באפליקציה (יש לו תיאום או פעולה ביומן) וכל המנהלים
insert into public.tt_members (user_id)
  select distinct user_id from public.coordinations where user_id is not null
  union select distinct user_id from public.coordination_logs where user_id is not null
  union select user_id from public.tt_admins
  union select id from auth.users where lower(email) in ('project@menergy.co.il', 'pv@menergy.co.il')
on conflict do nothing;

-- הרשאות חדשות לתיאומים: כל חבר רואה, עורך ומוחק הכול; יצירה נרשמת על שם היוצר
drop policy if exists tt_coord_select on public.coordinations;
drop policy if exists tt_coord_update on public.coordinations;
drop policy if exists tt_coord_delete on public.coordinations;
drop policy if exists tt_coord_insert on public.coordinations;

create policy tt_coord_select on public.coordinations for select to authenticated
  using ((select public.tt_is_member()));
create policy tt_coord_insert on public.coordinations for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.tt_is_member()));
create policy tt_coord_update on public.coordinations for update to authenticated
  using ((select public.tt_is_member())) with check ((select public.tt_is_member()));
create policy tt_coord_delete on public.coordinations for delete to authenticated
  using ((select public.tt_is_member()));

-- יומן הפעולות: כל חבר יכול לרשום פעולה (הקריאה נשארת למנהלים בלבד)
drop policy if exists tt_logs_insert on public.coordination_logs;
create policy tt_logs_insert on public.coordination_logs for insert to authenticated
  with check (user_id = (select auth.uid()));

commit;

-- בדיקה: מי ברשימה
select m.user_id, u.email from public.tt_members m join auth.users u on u.id = m.user_id order by u.email;

-- הוספת משתמש חדש לאפליקציה בעתיד:
-- insert into public.tt_members (user_id) select id from auth.users where email = '<מייל>' on conflict do nothing;

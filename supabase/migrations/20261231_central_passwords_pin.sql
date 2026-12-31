-- Numeric code in front of the central password reset page. Project: yajugfebxmehsiegoutp.
-- The code is an extra layer: the owner's sign-in is still required after it.
-- The first code is NOT here (public repo). It is seeded once in the SQL editor:
--   insert into public.cp_pin(hash) values (extensions.crypt('<code>', extensions.gen_salt('bf',10)));
-- Forgotten code: delete from public.cp_pin where one; and seed a new first code the same way.
begin;
create table if not exists public.cp_pin (
  one boolean primary key default true check (one),
  hash text not null, initial boolean not null default true, set_at timestamptz not null default now()
);
create table if not exists public.cp_pin_tokens (hash text primary key, setup boolean not null, expires_at timestamptz not null);
create table if not exists public.cp_pin_tries (ip text not null, at timestamptz not null default now());
alter table public.cp_pin enable row level security;
alter table public.cp_pin_tokens enable row level security;
alter table public.cp_pin_tries enable row level security;
revoke all on public.cp_pin, public.cp_pin_tokens, public.cp_pin_tries from public, anon, authenticated;

create or replace function public.cp_pin_token(p_setup boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from public.cp_pin_tokens where expires_at < now();
  insert into public.cp_pin_tokens values (encode(extensions.digest(t, 'sha256'), 'hex'), p_setup,
    now() + case when p_setup then interval '10 minutes' else interval '40 minutes' end);
  return t;
end $$;

-- 5 tries per address and 60 in total, per 15 minutes. The try is written before the check,
-- under a lock, so parallel calls cannot pass the limit.
create or replace function public.cp_pin_check(p_pin text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.cp_pin;
begin
  perform pg_advisory_xact_lock(20261231);
  delete from public.cp_pin_tries where at < now() - interval '15 minutes';
  if (select count(*) from public.cp_pin_tries where ip = p_ip) >= 5
     or (select count(*) from public.cp_pin_tries) >= 60 then return '{"error":"pin_locked"}'; end if;
  insert into public.cp_pin_tries(ip) values (p_ip);
  select * into c from public.cp_pin;
  if c.hash is null or extensions.crypt(coalesce(p_pin,''), c.hash) <> c.hash then return '{"error":"pin_wrong"}'; end if;
  delete from public.cp_pin_tries where ip = p_ip;
  return jsonb_build_object('ok', true, 'setup', c.initial, 'pin', public.cp_pin_token(c.initial));
end $$;

create or replace function public.cp_pin_set(p_token text, p_new text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.cp_pin;
begin
  select * into c from public.cp_pin for update;
  if not coalesce(c.initial, false) or not exists (select 1 from public.cp_pin_tokens
      where hash = encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex') and setup and expires_at > now())
    then return '{"error":"pin_expired"}'; end if;
  if coalesce(p_new,'') !~ '^[0-9]{6,12}$' or p_new ~ '^(.)\1*$' or extensions.crypt(p_new, c.hash) = c.hash
    then return '{"error":"pin_weak"}'; end if;
  update public.cp_pin set hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), initial = false, set_at = now() where one;
  delete from public.cp_pin_tokens where expires_at is not null;
  return jsonb_build_object('ok', true, 'pin', public.cp_pin_token(false));
end $$;

create or replace function public.cp_pin_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cp_pin_tokens
    where hash = encode(extensions.digest(coalesce(p_token,''), 'sha256'), 'hex') and not setup and expires_at > now())
$$;
revoke all on function public.cp_pin_token(boolean), public.cp_pin_check(text,text), public.cp_pin_set(text,text), public.cp_pin_ok(text)
  from public, anon, authenticated;
grant execute on function public.cp_pin_check(text,text), public.cp_pin_set(text,text), public.cp_pin_ok(text) to service_role;
commit;

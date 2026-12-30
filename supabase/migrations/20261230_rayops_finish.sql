-- RayOps 2.38: a reported file that has nothing missing is finished also when the change came from the installation board. Safe to run again.
create or replace function public.hz_board_client() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b jsonb;
begin
  b := public.hz_board(new.id, new.data);
  new.data := case when b is null then new.data - 'board' else new.data || jsonb_build_object('board', b) end;
  if coalesce(new.data->>'workRepAt','') <> '' and coalesce(new.data->>'workDoneAt','') = '' and public.hz_full(new.data) then
    new.data := new.data || jsonb_build_object('workDoneAt', (extract(epoch from clock_timestamp()) * 1000)::bigint, 'workDoneByName', new.data->'workRepByName');
  end if;
  return new;
end $$;
revoke all on function public.hz_board_client() from public, anon, authenticated;
update public.hz_docs set version = version + 1, seq = nextval('public.hz_seq') where coll = 'clients' and not deleted
  and coalesce(data->>'workRepAt','') <> '' and coalesce(data->>'workDoneAt','') = '' and public.hz_full(data);

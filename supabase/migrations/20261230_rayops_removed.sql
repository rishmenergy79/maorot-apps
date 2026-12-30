-- RayOps: a file that the office removed does not go to the field. Safe to run again.
do $m$
declare d text := pg_get_functiondef('public.hz_client_visible'::regproc); o text := 'select coalesce(case p_role';
begin
  if position('removedAt' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception 'pattern'; end if;
  execute replace(d, o, $q$select (p_role in ('manager','office','viewer') or coalesce(d->>'removedAt','') = '') and coalesce(case p_role$q$);
  -- the phones are told that these files are gone
  update public.hz_docs set version = version + 1, seq = nextval('public.hz_seq') where coll = 'clients' and not deleted and coalesce(data->>'removedAt','') <> '';
end $m$;

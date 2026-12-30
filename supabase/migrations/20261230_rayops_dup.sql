-- RayOps 2.37: a board line that was joined into another one (dupOf) does not count for the file. Safe to run again.
do $m$
declare d text := pg_get_functiondef('public.hz_board'::regproc); o text := $q$i.coll = 'installs' and not i.deleted and$q$;
begin
  if position('dupOf' in d) = 0 then
    if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception 'pattern'; end if;
    execute replace(d, o, o || $q$ coalesce(i.data->>'dupOf','') = '' and$q$);
  end if;
  update public.hz_docs x set version = version + 1, seq = nextval('public.hz_seq') where coll = 'clients' and not deleted and public.hz_board(id, data) is distinct from data->'board';
end $m$;

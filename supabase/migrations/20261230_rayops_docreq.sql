-- RayOps 2.32: a request of the office for documents opens the order to Hagai, and stays open until all that was asked is issued. Safe to run again.
create or replace function public.hz_docs_linked(p_client text, d jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select 'חגי' in (public.hz_norm(d->>'contractor'), public.hz_norm(d->>'measurer'))
    or (jsonb_typeof(d->'docReq') = 'object' and coalesce(d#>>'{docReq,at}','') <> '' and coalesce(d#>>'{docReq,off}','') = '') -- only the office writes docReq
    or exists (
    select 1 from public.hz_docs i where i.coll = 'installs' and not i.deleted and public.hz_norm(i.data->>'installer') = 'חגי'
      and (i.data->>'clientId' = p_client or (coalesce(i.data->>'clientId','') = '' and coalesce(d->>'soNumber','') <> '' and d->>'soNumber' in (i.data->>'soNumber', i.data->>'priSo', i.data->>'priNotesSo'))))
$$;
revoke all on function public.hz_docs_linked(text, jsonb) from public, anon, authenticated;
-- everything that was asked was issued since the request (a request without a list of kinds: any document)
create or replace function public.hz_docreq_done(p_req jsonb, p_docs jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_req->'kinds') = 'array' then not exists (select 1 from jsonb_array_elements_text(p_req->'kinds') k
    where not exists (select 1 from jsonb_array_elements(p_docs) x where x->>'kind' = k and (x->>'at')::numeric >= (p_req->>'at')::numeric)) else true end
$$;
revoke all on function public.hz_docreq_done(jsonb, jsonb) from public, anon, authenticated;
do $m$
declare
  x text[][] := array[
    ['hz_docs_issued', 'hz_docreq_done', $a$case when jsonb_typeof(cur.data->'docReq') = 'object' then$a$, $b$case when jsonb_typeof(cur.data->'docReq') = 'object' and coalesce(cur.data#>>'{docReq,doneAt}','') = ''
          and public.hz_docreq_done(cur.data->'docReq', (case when jsonb_typeof(cur.data->'issuedDocs') = 'array' then cur.data->'issuedDocs' else '[]'::jsonb end) || add) then$b$],
    ['hz_push_events', 'docReq,off', $a$(n#>>'{docReq,at}') is distinct from (o#>>'{docReq,at}') then$a$, $b$(n#>>'{docReq,at}') is distinct from (o#>>'{docReq,at}') and coalesce(n#>>'{docReq,off}','') = '' then$b$]];
  i int; d text;
begin
  for i in 1 .. array_length(x, 1) loop
    d := pg_get_functiondef(('public.' || x[i][1])::regproc);
    if position(x[i][2] in d) > 0 then continue; end if;
    if (length(d) - length(replace(d, x[i][3], ''))) / length(x[i][3]) <> 1 then raise exception 'pattern % in %', i, x[i][1]; end if;
    execute replace(d, x[i][3], x[i][4]);
  end loop;
end $m$;

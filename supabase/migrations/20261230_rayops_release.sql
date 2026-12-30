-- RayOps 2.33: a missing or different field does not stop a report, and does not let the order finish.
-- The same list as compMissing() in app.js. Orders that are already finished are not touched. Safe to run again.
create or replace function public.hz_full(d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(d#>>'{entryForm,submittedAt}','') <> '' and coalesce(d#>>'{preRoof,at}','') <> ''
    and (coalesce(jsonb_path_exists(d, 'lax $.entryForm.panelPhotos[*].id'), false) or coalesce(jsonb_path_exists(d, 'lax $.reportPhotos[*] ? (@.item == "panel").id'), false))
    and (upg or coalesce(d#>>'{entryForm,meterPhoto,id}','') <> '' or coalesce(jsonb_path_exists(d, 'lax $.reportPhotos[*] ? (@.item == "meter").id'), false))
    and (upg or not case when coalesce(d#>>'{entryForm,prodMeter}','') <> '' then d#>>'{entryForm,prodMeter}' = 'כן' else coalesce(d->>'hasProdMeter','') = 'true' end
         or coalesce(d#>>'{entryForm,prodMeterPhoto,id}','') <> '')
    and coalesce(d#>>'{layouts,-1,status}','') = 'approved' and coalesce(d#>>'{layouts,-1,file,id}','') <> ''
    -- the meter on site against the meter of the order: digits only, without leading zeros, and only when both are known
    and (site = '' or ord = '' or site = ord)
    -- a form that was sent with details missing: every check is marked, and the production meter is answered
    and (coalesce(d#>>'{entryForm,partial}','') <> 'true' or (
      not exists (select 1 from unnest(array['leaks','roofDamage','panel','grounding','meter','inverterSpot','cableRoute','access','shading']) k where coalesce(d#>>array['preRoof','items',k],'') = '')
      and (upg or coalesce(d#>>'{entryForm,prodMeter}','') <> '' or coalesce(d->>'hasProdMeter','') <> '')))
    -- a layout that was saved with details missing
    and (coalesce(d#>>'{layouts,-1,partial}','') <> 'true' or (coalesce(d#>>'{layouts,-1,panelType}','') <> '' and coalesce(d#>>'{layouts,-1,panels}','') <> ''))
  from (select coalesce(d->>'upgradeManual', d->>'upgradeAuto', case when d->>'orderType' = 'upgrade' then 'true' else 'false' end) = 'true' upg,
    ltrim(regexp_replace(coalesce(d#>>'{entryForm,siteMeter}',''), '\D', '', 'g'), '0') site,
    ltrim(regexp_replace(coalesce(d->>'meterNumber',''), '\D', '', 'g'), '0') ord) z
$$;
revoke all on function public.hz_full(jsonb) from public, anon, authenticated;

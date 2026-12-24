-- הצבות: אופי הפרויקט (structure) וביתי / מסחרי (siteClass) גם בפאנל השטח.
-- השטח לא רואה את הערות המשרד, ולכן כשאין structure בתיק – נגזר "סוג מבנה" מההערות שנקלטו מפריוריטי.
-- מוסיף לרשימת השדות של hz_field_view בלבד; שום שדה אחר לא משתנה.
do $fv$
declare
  d text := pg_get_functiondef('public.hz_field_view'::regproc);
  a text := $q$'merkazFieldFile','contactName','soNumber')), '{}'::jsonb)$q$;
begin
  if position('''structure''' in d) > 0 then raise notice 'already applied'; return; end if;
  if position(a in d) = 0 then raise exception 'pattern not found'; end if;
  execute replace(d, a, $q$'merkazFieldFile','contactName','soNumber','structure','siteClass')), '{}'::jsonb)
    || case when coalesce(d->>'structure','') = '' and coalesce(d->>'notes','') ~ 'סוג מבנה:[[:space:]]*[^|[:space:]]'
            then jsonb_build_object('structure', btrim(split_part(substring(d->>'notes' from 'סוג מבנה:[[:space:]]*([^|' || chr(10) || ']+)'), '. ', 1)))
            else '{}'::jsonb end$q$);
end $fv$;

-- בדיקה: t1 = {"name":"x","structure":"לול"}, t2 = structure חממה + siteClass מסחרי, t3 = {"name":"x"}
select public.hz_field_view(jsonb_build_object('name','x','notes','פרטים: מסלול ירוק | סוג מבנה: לול | סוג לקוח: y')) t1,
       public.hz_field_view(jsonb_build_object('name','x','structure','חממה','siteClass','מסחרי','notes','סוג מבנה: בית')) t2,
       public.hz_field_view(jsonb_build_object('name','x')) t3;

-- Confirmed StayB Christmas closure, 24–27 December 2026 only. No changes to rent or saved meal choices.
CREATE OR REPLACE FUNCTION public.stayb_meals(pass text, kitchen boolean, service_day date, change_data jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 local_now timestamp:=clock_timestamp() at time zone 'Asia/Kolkata';
 who text; resident public.stayb_roster%rowtype;
 slot integer:=(change_data->>'meal')::integer;
 deadline timestamp:=service_day-1+time '21:00';
 holiday boolean:=service_day between date '2026-12-24' and date '2026-12-27';
begin
 select scope into who from public.stayb_passes where digest=sha256(convert_to(pass,'UTF8')) and expires>now() for share;
 if who is null or kitchen is distinct from (who='kitchen') then raise exception 'Access expired or invalid'; end if;
 if service_day is null or service_day not between local_now::date-(case when kitchen then 7 else 0 end) and local_now::date+6
 then raise exception 'Choose a date in the current range'; end if;
 if change_data is not null and (slot is null or slot not between 0 and 2) then raise exception 'Invalid meal'; end if;
 if not kitchen then
   select * into resident from public.stayb_roster where stay::text=who and included and not exists(select from public.occupancies o
      where o.id=stay and o.extension_no_food and service_day between o.extension_from and o.notice_end_date);
   if not found then raise exception 'Inactive meal plan'; end if;
   if service_day<resident.start_date or service_day>resident.until_day then raise exception 'Outside stay dates'; end if;
   if change_data is not null then
     if holiday then raise exception 'Mess closed for Christmas'; end if;
     if local_now>=deadline then raise exception 'Meal changes closed'; end if;
     insert into public.stayb_choices values(resident.stay,service_day,slot,change_data->>'choice')
     on conflict(stay,day,meal) do update set choice=excluded.choice;
   end if;
   return jsonb_build_object('name',resident.name,'closed',holiday,'meals',(select jsonb_agg(jsonb_build_object('choice',coalesce(c.choice,'eat'),'open',not holiday and local_now<deadline) order by i)
   from generate_series(0,2) i left join public.stayb_choices c on c.day=service_day and c.stay=resident.stay and c.meal=i));
 end if;
 if change_data is not null then
   if holiday then raise exception 'Mess closed for Christmas'; end if;
   if service_day>local_now::date then raise exception 'Cannot log future service'; end if;
   insert into public.stayb_service values(service_day,slot,(change_data->>'prepared')::int,(change_data->>'served')::int,
    (change_data->>'packed')::int,(change_data->>'discarded')::int,(change_data->>'shortage')::int)
   on conflict(day,meal) do update set prepared=excluded.prepared,served=excluded.served,packed=excluded.packed,discarded=excluded.discarded,shortage=excluded.shortage;
 end if;
 return jsonb_build_object('closed',holiday,'meals',(select jsonb_agg(jsonb_build_object(
  'open',not holiday and local_now<deadline,'log',(select to_jsonb(s) from public.stayb_service s where day=service_day and meal=i),
  'counts',(select jsonb_build_object('unknown',count(*) filter(where included is null),
  'eat',count(*) filter(where included and coalesce(choice,'eat')='eat'),
  'pack',count(*) filter(where included and choice='pack'),
  'skip',count(*) filter(where included and choice='skip'))
  from public.stayb_roster r left join public.stayb_choices c on r.stay=c.stay and c.day=service_day and c.meal=i
  where not holiday and not exists(select from public.occupancies o where o.id=r.stay and o.extension_no_food
    and service_day between o.extension_from and o.notice_end_date) and r.start_date<=service_day and (r.until_day is null or r.until_day>=service_day))
 ) order by i) from generate_series(0,2) i));
end $function$
;

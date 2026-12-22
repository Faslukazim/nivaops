-- Preview-only SQL. Apply as a registered migration after owner approves the resident access model.
-- The old meal and kitchen tokens never grant access to resident profile information.
create table stayb_admission_private.resident_portal_passes(
 stay uuid primary key references public.occupancies(id) on delete cascade,
 digest bytea not null unique,
 expires timestamptz not null,
 issued_at timestamptz not null default now(),
 revoked_at timestamptz
);
alter table stayb_admission_private.resident_portal_passes enable row level security;
revoke all on stayb_admission_private.resident_portal_passes from public, anon, authenticated;

create or replace function public.stayb_resident_home(pass text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare resident jsonb;
begin
 if coalesce(pass,'') !~ '^[a-f0-9]{64}$' then raise exception 'Access expired or invalid';end if;
 select jsonb_build_object('name',r.name,'building',r.building,'room',r.room,'bed',b.bed_number,'joined',r.start_date,'food',r.included)
 into resident
 from stayb_admission_private.resident_portal_passes rp
 join public.stayb_roster r on r.stay=rp.stay
 join public.occupancies o on o.id=r.stay
 join public.beds b on b.id=o.bed_id and b.room_id=o.room_id
 where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now()
 and r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date);
 if resident is null then raise exception 'Access expired or invalid';end if;
 return resident;
end $$;
revoke all on function public.stayb_resident_home(text) from public;
grant execute on function public.stayb_resident_home(text) to anon, authenticated;

create or replace function public.stayb_resident_portal_admin(op text,target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text;
begin
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
 then raise exception 'Manager access required';end if;
 if op='issue' then
   perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id where o.id=target and r.start_date<=(now() at time zone 'Asia/Kolkata')::date for share of o;
   if not found then raise exception 'Assign the resident before issuing portal access';end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into stayb_admission_private.resident_portal_passes(stay,digest,expires,issued_at,revoked_at)
   values(target,sha256(convert_to(secret,'UTF8')),now()+interval '30 days',now(),null)
   on conflict(stay) do update set digest=excluded.digest,expires=excluded.expires,issued_at=excluded.issued_at,revoked_at=null;
 elsif op='revoke' then
   if target is null then raise exception 'Choose a resident';end if;
   update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=target and revoked_at is null;
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 return jsonb_build_object('secret',secret,'rows',coalesce((
   select jsonb_agg(jsonb_build_object('id',r.stay,'name',r.name,'building',r.building,'room',r.room,'expires',rp.expires) order by r.building,r.room,r.name)
   from public.stayb_roster r left join stayb_admission_private.resident_portal_passes rp
   on rp.stay=r.stay and rp.revoked_at is null and rp.expires>now()
   where r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ),'[]'::jsonb));
end $$;
revoke all on function public.stayb_resident_portal_admin(text,uuid) from public,anon;
grant execute on function public.stayb_resident_portal_admin(text,uuid) to authenticated;

-- Actual checkout, not a vacate notice, immediately invalidates both invite types.
-- Undoing a checkout does not revive the previous link; management can issue another.
create or replace function stayb_admission_private.revoke_portal_on_checkout()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=new.id and revoked_at is null;
 delete from public.stayb_passes where scope=new.id::text;
 return new;
end $$;
revoke all on function stayb_admission_private.revoke_portal_on_checkout() from public,anon,authenticated;
create trigger stayb_revoke_portal_on_checkout after update of status on public.occupancies
for each row when (old.status='active' and new.status is distinct from 'active')
execute function stayb_admission_private.revoke_portal_on_checkout();

-- A new resident invite may reach meals, but only if the existing meal plan
-- and per-stay business rules already permit it. Kitchen and old links unchanged.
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
 if who is null and kitchen is false then
   select rp.stay::text into who from stayb_admission_private.resident_portal_passes rp
   join public.stayb_roster r on r.stay=rp.stay
   where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now();
 end if;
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
  'eat',count(*) filter(where included and coalesce(choice,'eat')='eat')+short_counts.eat,
  'short',short_counts.eat,'short_unknown',short_counts.unknown,'short_overdue',short_counts.overdue,
  'pack',count(*) filter(where included and choice='pack'),
  'skip',count(*) filter(where included and choice='skip'))
  from public.stayb_roster r left join public.stayb_choices c on r.stay=c.stay and c.day=service_day and c.meal=i
  where not holiday and not exists(select from public.occupancies o where o.id=r.stay and o.extension_no_food
    and service_day between o.extension_from and o.notice_end_date) and r.start_date<=service_day and (r.until_day is null or r.until_day>=service_day))
 ) order by i) from generate_series(0,2) i
 cross join lateral (
   select
     count(*) filter(where meal_included is true and eligible) eat,
     count(*) filter(where meal_included is null and eligible) unknown,
     count(*) filter(where meal_included is distinct from false and overdue) overdue
   from (
     select coalesce(s.meal_included,case q.details->>'food' when 'with' then true when 'without' then false end) meal_included,
       (s.checked_in_at at time zone 'Asia/Kolkata')<=meal.service_at
         and coalesce(s.checked_out_at at time zone 'Asia/Kolkata',s.expected_checkout)>meal.service_at eligible,
       s.checked_out_at is null and service_day=local_now::date
         and s.expected_checkout<=meal.service_at and s.expected_checkout<=local_now overdue
     from public.stayb_short_stays s
     left join public.stayb_requests q on q.id=s.source_request_id
     cross join lateral (select service_day+case i when 0 then time '08:30' when 1 then time '12:30' else time '20:30' end service_at) meal
     where not holiday and s.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
       and (s.checked_in_at at time zone 'Asia/Kolkata')::date<=service_day
   ) eligible_stays
 ) short_counts));
end $function$;

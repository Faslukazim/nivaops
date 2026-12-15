create table public.stayb_food (
 stay uuid primary key references public.occupancies(id) on delete cascade,
 included boolean not null
);
create table public.stayb_passes (
 scope text primary key,
 digest bytea unique not null,
 expires timestamptz not null
);
create table public.stayb_choices (
 stay uuid references public.occupancies(id) on delete cascade,
 day date, meal int check(meal between 0 and 2),
 choice text not null check(choice in ('skip','eat') or (meal=1 and choice='pack')),
 primary key(stay,day,meal)
);
create table public.stayb_service (
 day date, meal int check(meal between 0 and 2),
 prepared int not null, served int not null, packed int not null, discarded int not null, shortage int not null,
 check(least(prepared,served,packed,discarded,shortage)>=0 and prepared<=500 and shortage<=500
 and served+packed+discarded<=prepared and (packed=0 or meal=1)),
 primary key(day,meal)
);
alter table public.stayb_food enable row level security;
alter table public.stayb_passes enable row level security;
alter table public.stayb_choices enable row level security;
alter table public.stayb_service enable row level security;
revoke all on public.stayb_food,public.stayb_passes,public.stayb_choices,public.stayb_service from public,anon,authenticated;

create view public.stayb_roster with (security_invoker=true) as
select o.id as stay,t.name,r.room_number as room,p.name as building, f.included,
 o.start_date, coalesce(o.end_date,o.notice_end_date) as until_day
from public.occupancies o join public.tenants t on t.id=o.tenant_id
join public.properties p on p.id=o.property_id join public.rooms r on r.id=o.room_id
left join public.stayb_food f on f.stay=o.id
where o.status='active' and t.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
and p.organization_id=t.organization_id and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4');
revoke all on public.stayb_roster from public,anon,authenticated;

create function public.stayb_meal_admin(op text, target text default null, changes jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text;
begin
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
 then raise exception 'Manager access required'; end if;
 if op='plans' then
   insert into public.stayb_food(stay,included)
   select r.stay,x.value::boolean from jsonb_each_text(changes) x join public.stayb_roster r on r.stay::text=x.key
   on conflict(stay) do update set included=excluded.included;
 elsif op='issue' then
   if target is distinct from 'kitchen' and not exists(select from public.stayb_roster where stay::text=target and included)
   then raise exception 'Enable meals for the active resident first'; end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into public.stayb_passes values(target,sha256(convert_to(secret,'UTF8')),now()+interval '30 days')
   on conflict(scope) do update set digest=excluded.digest,expires=excluded.expires;
 elsif op='revoke' then
   delete from public.stayb_passes where scope=target;
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 delete from public.stayb_passes p where p.expires<=now() or (scope<>'kitchen' and not exists(select from public.stayb_roster r where r.stay::text=p.scope and included));
 return jsonb_build_object('secret',secret,'kitchen',(select expires from public.stayb_passes where scope='kitchen'),
 'rows',coalesce((select jsonb_agg(jsonb_build_object('id',stay,'name',name,'room',room,'building',building,'food',included,'expires',expires) order by building,room,name)
 from public.stayb_roster left join public.stayb_passes on scope=stay::text),'[]'::jsonb));
end $$;
revoke all on function public.stayb_meal_admin(text,text,jsonb) from public,anon;
grant execute on function public.stayb_meal_admin(text,text,jsonb) to authenticated;
create function public.stayb_meals(pass text, kitchen boolean, service_day date, change_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 local_now timestamp:=clock_timestamp() at time zone 'Asia/Kolkata';
 who text; resident public.stayb_roster%rowtype;
 slot integer:=(change_data->>'meal')::integer;
 deadline timestamp:=service_day-1+time '21:00';
begin
 select scope into who from public.stayb_passes where digest=sha256(convert_to(pass,'UTF8')) and expires>now() for share;
 if who is null or kitchen is distinct from (who='kitchen') then raise exception 'Access expired or invalid'; end if;
 if service_day is null or service_day not between local_now::date-(case when kitchen then 7 else 0 end) and local_now::date+6
 then raise exception 'Choose a date in the current range'; end if;
 if change_data is not null and (slot is null or slot not between 0 and 2) then raise exception 'Invalid meal'; end if;
 if not kitchen then
   select * into resident from public.stayb_roster where stay::text=who and included;
   if not found then raise exception 'Inactive meal plan'; end if;
   if service_day<resident.start_date or service_day>resident.until_day then raise exception 'Outside stay dates'; end if;
   if change_data is not null then
     if local_now>=deadline then raise exception 'Meal changes closed'; end if;
     insert into public.stayb_choices values(resident.stay,service_day,slot,change_data->>'choice')
     on conflict(stay,day,meal) do update set choice=excluded.choice;
   end if;
   return jsonb_build_object('name',resident.name,'meals',(select jsonb_agg(jsonb_build_object('choice',coalesce(c.choice,'eat'),'open',local_now<deadline) order by i)
   from generate_series(0,2) i left join public.stayb_choices c on c.day=service_day and c.stay=resident.stay and c.meal=i));
 end if;
 if change_data is not null then
   if service_day>local_now::date then raise exception 'Cannot log future service'; end if;
   insert into public.stayb_service values(service_day,slot,(change_data->>'prepared')::int,(change_data->>'served')::int,
    (change_data->>'packed')::int,(change_data->>'discarded')::int,(change_data->>'shortage')::int)
   on conflict(day,meal) do update set prepared=excluded.prepared,served=excluded.served,packed=excluded.packed,discarded=excluded.discarded,shortage=excluded.shortage;
 end if;
 return jsonb_build_object('meals',(select jsonb_agg(jsonb_build_object(
  'open',local_now<deadline,'log',(select to_jsonb(s) from public.stayb_service s where day=service_day and meal=i),
  'counts',(select jsonb_build_object('unknown',count(*) filter(where included is null),
  'eat',count(*) filter(where included and coalesce(choice,'eat')='eat'),
  'pack',count(*) filter(where included and choice='pack'),
  'skip',count(*) filter(where included and choice='skip'))
  from public.stayb_roster r left join public.stayb_choices c on r.stay=c.stay and c.day=service_day and c.meal=i
  where r.start_date<=service_day and (r.until_day is null or r.until_day>=service_day))
 ) order by i) from generate_series(0,2) i));
end $$;
revoke all on function public.stayb_meals(text,boolean,date,jsonb) from public;
grant execute on function public.stayb_meals(text,boolean,date,jsonb) to anon,authenticated;

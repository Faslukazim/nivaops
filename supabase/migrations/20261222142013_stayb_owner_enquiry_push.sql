set local lock_timeout='4s';

-- Device subscriptions and alert state are private, owner-scoped, and never
-- exposed to tenant portals. Existing enquiries form a silent baseline.
create table nivaops_review.stayb_owner_push_devices(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null,
 endpoint text not null unique,
 subscription jsonb not null,
 last_state jsonb not null default '{}',
 last_test_at timestamptz,
 last_status text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table nivaops_review.stayb_owner_push_devices enable row level security;
revoke all on nivaops_review.stayb_owner_push_devices from public,anon,authenticated,service_role;

create function nivaops_review.stayb_owner_push_snapshot()
returns jsonb language sql stable set search_path='' as $$
 with c as (select (now() at time zone 'Asia/Kolkata')::date today), props as (
  select id,name from public.properties where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
   and id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
   and status='active' and not coalesce(is_demo,false)
 ), active as (
  select bed_id,count(*) residents,max(notice_end_date) notice_end_date from public.occupancies where status='active' group by bed_id
 ), candidate as (
  select p.id property_id,p.name property,r.id room_id,
   r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502','47a9cb5d-6730-44c2-a720-98bc0f6d3b39','f79a1f75-e848-46a3-8651-d362a554fecc') ac,
   case when ss.id is not null then ss.expected_checkout::date+1 when a.residents is null then c.today else a.notice_end_date+1 end available_on
  from props p join public.rooms r on r.property_id=p.id join public.beds b on b.room_id=r.id cross join c
   left join active a on a.bed_id=b.id left join public.stayb_short_stays ss on ss.bed_id=b.id and ss.checked_out_at is null
  where r.status='active' and case when b.bed_number ~ '^[0-9]{1,4}$' then b.bed_number::integer between 1 and r.capacity else false end
    and ((b.status='available' and a.residents is null and ss.id is null)
      or (b.status='occupied' and a.residents=1 and ss.id is null and a.notice_end_date>=c.today)
      or (b.status='occupied' and a.residents is null and ss.id is not null))
    and not exists (select 1 from public.bookings k where k.bed_id=b.id and k.status='pending')
 ), matches as (
  select x from jsonb_array_elements(public.stayb_vacancy_followups()) x cross join c
  where x->>'kind'='enquiry' and (x->>'target_date')::date>=c.today
 ), alternatives as (
  select f.id,b.property,count(*) as bed_count,count(distinct b.room_id) rooms,max(b.available_on) estimate
   from public.stayb_followups f join candidate b on b.available_on<=f.target_date and (f.property_id is null or b.property_id=f.property_id)
   and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
   where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and f.kind='enquiry' and f.status in ('waiting','offered')
     and f.beds>1 and not f.split_rooms
   group by f.id,b.property,f.beds having count(*)>=f.beds and count(distinct b.room_id)>1
 ), ranked as (
  select distinct on (id) id,property,estimate from alternatives order by id,estimate,property
 )
 select coalesce(jsonb_object_agg(m.x->>'id',jsonb_build_object(
   'beds',m.x->>'beds','type',m.x->>'room_type','arrival',m.x->>'target_date',
   'kind',coalesce(m.x->>'match_kind',case when a.id is not null then 'alternative' else 'none' end),
   'property',coalesce(m.x->>'match_property',a.property),
   'room',m.x->>'match_room',
   'available',coalesce(m.x->>'match_available_on',a.estimate::text)
  )), '{}'::jsonb)
 from matches m left join ranked a on a.id=(m.x->>'id')::uuid
$$;
revoke all on function nivaops_review.stayb_owner_push_snapshot() from public,anon,authenticated,service_role;

-- VAPID and cron authentication material are generated server-side and
-- encrypted in Vault. No key is present in migration source or client code.
do $$ begin
 if not exists(select 1 from vault.secrets where name='stayb_owner_web_push_cron_v1') then
  perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'stayb_owner_web_push_cron_v1');
 end if;
end $$;

create function public.stayb_owner_push_internal(op text,payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid;
 dev nivaops_review.stayb_owner_push_devices%rowtype;
 current_state jsonb;
 changes jsonb;
 jobs jsonb:='[]';
 keys jsonb;
 ep text;
begin
 if op='config' or op='init' then
   perform pg_advisory_xact_lock(140731998);
   select decrypted_secret::jsonb into keys from vault.decrypted_secrets where name='stayb_owner_web_push_vapid_v1';
   if keys is null and op='init' then
    if coalesce(length(payload->>'publicKey'),0)<>87 or coalesce(length(payload->>'privateKey'),0)<>43 then raise exception 'Invalid key pair'; end if;
    keys:=jsonb_build_object('publicKey',payload->>'publicKey','privateKey',payload->>'privateKey');
    perform vault.create_secret(keys::text,'stayb_owner_web_push_vapid_v1');
   end if;
   return jsonb_build_object('keys',keys);
 elsif op='cron_auth' then
   return jsonb_build_object('ok',exists(select 1 from vault.decrypted_secrets
    where name='stayb_owner_web_push_cron_v1' and decrypted_secret=payload->>'token'));
 elsif op='scan' then
   if not pg_try_advisory_xact_lock(140731999) then return '[]'::jsonb; end if;
   current_state:=nivaops_review.stayb_owner_push_snapshot();
   for dev in select d.* from nivaops_review.stayb_owner_push_devices d
     where exists(select 1 from public.memberships m where m.user_id=d.user_id and m.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and m.role::text='owner')
     for update skip locked
   loop
     select coalesce(jsonb_agg(v || jsonb_build_object('event',case when dev.last_state ? k then 'match' else 'new' end) order by k),'[]'::jsonb)
      into changes
      from jsonb_each(current_state) as e(k,v)
      where not dev.last_state ? k or (v->>'kind'<>'none' and v is distinct from dev.last_state->k
       and (dev.last_state->k->>'kind'='none' or dev.last_state->k->>'kind' is distinct from v->>'kind'
        or dev.last_state->k->>'property' is distinct from v->>'property'
        or dev.last_state->k->>'room' is distinct from v->>'room'
        or coalesce(v->>'available','9999')<coalesce(dev.last_state->k->>'available','9999')));
     -- At-most-once claim, so a lost HTTP response cannot cause repeat pushes.
     if current_state is distinct from dev.last_state then
       update nivaops_review.stayb_owner_push_devices set last_state=current_state,updated_at=now(),last_status=case when jsonb_array_length(changes)>0 then 'attempting' else last_status end where id=dev.id;
     end if;
     if jsonb_array_length(changes)>0 then jobs:=jobs||jsonb_build_array(jsonb_build_object('id',dev.id,'subscription',dev.subscription,'changes',changes)); end if;
   end loop;
   return jobs;
 elsif op='delivery' then
   if payload->>'status' in ('410','404') then
     delete from nivaops_review.stayb_owner_push_devices where id=(payload->>'id')::uuid;
   else
     update nivaops_review.stayb_owner_push_devices set last_status=left(payload->>'status',30),updated_at=now() where id=(payload->>'id')::uuid;
   end if;
   return '{"ok":true}'::jsonb;
 end if;
 actor:=(payload->>'user_id')::uuid;
 if not exists(select 1 from public.memberships where user_id=actor and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text='owner') then raise exception 'Owner required'; end if;
 ep:=payload->>'endpoint';
 if op='register' then
   ep:=payload->'subscription'->>'endpoint';
   if ep is null or length(ep)>2048 or ep not like 'https://%' then raise exception 'Invalid subscription'; end if;
   perform pg_advisory_xact_lock(140732000);
   if not exists(select 1 from nivaops_review.stayb_owner_push_devices where endpoint=ep and user_id=actor) and (select count(*) from nivaops_review.stayb_owner_push_devices where user_id=actor)>=5 then raise exception 'Device limit reached'; end if;
   insert into nivaops_review.stayb_owner_push_devices as d(user_id,endpoint,subscription,last_state,last_status)
    values(actor,ep,payload->'subscription',nivaops_review.stayb_owner_push_snapshot(),'registered')
    on conflict(endpoint) do update set subscription=excluded.subscription,updated_at=now()
     where d.user_id=actor;
   if not found then raise exception 'Subscription already assigned'; end if;
   return '{"ok":true}'::jsonb;
 elsif op='status' then
   select * into dev from nivaops_review.stayb_owner_push_devices where user_id=actor and endpoint=ep;
   return jsonb_build_object('enabled',found,'last_status',dev.last_status);
 elsif op='remove' then
   delete from nivaops_review.stayb_owner_push_devices where user_id=actor and endpoint=ep;
   return '{"ok":true}'::jsonb;
 elsif op='test' then
   update nivaops_review.stayb_owner_push_devices set last_test_at=now(),last_status='attempting'
    where user_id=actor and endpoint=ep and (last_test_at is null or last_test_at<now()-interval '30 seconds') returning * into dev;
   if not found then raise exception 'Enable notifications or wait 30 seconds'; end if;
   return jsonb_build_object('id',dev.id,'subscription',dev.subscription);
 end if;
 raise exception 'Invalid action';
end $$;
revoke all on function public.stayb_owner_push_internal(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.stayb_owner_push_internal(text,jsonb) to service_role;

-- Check cheaply inside Postgres; invoke the Edge Function only when an
-- owner device has a changed enquiry snapshot. No separate phone polling.
create function nivaops_review.stayb_owner_push_tick()
returns void language plpgsql security definer set search_path='' as $$
declare current_state jsonb; token text;
begin
 if not exists(select 1 from nivaops_review.stayb_owner_push_devices d join public.memberships m on m.user_id=d.user_id
  where m.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and m.role::text='owner') then return; end if;
 current_state:=nivaops_review.stayb_owner_push_snapshot();
 if not exists(select 1 from nivaops_review.stayb_owner_push_devices d join public.memberships m on m.user_id=d.user_id
  where m.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and m.role::text='owner' and d.last_state is distinct from current_state) then return; end if;
 select decrypted_secret into token from vault.decrypted_secrets where name='stayb_owner_web_push_cron_v1';
 if token is null then return; end if;
 perform net.http_post(url:='https://drlkmfhpthhkvnljuprm.supabase.co/functions/v1/stayb-owner-push',
  headers:=jsonb_build_object('Content-Type','application/json','X-StayB-Push-Cron',token),body:='{}'::jsonb,timeout_milliseconds:=15000);
end $$;
revoke all on function nivaops_review.stayb_owner_push_tick() from public,anon,authenticated,service_role;
-- Guard against a restored or staging database invoking production.

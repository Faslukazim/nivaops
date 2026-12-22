set local lock_timeout='4s';

create or replace function public.stayb_vacancy_followups()
returns jsonb language sql stable security invoker set search_path='' as $$
with clock as (
  select (now() at time zone 'Asia/Kolkata')::date as today, now() at time zone 'Asia/Kolkata' as local_now
), props as (
  select id,name from public.properties
  where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
    and status='active' and not coalesce(is_demo,false)
), active_stays as (
  select o.bed_id,count(*) as residents,max(o.notice_end_date) as notice_end_date
  from public.occupancies o join public.beds b on b.id=o.bed_id
    join public.rooms r on r.id=b.room_id join props p on p.id=r.property_id
  where o.status='active' group by o.bed_id
), candidates as (
  select distinct b.id as bed_id,r.id as room_id,r.room_number,p.name as property_name,r.property_id,
    r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid) as ac,
    case when ss.id is not null then ss.expected_checkout::date+1 when a.residents is null then c.today else a.notice_end_date+1 end as available_on,
    case when ss.id is not null and ss.expected_checkout<=c.local_now then 'relocate' when ss.id is not null then 'short' when a.residents is not null then 'notice' else 'free' end as vacancy_kind
  from public.rooms r join props p on p.id=r.property_id
    join public.beds b on b.room_id=r.id cross join clock c
    left join active_stays a on a.bed_id=b.id
    left join public.stayb_short_stays ss on ss.bed_id=b.id and ss.checked_out_at is null
  where r.status='active'
    and case when b.bed_number ~ '^[0-9]{1,4}$' then b.bed_number::integer between 1 and r.capacity else false end
    and ((b.status='available' and a.residents is null and ss.id is null)
      or (b.status='occupied' and a.residents=1 and ss.id is null and a.notice_end_date>=c.today)
      or (b.status='occupied' and a.residents is null and ss.id is not null))
    and not exists (select 1 from public.bookings k where k.bed_id=b.id and k.status='pending')
    and not exists (select 1 from public.stayb_short_stays extra where extra.bed_id=b.id and extra.checked_out_at is null and extra.id<>ss.id)
), matches as (
  select f.id,f.contact_name,f.kind,f.room_type,f.beds,f.split_rooms,f.target_date,f.status,f.property_id,f.follow_on,
    coalesce(m.vacancy_kind,a.match_kind) as match_kind,
    coalesce(m.property_id,a.property_id) as match_property_id,coalesce(m.property_name,a.property_name) as match_property,
    case when m.vacancy_kind is not null then case when not f.split_rooms then m.room_number else null end else a.room_number end as match_room,
    coalesce(m.available_on,a.available_on,a.later_on) as match_available_on,
    case when m.vacancy_kind is not null then f.beds else a.on_target end as match_count,
    case when m.vacancy_kind is not null then m.free_count else a.free_count end as match_free_count,
    case when m.vacancy_kind is not null then f.beds else a.total_count end as match_total_count,
    a.later_on as match_later_on,
    a.separate_rooms as match_split,
    f.created_at
  from public.stayb_followups f cross join clock c
  left join public.occupancies current_stay on f.kind='shift' and current_stay.id=f.occupancy_id and current_stay.status='active'
  left join lateral (
    select ranked.available_on,ranked.vacancy_kind,ranked.property_id,ranked.property_name,ranked.room_number,ranked.free_count
    from (
      select case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then c.today else b.available_on end as available_on,
        case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then 'relocate' else b.vacancy_kind end as vacancy_kind,b.property_id,b.property_name,b.room_number,
        row_number() over pool as bed_rank,
        count(*) filter(where b.vacancy_kind='free') over pool as free_count
      from candidates b
      where (b.available_on<=f.target_date or b.vacancy_kind in ('short','relocate'))
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.kind<>'shift' or (current_stay.id is not null and b.room_id<>current_stay.room_id))
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
      window pool as (
        partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
        order by (b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date)),b.available_on,(b.vacancy_kind<>'free'),b.bed_id
        rows between unbounded preceding and current row
      )
    ) ranked
    where ranked.bed_rank=f.beds
    order by (ranked.vacancy_kind='relocate'),ranked.available_on,(ranked.vacancy_kind<>'free'),ranked.property_id,ranked.room_number
    limit 1
  ) m on f.target_date>=c.today
  -- A fallback is an opportunity to discuss, never a reservation. Only include
  -- real free beds or expected checkouts; don't promise relocation or combine buildings.
  left join lateral (
    with eligible as (
      select b.*,g.cohort,
        row_number() over(partition by b.property_id,g.cohort
          order by b.available_on,(b.vacancy_kind<>'free'),b.bed_id) as bed_rank
      from candidates b
      cross join lateral (values (b.room_id),(null::uuid)) g(cohort)
      where b.vacancy_kind in ('free','notice','short')
        and b.available_on<=f.target_date+7
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
    ), groups as (
      select property_id,property_name,cohort,min(room_number) as single_room,
        count(*) filter(where available_on<=f.target_date) as on_target,
        count(*) filter(where vacancy_kind='free' and available_on<=f.target_date) as free_count,
        count(*) as total_count,
        max(available_on) filter(where available_on<=f.target_date) as available_on,
        max(available_on) filter(where available_on>f.target_date) as later_on,
        count(distinct room_id)>1 as separate_rooms
      from eligible where bed_rank<=f.beds
      group by property_id,property_name,cohort
    ), ranked as (
      select *,case when on_target>=f.beds then 'alternative'
        when total_count>=f.beds then 'staged' else 'partial' end match_kind
      from groups where total_count>0
    )
    select property_id,property_name,case when not separate_rooms then single_room end room_number,
      on_target,free_count,total_count,available_on,later_on,separate_rooms,match_kind
    from ranked
    order by (on_target>=f.beds) desc,(on_target>0) desc,(total_count>=f.beds) desc,on_target desc,
      (not separate_rooms) desc,total_count desc,free_count desc,later_on nulls first,
      available_on,property_id,single_room
    limit 1
  ) a on m.vacancy_kind is null and f.kind='enquiry' and f.target_date>=c.today
  where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and f.status in ('waiting','offered')
  order by (coalesce(m.available_on,a.available_on,a.later_on) is null),f.target_date,f.created_at,f.id
  limit 100
)
select coalesce(jsonb_agg(to_jsonb(f)-'created_at'
  order by (f.match_available_on is null),f.target_date,f.created_at,f.id),'[]'::jsonb) from matches f;
$$;
revoke all on function public.stayb_vacancy_followups() from public, anon, authenticated, service_role;
grant execute on function public.stayb_vacancy_followups() to authenticated, service_role;


-- Owner notifications and the visible enquiry queue share one ranking.
create or replace function nivaops_review.stayb_owner_push_snapshot()
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(x->>'id',jsonb_build_object(
   'beds',x->>'beds','type',x->>'room_type','arrival',x->>'target_date',
   'kind',coalesce(x->>'match_kind','none'),
   'property',x->>'match_property','room',x->>'match_room','available',x->>'match_available_on',
   'count',x->>'match_count','free',x->>'match_free_count','total',x->>'match_total_count',
   'later',x->>'match_later_on','split',x->>'match_split'
 )), '{}'::jsonb)
 from jsonb_array_elements(public.stayb_vacancy_followups()) x
 where x->>'kind'='enquiry' and (x->>'target_date')::date >= (now() at time zone 'Asia/Kolkata')::date
$$;
revoke all on function nivaops_review.stayb_owner_push_snapshot() from public,anon,authenticated,service_role;

-- A changed snapshot is not itself a reason to notify (e.g. an option worsened).
create function nivaops_review.stayb_match_improved(old jsonb,new jsonb)
returns boolean language sql immutable set search_path='' as $$
  with rank as (
    select case old->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 else 0 end before,
      case new->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 else 0 end after
  )
  select after>before or (after=before and after>0 and (
    coalesce((new->>'count')::int,0)>coalesce((old->>'count')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'free' is not null and (new->>'free')::int>(old->>'free')::int)
    or coalesce((new->>'total')::int,0)>coalesce((old->>'total')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'available' is not null and new->>'available'<old->>'available')
    or (old->>'later' is not null and new->>'later'<old->>'later')
    or (old->>'split'='true' and new->>'split'='false')
  )) from rank
$$;
revoke all on function nivaops_review.stayb_match_improved(jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function public.stayb_owner_push_internal(op text,payload jsonb default '{}')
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
      where not dev.last_state ? k or (v is distinct from dev.last_state->k and
       nivaops_review.stayb_match_improved(dev.last_state->k,v));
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


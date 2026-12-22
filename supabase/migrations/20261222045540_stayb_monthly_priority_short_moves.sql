-- A temporary guest may remain active without a tracked bed after staff have
-- physically arranged alternate accommodation. Monthly reservations take priority.
alter table public.stayb_short_stays alter column bed_id drop not null;
create table public.stayb_short_stay_moves (
 id uuid primary key default gen_random_uuid(),
 short_stay_id uuid not null references public.stayb_short_stays(id),
 organization_id uuid not null references public.organizations(id),
 from_bed_id uuid references public.beds(id),
 to_bed_id uuid references public.beds(id),
 from_property_id uuid not null references public.properties(id),
 to_property_id uuid not null references public.properties(id),
 moved_at timestamptz not null default now(),
 moved_by uuid not null,
 note text not null
);
alter table public.stayb_short_stay_moves enable row level security;
revoke all on public.stayb_short_stay_moves from public,anon,authenticated;
grant select on public.stayb_short_stay_moves to authenticated;
create policy stayb_short_moves_member_read on public.stayb_short_stay_moves for select to authenticated
 using(public.is_org_owner_or_manager(organization_id));

create function public.stayb_move_short_stay(p_stay uuid,p_expected_bed uuid,p_destination uuid,p_confirmed boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_short_stays%rowtype; dest_prop uuid; dest_org uuid; dest_status text;
declare stayb constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
begin
 if p_confirmed is distinct from true or p_stay is null or p_expected_bed is not distinct from p_destination then
   raise exception 'Choose the new bed or confirm alternate accommodation.' using errcode='22023';end if;
 select * into job from public.stayb_short_stays where id=p_stay;
 if not found or auth.uid() is null or job.organization_id is distinct from stayb
   or public.is_org_owner_or_manager(stayb) is not true then
   raise exception 'StayB manager access required.' using errcode='42501';end if;
 -- Same lock order as checkout and reservations. Lock both physical beds
 -- before validating and locking the live guest row.
 perform id from public.beds where id in(p_expected_bed,p_destination) order by id for update;
 select * into job from public.stayb_short_stays where id=p_stay for update;
 if not found or job.checked_out_at is not null or job.bed_id is distinct from p_expected_bed
 then raise exception 'This short stay changed. Refresh before moving.';end if;
 if p_expected_bed is not null and (not exists(select from public.beds where id=p_expected_bed and status='occupied')
    or exists(select from public.occupancies where bed_id=p_expected_bed and status='active'))
 then raise exception 'Original bed changed. Refresh before moving.';end if;
 dest_prop:=job.property_id;
 if p_destination is not null then
   select p.id,p.organization_id,b.status::text into dest_prop,dest_org,dest_status
   from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
   where b.id=p_destination and r.status='active' and p.status='active';
   if not found or dest_org is distinct from stayb or dest_status not in ('available','reserved')
      or exists(select from public.occupancies where bed_id=p_destination and status='active')
      or exists(select from public.stayb_short_stays where bed_id=p_destination and checked_out_at is null)
   then raise exception 'Replacement bed is occupied or unavailable.';end if;
   if dest_status='available' and exists(select from public.bookings where bed_id=p_destination and status='pending')
      or dest_status='reserved' and (not exists(select from public.bookings where bed_id=p_destination and status='pending')
         or exists(select from public.bookings where bed_id=p_destination and status='pending' and
           (expected_join_date is null or expected_join_date<=job.expected_checkout::date or job.expected_checkout<=now() at time zone 'Asia/Kolkata')))
   then raise exception 'Replacement bed conflicts with another monthly reservation.';end if;
 end if;
 update public.stayb_short_stays set bed_id=p_destination,property_id=dest_prop where id=p_stay;
 if p_expected_bed is not null then
   if exists(select from public.bookings where bed_id=p_expected_bed and status='pending') then
     update public.beds set status='reserved' where id=p_expected_bed;
   else update public.beds set status='available' where id=p_expected_bed;
   end if;
 end if;
 if p_destination is not null then update public.beds set status='occupied' where id=p_destination;end if;
 insert into public.stayb_short_stay_moves(short_stay_id,organization_id,from_bed_id,to_bed_id,from_property_id,to_property_id,moved_by,note)
 values(p_stay,stayb,p_expected_bed,p_destination,job.property_id,dest_prop,auth.uid(),
   case when p_destination is null then 'Alternate physical accommodation confirmed; tracked bed released' else 'Physical transfer confirmed' end);
 return true;
end $$;
revoke all on function public.stayb_move_short_stay(uuid,uuid,uuid,boolean) from public,anon;
grant execute on function public.stayb_move_short_stay(uuid,uuid,uuid,boolean) to authenticated;

-- Overlap is allowed for a reservation, never for actual monthly occupancy.
drop trigger stayb_short_guard_booked_date on public.bookings;
CREATE OR REPLACE FUNCTION public.save_booking_with_advance(p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date, p_name text, p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer, p_expected numeric, p_payment numeric)
 RETURNS public.bookings
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  prior public.bookings%rowtype;
  result public.bookings%rowtype;
  prop uuid;
  org uuid;
  terms jsonb;
begin
  if p_join is null or p_join < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Choose today or a future joining date.';
  end if;
  if nullif(trim(p_name),'') is null or coalesce(p_rent,0)<=0 or coalesce(p_fee,-1)<0
     or coalesce(p_deposit,-1)<0 or coalesce(p_due,0) not between 1 and 28 then
    raise exception 'Check the name, rent, fees and due day.';
  end if;
  select p.id,p.organization_id into prop,org from public.rooms r
    join public.properties p on p.id=r.property_id
    where r.id=p_room and p.status='active' and r.status='active';
  if org is null then raise exception 'Choose an active room.'; end if;
  if p_original_bed is not null then
    select * into prior from public.bookings
      where id=p_id and organization_id=org and status='pending' and bed_id=p_original_bed for update;
    if not found then raise exception 'Booking changed. Refresh and reopen it.'; end if;
  end if;
  if p_expected is distinct from coalesce(prior.advance_amount,0) then
    raise exception 'Advance changed. Refresh and reopen the booking.';
  end if;
  if p_payment is null or p_payment<0 or p_payment<>trunc(p_payment)
     or p_expected+p_payment>p_rent+p_fee+p_deposit then
    raise exception 'Enter a whole rupee payment within the remaining balance.';
  end if;
  perform id from public.beds where id in (p_original_bed,p_bed) order by id for update;
  if not exists (select from public.beds d where d.id=p_bed and d.room_id=p_room and (
      (d.status=case when p_bed=p_original_bed then 'reserved' else 'available' end
       and not exists(select from public.occupancies where bed_id=p_bed and status='active'))
      or (d.status='occupied' and exists(select from public.occupancies o
        where o.bed_id=p_bed and o.property_id=prop and o.status='active' and o.notice_end_date<=p_join))
      or (d.status='occupied' and not exists(select from public.occupancies where bed_id=p_bed and status='active')
        and exists(select from public.stayb_short_stays s where s.bed_id=p_bed and s.property_id=prop and s.checked_out_at is null
          ))))
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id) then
    raise exception 'Bed unavailable. Choose a free bed, a short-stay bed, or a bed on notice with a suitable joining date.';
  end if;
  if p_bed is distinct from p_original_bed then
    update public.beds set status='reserved' where id=p_bed and status='available';
    if not found and not exists(select from public.beds where id=p_bed and status='occupied') then raise exception 'Could not reserve the new bed.'; end if;
    if p_original_bed is not null then
      update public.beds set status='available' where id=p_original_bed and status='reserved';
      if not found and not exists(select from public.beds where id=p_original_bed and status='occupied') then raise exception 'Original bed changed. Refresh and retry.'; end if;
    end if;
  end if;
  terms := jsonb_build_object('monthlyRent',p_rent,'admissionFee',p_fee,'depositAmount',p_deposit,'rentDueDay',p_due);
  if p_original_bed is null then
    insert into public.bookings(id,organization_id,property_id,room_id,bed_id,name,phone,expected_join_date,advance_amount,status,move_in_terms)
    values(p_id,org,prop,p_room,p_bed,trim(p_name),p_phone,p_join,p_payment,'pending',terms) returning * into result;
  else
    update public.bookings set property_id=prop,room_id=p_room,bed_id=p_bed,name=trim(p_name),phone=p_phone,
      advance_amount=p_expected+p_payment,expected_join_date=p_join,move_in_terms=terms where id=prior.id returning * into result;
    if not found then raise exception 'Could not update booking.'; end if;
  end if;
  return result;
end $function$
;


create or replace function public.stayb_short_guard_monthly_bed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (tg_table_name='occupancies' and new.status::text<>'active') or (tg_table_name='bookings' and new.status::text<>'pending') then return new; end if;
 if new.bed_id is null then return new; end if;
 perform 1 from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
  where b.id=new.bed_id and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' for update of b;
 if tg_table_name='occupancies' and found and exists(select from public.stayb_short_stays where bed_id=new.bed_id and checked_out_at is null)
 then raise exception 'Relocate the short-stay guest before monthly check-in.'; end if;
 return new;
end $$;

create or replace function public.stayb_grid_short_checkout(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare job public.stayb_short_stays%rowtype; prior_bed uuid;
begin
 select * into job from public.stayb_short_stays where id=p_id;
 if not found or auth.uid() is null or public.is_org_owner_or_manager(job.organization_id) is not true
    or job.organization_id is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
 then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 prior_bed:=job.bed_id;
 perform 1 from public.beds where id=prior_bed for update;
 select * into job from public.stayb_short_stays where id=p_id for update;
 if job.checked_out_at is not null then return true; end if;
 if prior_bed is distinct from job.bed_id then raise exception 'Short stay moved. Refresh before checkout.'; end if;
 if exists(select from public.occupancies where bed_id=job.bed_id and status='active')
 then raise exception 'Bed has another occupant. Review before checkout.'; end if;
 update public.stayb_short_stays set checked_out_at=now() where id=p_id;
 if job.bed_id is null then return true; end if;
 if exists(select from public.bookings where bed_id=job.bed_id and status='pending') then
   update public.beds set status='reserved' where id=job.bed_id;
 else
   update public.beds set status='available' where id=job.bed_id;
 end if;
 return true;
end $$;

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
  select b.id as bed_id,r.id as room_id,r.room_number,p.name as property_name,r.property_id,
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
), matches as (
  select f.id,f.contact_name,f.kind,f.room_type,f.beds,f.split_rooms,f.target_date,f.status,f.property_id,
    m.vacancy_kind as match_kind, m.property_id as match_property_id,m.property_name as match_property,
    case when not f.split_rooms then m.room_number else null end as match_room,
    m.available_on as match_available_on,
    f.created_at
  from public.stayb_followups f cross join clock c
  left join public.occupancies current_stay on f.kind='shift' and current_stay.id=f.occupancy_id and current_stay.status='active'
  left join lateral (
    select ranked.available_on,ranked.vacancy_kind,ranked.property_id,ranked.property_name,ranked.room_number
    from (
      select case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then c.today else b.available_on end as available_on,
        case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then 'relocate' else b.vacancy_kind end as vacancy_kind,b.property_id,b.property_name,b.room_number,
        row_number() over (
          partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
          order by (b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date)),b.available_on,(b.vacancy_kind<>'free'),b.bed_id
        ) as bed_rank
      from candidates b
      where (b.available_on<=f.target_date or b.vacancy_kind in ('short','relocate'))
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.kind<>'shift' or (current_stay.id is not null and b.room_id<>current_stay.room_id))
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
    ) ranked
    where ranked.bed_rank=f.beds
    order by (ranked.vacancy_kind='relocate'),ranked.available_on,(ranked.vacancy_kind<>'free'),ranked.property_id,ranked.room_number
    limit 1
  ) m on f.target_date>=c.today
  where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and f.status in ('waiting','offered')
  order by (m.available_on is null),f.target_date,f.created_at,f.id
  limit 100
)
select coalesce(jsonb_agg(to_jsonb(f)-'created_at'
  order by (f.match_available_on is null),f.target_date,f.created_at,f.id),'[]'::jsonb) from matches f;
$$;
revoke all on function public.stayb_vacancy_followups() from public, anon, authenticated, service_role;
grant execute on function public.stayb_vacancy_followups() to authenticated, service_role;


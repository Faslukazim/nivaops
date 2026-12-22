-- Read-only matches for the NivaOps enquiry list. A notice is never a confirmed vacancy.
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
    case when ss.id is not null then 'short' when a.residents is not null then 'notice' else 'free' end as vacancy_kind
  from public.rooms r join props p on p.id=r.property_id
    join public.beds b on b.room_id=r.id cross join clock c
    left join active_stays a on a.bed_id=b.id
    left join public.stayb_short_stays ss on ss.bed_id=b.id and ss.checked_out_at is null
  where r.status='active'
    and case when b.bed_number ~ '^[0-9]{1,4}$' then b.bed_number::integer between 1 and r.capacity else false end
    and ((b.status='available' and a.residents is null and ss.id is null)
      or (b.status='occupied' and a.residents=1 and ss.id is null and a.notice_end_date>=c.today)
      or (b.status='occupied' and a.residents is null and ss.id is not null and ss.expected_checkout>c.local_now))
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
      select b.available_on,b.vacancy_kind,b.property_id,b.property_name,b.room_number,
        row_number() over (
          partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
          order by b.available_on,(b.vacancy_kind<>'free'),b.bed_id
        ) as bed_rank
      from candidates b
      where b.available_on<=f.target_date
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.kind<>'shift' or (current_stay.id is not null and b.room_id<>current_stay.room_id))
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
    ) ranked
    where ranked.bed_rank=f.beds
    order by ranked.available_on,(ranked.vacancy_kind<>'free'),ranked.property_id,ranked.room_number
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

-- Record the explicit enquiry -> reservation link; never create a reservation here.
alter table public.stayb_followups add column linked_booking_id uuid references public.bookings(id);
create unique index stayb_followup_linked_booking on public.stayb_followups(linked_booking_id) where linked_booking_id is not null;
grant update(target_date,room_type,beds) on public.stayb_followups to authenticated;

create function public.stayb_link_enquiry_booking() returns trigger
language plpgsql security definer set search_path='' as $$
declare f public.stayb_followups%rowtype;
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare is_ac boolean:=new.room_id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid);
begin
 if new.organization_id is distinct from org then return new;end if;
 if tg_op='UPDATE' then
   if old.status='pending' and new.status='cancelled' then
     -- Keep the completed enquiry and linked cancelled reservation in history.
     update public.stayb_followups set status='closed'
       where linked_booking_id=new.id and status='booked';
   end if;
   return new;
 end if;
 if new.status<>'pending' then return new;end if;
 -- Only the explicitly selected one-bed enquiry uses the booking's stable id.
 select * into f from public.stayb_followups where id=new.id and organization_id=org for update;
 if not found then return new;end if;
 if f.kind<>'enquiry' or f.beds<>1 or f.status not in ('waiting','offered') or f.linked_booking_id is not null
   or public.stay_phone_key(f.phone) is distinct from public.stay_phone_key(new.phone)
   or (f.property_id is not null and f.property_id<>new.property_id)
   or (f.room_type='ac' and not is_ac) or (f.room_type='nonac' and is_ac)
 then raise exception 'This enquiry changed. Reopen it before booking.';end if;
 update public.stayb_followups set status='booked',linked_booking_id=new.id where id=f.id;
 -- Also resolve the older website request if this follow-up was created from it.
 update public.stayb_requests set closed=true where id=f.source_request_id and not closed
   and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
   and coalesce(details->>'flow','') not like 'short_stay%';
 return new;
end $$;
revoke all on function public.stayb_link_enquiry_booking() from public,anon,authenticated;
create trigger stayb_link_enquiry_booking after insert or update of status on public.bookings
 for each row execute function public.stayb_link_enquiry_booking();

-- Tiny scoped summary for collapsed sections; no contacts or ID details.
create function public.stayb_enquiry_inbox_counts() returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'waiting',(select count(*) from public.stayb_followups where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and status in ('waiting','offered')),
 'short',(select count(*) from public.stayb_requests where not closed and details->>'flow' in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5')
 and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')),
 'monthly',(select count(m.id) from public.stayb_monthly_admissions m where m.submitted_at is not null and not exists(select from public.tenants t where t.id=m.id))
 ) where public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is true
$$;
revoke all on function public.stayb_enquiry_inbox_counts() from public,anon;
grant execute on function public.stayb_enquiry_inbox_counts() to authenticated;

-- The pending list is independent of history, so older unassigned submissions aren't buried.
create function public.stayb_monthly_inbox(p_history boolean default false) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(m) order by m.submitted_at desc),'[]'::jsonb)
 from (
  select a.id,a.full_name,a.phone,a.emergency_name,a.emergency_phone,a.submitted_at,a.intake,
    exists(select from public.tenants t where t.id=a.id) as assigned
  from public.stayb_monthly_admissions a
  where a.submitted_at is not null and public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is true
   and exists(select from public.tenants t where t.id=a.id)=coalesce(p_history,false)
  order by a.submitted_at desc limit 100
 ) m
$$;
revoke all on function public.stayb_monthly_inbox(boolean) from public,anon;
grant execute on function public.stayb_monthly_inbox(boolean) to authenticated;

-- Permit a new monthly reservation for a later date without releasing the occupied bed.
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
          and s.expected_checkout>now() at time zone 'Asia/Kolkata' and s.expected_checkout::date<p_join))))
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id) then
    raise exception 'Bed unavailable. Choose a free bed or join after the expected short-stay checkout / move-out date.';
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
 if found and exists(select from public.stayb_short_stays where bed_id=new.bed_id and checked_out_at is null) then
   if tg_table_name='bookings' then
     if exists(select from public.stayb_short_stays s where s.bed_id=new.bed_id and s.checked_out_at is null and
       (s.expected_checkout<=(now() at time zone 'Asia/Kolkata') or new.expected_join_date is null
        or s.expected_checkout::date>=new.expected_join_date))
     then raise exception 'Monthly joining must be after the short-stay checkout date.';end if;
   else raise exception 'Short-stay guest is still checked in. Confirm checkout before allocating this bed.'; end if;
 end if;
 return new;
end $$;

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
        where o.bed_id=p_bed and o.property_id=prop and o.status='active' and o.notice_end_date<=p_join))))
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id) then
    raise exception 'Bed unavailable. Choose a free bed or join on or after the confirmed move-out date.';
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
CREATE OR REPLACE FUNCTION public.cancel_stay_booking(booking uuid, bed uuid, explanation text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 update public.bookings set status='cancelled',correction_reason=explanation
 where id=booking and bed_id=bed and status='pending';
 if not found then raise exception 'Booking changed. Refresh before cancelling.';end if;
 update public.beds set status='available' where id=bed and status='reserved';
 if not found and not exists(select from public.beds where id=bed and status='occupied' for update) then raise exception 'Bed changed. Refresh before cancelling.';end if;
end $function$
;
-- Serialize notice edits with booking allocation. A booked departure may
-- move earlier, but cannot be withdrawn or delayed past the next arrival.
create function public.guard_reserved_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.beds where id=old.bed_id for update;
 if exists(select from public.bookings b where b.bed_id=old.bed_id and b.status='pending'
   and (new.bed_id is distinct from old.bed_id or new.notice_end_date is null or new.notice_end_date>b.expected_join_date))
 then raise exception 'A future booking depends on this bed. Move or cancel that booking first.'; end if;
 return new;
end $$;
revoke all on function public.guard_reserved_notice from public,anon,authenticated;
create trigger guard_reserved_notice before update of notice_end_date,bed_id on public.occupancies
 for each row when (old.status='active' and new.status='active' and
 (old.notice_end_date is distinct from new.notice_end_date or old.bed_id is distinct from new.bed_id))
 execute function public.guard_reserved_notice();

-- Checkout releases an occupied bed. Keep a pending reservation intact.
create function public.reserve_on_departure() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.bookings where bed_id=old.id and status='pending') then
   if exists(select from public.occupancies where bed_id=old.id and status='active')
     then raise exception 'Check out the current tenant first.'; end if;
   new.status:='reserved';
 end if;
 return new;
end $$;
revoke all on function public.reserve_on_departure from public,anon,authenticated;
create trigger reserve_on_departure before update of status on public.beds
 for each row when(old.status='occupied' and new.status='available')
 execute function public.reserve_on_departure();
-- Also validate direct writes from the quick booking form.
create function public.check_booking_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.beds where id=new.bed_id for update;
 if exists(select from public.occupancies o where o.bed_id=new.bed_id and o.status='active'
    and (o.notice_end_date is null or new.expected_join_date is null or new.expected_join_date<o.notice_end_date))
 then raise exception 'Choose a bed with notice and a joining date on or after departure.';end if;
 return new;
end $$;
revoke all on function public.check_booking_notice from public,anon,authenticated;
create trigger check_booking_notice before insert or update of bed_id,expected_join_date,status on public.bookings
 for each row when(new.status='pending') execute function public.check_booking_notice();

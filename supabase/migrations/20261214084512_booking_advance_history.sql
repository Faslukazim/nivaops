alter table public.bookings add column advance_history jsonb not null default '[]';
update public.bookings set advance_history=jsonb_build_array(jsonb_build_object(
  'amount',advance_amount,'recorded_at',created_at,'opening',true)) where advance_amount>0;

-- Also covers the existing Rooms quick booking form. Clients cannot rewrite receipts.
create function public.track_booking_advance() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare previous numeric:=0;
begin
  if tg_op='UPDATE' then
    previous:=coalesce(old.advance_amount,0);
    if current_user='postgres' and new.advance_amount is not distinct from old.advance_amount then
      return new;
    end if;
    new.advance_history:=old.advance_history;
    if old.status<>'pending' and previous<>coalesce(new.advance_amount,0) then
      raise exception 'Booking is closed.';
    end if;
  else
    new.advance_history:='[]';
  end if;
  if coalesce(new.advance_amount,0)<previous then raise exception 'Cannot reduce an advance.'; end if;
  if new.advance_amount>previous then
    new.advance_history:=new.advance_history || jsonb_build_array(jsonb_build_object(
      'recorded_at',now(),'amount',new.advance_amount-previous));
  end if;
  return new;
end $$;
revoke execute on function public.track_booking_advance() from public,anon,authenticated;
create trigger track_booking_advance before insert or update of advance_amount,advance_history
on public.bookings for each row execute function public.track_booking_advance();

-- The deposit and fees are proposed terms only. No payment or occupancy is created here.
create function public.save_booking_with_advance(
 p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date,
 p_name text, p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer,
 p_expected numeric, p_payment numeric
) returns public.bookings language plpgsql security invoker set search_path = pg_catalog,public,pg_temp as $$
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
  if not exists (select from public.beds where id=p_bed and room_id=p_room
      and status=case when p_bed=p_original_bed then 'reserved' else 'available' end)
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id)
    or exists(select from public.occupancies where bed_id in (p_bed,p_original_bed) and status='active') then
    raise exception 'Bed unavailable. Refresh and choose a free bed.';
  end if;
  if p_bed is distinct from p_original_bed then
    update public.beds set status='reserved' where id=p_bed and status='available';
    if not found then raise exception 'Could not reserve the new bed.'; end if;
    if p_original_bed is not null then
      update public.beds set status='available' where id=p_original_bed and status='reserved';
      if not found then raise exception 'Original bed changed. Refresh and retry.'; end if;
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
end $$;
revoke execute on function public.save_booking_with_advance(uuid,uuid,uuid,uuid,date,text,text,numeric,numeric,numeric,integer,numeric,numeric) from public,anon;
grant execute on function public.save_booking_with_advance(uuid,uuid,uuid,uuid,date,text,text,numeric,numeric,numeric,integer,numeric,numeric) to authenticated;

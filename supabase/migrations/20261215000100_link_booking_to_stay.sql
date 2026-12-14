-- A converted booking belongs to one check-in, never to the bed's next resident.
alter table public.occupancies
  add column if not exists booking_id uuid references public.bookings(id) on delete set null,
  add column if not exists booking_advance numeric(10,2) default 0;
create unique index if not exists occupancy_booking_once on public.occupancies(booking_id)
  where booking_id is not null;
drop trigger if exists convert_booking_after_occupancy_insert on public.occupancies;

CREATE OR REPLACE FUNCTION public.admit_tenant(p_request uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_property uuid := (p_input->>'propertyId')::uuid;
  v_room uuid := (p_input->>'roomId')::uuid;
  v_bed uuid := (p_input->>'bedId')::uuid;
  v_booking uuid := (p_input->>'bookingId')::uuid;
  v_advance numeric := 0;
  v_stay uuid;
  v_org uuid;
  v_status text;
  v_result jsonb;
begin
  select organization_id into strict v_org from public.properties where id = v_property;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request::text, 0));
  if not exists (select 1 from public.tenants where id = p_request) then
    select b.status into strict v_status
    from public.beds b join public.rooms r on r.id = b.room_id
    where b.id = v_bed and r.id = v_room and r.property_id = v_property
    for update of b;

    if v_booking is not null then
      update public.bookings
         set status = 'converted'
       where id = v_booking and property_id = v_property and room_id = v_room
         and bed_id = v_bed and status = 'pending' and v_status = 'reserved'
       returning coalesce(advance_amount, 0) into v_advance;
      if not found then raise exception 'Booking changed. Reopen the booking before check-in.'; end if;
    elsif v_status <> 'available' or exists (
      select 1 from public.bookings where bed_id = v_bed and status = 'pending'
    ) then
      raise exception 'This bed is no longer available.';
    end if;

    insert into public.tenants (id, organization_id, property_id, name, phone, join_date, status)
    values (p_request, v_org, v_property, p_input->>'name', p_input->>'phone', (p_input->>'joinDate')::date, 'active');

    insert into public.occupancies (
      booking_id, booking_advance, tenant_id, property_id, room_id, bed_id, monthly_rent, payment_status, payment_date,
      start_date, rent_due_day, status, deposit_amount, deposit_status, admission_fee, move_in_collection
    ) values (
      v_booking, v_advance, p_request, v_property, v_room, v_bed, (p_input->>'monthlyRent')::numeric,
      coalesce(p_input->>'paymentStatus', 'Unpaid'), nullif(p_input->>'paymentDate', '')::date,
      (p_input->>'joinDate')::date, (p_input->>'rentDueDay')::integer, 'active',
      (p_input->>'depositAmount')::numeric,
      case when (p_input->>'depositAmount')::numeric > 0 then 'held' else 'none' end,
      (p_input->>'admissionFee')::numeric, (p_input->>'moveInCollection')::numeric
    ) returning id into v_stay;

    -- Only the new stay's move-in bill, if already created by the occupancy trigger.
    if v_advance > 0 then
      update public.payment_records
         set amount = greatest(0, (p_input->>'monthlyRent')::numeric
           + coalesce((p_input->>'admissionFee')::numeric, 0)
           + coalesce((p_input->>'depositAmount')::numeric, 0) - v_advance)
       where occupancy_id = v_stay and status = 'unpaid'
         and month = left(p_input->>'joinDate', 7);
    end if;

    update public.beds set status = 'occupied' where id = v_bed;
    if not found then raise exception 'Could not update bed availability.'; end if;
  end if;

  select to_jsonb(o) || jsonb_build_object(
    'tenant', to_jsonb(t), 'room', jsonb_build_object('room_number', r.room_number),
    'bed', jsonb_build_object('bed_number', b.bed_number)
  ) into strict v_result
  from public.occupancies o
  join public.tenants t on t.id = o.tenant_id
  join public.rooms r on r.id = o.room_id
  join public.beds b on b.id = o.bed_id
  where t.id = p_request and t.organization_id = v_org
    and o.property_id = v_property and o.bed_id = v_bed and o.status = 'active'
    and o.booking_id is not distinct from v_booking;
  return v_result;
end;
$function$
;

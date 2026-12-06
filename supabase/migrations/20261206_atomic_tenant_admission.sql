create or replace function public.admit_tenant(p_request uuid, p_input jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_property uuid := (p_input->>'propertyId')::uuid;
  v_room uuid := (p_input->>'roomId')::uuid;
  v_bed uuid := (p_input->>'bedId')::uuid;
  v_booking uuid := (p_input->>'bookingId')::uuid;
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

    if v_status <> 'available' and not (
      v_status = 'reserved' and exists (
        select 1 from public.bookings
        where id = v_booking and bed_id = v_bed and property_id = v_property and status = 'pending'
      )
    ) then
      raise exception 'This bed is no longer available.';
    end if;

    insert into public.tenants (id, organization_id, property_id, name, phone, join_date, status)
    values (p_request, v_org, v_property, p_input->>'name', p_input->>'phone', (p_input->>'joinDate')::date, 'active');

    insert into public.occupancies (
      tenant_id, property_id, room_id, bed_id, monthly_rent, payment_status, payment_date,
      start_date, rent_due_day, status, deposit_amount, deposit_status, admission_fee, move_in_collection
    ) values (
      p_request, v_property, v_room, v_bed, (p_input->>'monthlyRent')::numeric,
      coalesce(p_input->>'paymentStatus', 'Unpaid'), nullif(p_input->>'paymentDate', '')::date,
      (p_input->>'joinDate')::date, (p_input->>'rentDueDay')::integer, 'active',
      (p_input->>'depositAmount')::numeric,
      case when (p_input->>'depositAmount')::numeric > 0 then 'held' else 'none' end,
      (p_input->>'admissionFee')::numeric, (p_input->>'moveInCollection')::numeric
    );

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
    and o.property_id = v_property and o.bed_id = v_bed and o.status = 'active';
  return v_result;
end;
$$;

revoke all on function public.admit_tenant(uuid, jsonb) from public, anon;
grant execute on function public.admit_tenant(uuid, jsonb) to authenticated;

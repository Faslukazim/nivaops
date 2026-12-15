-- Move the active stay in place. No checkout, second admission or duplicate bill.
create function public.transfer_tenant_bed(
  p_stay uuid, p_tenant uuid, p_from_bed uuid, p_property uuid, p_room uuid, p_bed uuid
) returns void
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  source_property uuid;
  org uuid;
begin
  if p_from_bed = p_bed then raise exception 'Choose a different bed.'; end if;
  -- Lock both beds in the same order for competing transfers.
  perform id from public.beds where id in (p_from_bed, p_bed) order by id for update;
  select o.property_id, t.organization_id into source_property, org
    from public.occupancies o
    join public.tenants t on t.id=o.tenant_id and t.property_id=o.property_id
    join public.properties p on p.id=o.property_id and p.organization_id=t.organization_id
    join public.rooms r on r.id=o.room_id and r.property_id=p.id
    join public.beds b on b.id=o.bed_id and b.room_id=r.id
   where o.id=p_stay and o.tenant_id=p_tenant and o.bed_id=p_from_bed
     and o.status='active' and t.status='active' and b.status='occupied'
   for update of o,t;
  if not found then raise exception 'The current stay changed. Refresh Rooms.'; end if;

  if not exists (
    select 1 from public.beds b
    join public.rooms r on r.id=b.room_id
    join public.properties p on p.id=r.property_id
    where b.id=p_bed and b.status='available' and r.id=p_room and r.status='active'
      and p.id=p_property and p.status='active' and p.organization_id=org
  ) or exists (select 1 from public.occupancies where bed_id=p_bed and status='active')
    or exists (select 1 from public.bookings where bed_id in (p_from_bed,p_bed) and status='pending')
  then raise exception 'Bed unavailable or reserved. Refresh Rooms and choose another bed.'; end if;

  update public.beds set status='occupied' where id=p_bed and status='available';
  if not found then raise exception 'Destination bed unavailable.'; end if;
  update public.occupancies set property_id=p_property, room_id=p_room, bed_id=p_bed
    where id=p_stay and bed_id=p_from_bed;
  if not found then raise exception 'Could not move the stay.'; end if;
  if source_property <> p_property then
    update public.tenants set property_id=p_property where id=p_tenant and property_id=source_property;
    if not found then raise exception 'Could not update the tenant property.'; end if;
    -- Paid receipts and prior billing periods remain with the original property.
    update public.payment_records set property_id=p_property
      where occupancy_id=p_stay and status='unpaid'
        and month=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM');
  end if;
  update public.beds set status='available' where id=p_from_bed and status='occupied';
  if not found then raise exception 'Could not release the original bed.'; end if;
end;
$$;
revoke all on function public.transfer_tenant_bed(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.transfer_tenant_bed(uuid,uuid,uuid,uuid,uuid,uuid) to authenticated;

-- An approved intake item creates the tenant and occupancy in one transaction.
-- SECURITY INVOKER keeps existing row-level access checks in force.
create table if not exists public.tenant_intake_receipts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  intake_id uuid not null,
  tenant_id uuid not null,
  primary key (organization_id, intake_id)
);
alter table public.tenant_intake_receipts enable row level security;
revoke all on public.tenant_intake_receipts from public, anon, authenticated;
grant select, insert on public.tenant_intake_receipts to authenticated;
create policy tenant_intake_read on public.tenant_intake_receipts for select to authenticated
  using (public.is_org_member(organization_id));
create policy tenant_intake_insert on public.tenant_intake_receipts for insert to authenticated
  with check (
    exists (select 1 from public.memberships where organization_id = tenant_intake_receipts.organization_id
      and user_id = auth.uid() and role in ('owner', 'manager'))
    and exists (select 1 from public.tenants where id = tenant_intake_receipts.tenant_id
      and organization_id = tenant_intake_receipts.organization_id)
  );

create or replace function public.import_sheet_tenant(
  p_org uuid, p_intake uuid, p_name text, p_phone text, p_property text, p_room text,
  p_bed text, p_join date, p_rent numeric, p_deposit numeric
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_property uuid;
  v_room uuid;
  v_bed uuid;
  v_tenant uuid;
  v_bed_status text;
begin
  if not exists (select 1 from public.memberships where organization_id = p_org
      and user_id = auth.uid() and role in ('owner','manager')) then
    raise exception 'Only an owner or manager can import tenants' using errcode = '42501';
  end if;
  if p_intake is null then raise exception 'Intake ID is required'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('nivaops:intake:' || p_org::text || ':' || p_intake::text, 0));
  select tenant_id into v_tenant from public.tenant_intake_receipts
    where organization_id = p_org and intake_id = p_intake;
  if found then return v_tenant; end if;

  if p_name is null or length(btrim(p_name)) not between 1 and 100
     or p_phone is null or p_phone !~ '^91[6-9][0-9]{9}$'
     or p_join is null or p_join > (now() at time zone 'Asia/Kolkata')::date
     or p_rent is null or p_rent <= 0 or p_rent > 9999999999.99 or p_rent <> round(p_rent, 2)
     or p_deposit is null or p_deposit < 0 or p_deposit > 9999999999.99 or p_deposit <> round(p_deposit, 2) then
    raise exception 'Check the name, Indian mobile number, join date, rent and deposit';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('nivaops:intake-phone:' || p_org::text || ':' || p_phone, 0));
  if exists (
    select 1 from public.tenants t join public.occupancies o on o.tenant_id = t.id and o.status = 'active'
    where t.organization_id = p_org and right(regexp_replace(t.phone, '[^0-9]', '', 'g'), 10) = right(p_phone, 10)
  ) then raise exception 'An active tenant already uses this phone number'; end if;

  begin
    select id into strict v_property from public.properties
      where organization_id = p_org and status = 'active' and lower(btrim(name)) = lower(btrim(p_property));
    select id into strict v_room from public.rooms
      where property_id = v_property and status = 'active' and lower(btrim(room_number)) = lower(btrim(p_room));
    select id, status into strict v_bed, v_bed_status from public.beds
      where room_id = v_room and lower(btrim(bed_number)) = lower(btrim(p_bed))
      for update;
  exception
    when no_data_found then raise exception 'Property, room or bed not found. Match the labels in NivaOps';
    when too_many_rows then raise exception 'Property, room or bed label is ambiguous';
  end;
  if v_bed_status <> 'available' or exists(select 1 from public.occupancies where bed_id = v_bed and status = 'active') then
    raise exception 'Bed is not available';
  end if;
  insert into public.tenants (organization_id,property_id,name,phone,join_date,status)
    values (p_org,v_property,btrim(p_name),p_phone,p_join,'active') returning id into v_tenant;
  insert into public.occupancies
    (tenant_id,property_id,room_id,bed_id,monthly_rent,payment_status,start_date,status,rent_due_day,
      deposit_amount,deposit_status,deposit_pre_accounted,admission_fee,move_in_collection)
    values (v_tenant,v_property,v_room,v_bed,p_rent,'Unpaid',p_join,'active',extract(day from p_join)::int,
      p_deposit,case when p_deposit > 0 then 'held' else 'none' end,p_deposit > 0,0,0);
  update public.beds set status = 'occupied' where id = v_bed;
  if not found then raise exception 'Bed status could not be updated'; end if;
  insert into public.tenant_intake_receipts values (p_org,p_intake,v_tenant);
  return v_tenant;
end;
$$;
revoke all on function public.import_sheet_tenant(uuid,uuid,text,text,text,text,text,date,numeric,numeric) from public, anon;
grant execute on function public.import_sheet_tenant(uuid,uuid,text,text,text,text,text,date,numeric,numeric) to authenticated;

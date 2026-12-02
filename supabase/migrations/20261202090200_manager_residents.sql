begin;

create function manager_ops.lock_bed(p_org uuid, p_property uuid, p_bed uuid) returns uuid
language plpgsql set search_path = '' as $$
declare room uuid;
begin
  select r.id into room from public.beds b join public.rooms r on r.id = b.room_id
    join public.properties p on p.id = r.property_id
    where b.id = p_bed and r.property_id = p_property and p.organization_id = p_org
      and p.status = 'active' and r.status = 'active' and b.status not in ('archived','maintenance')
    for update of b;
  if not found then raise exception 'Choose an active bed in this property'; end if;
  return room;
end;
$$;

create function manager_ops.sync_bed(p_bed uuid) returns void
language sql set search_path = '' as $$
  update public.beds set status = case
    when exists (select 1 from public.occupancies where bed_id = p_bed and status = 'active') then 'occupied'
    when exists (select 1 from public.bookings where bed_id = p_bed and status = 'pending') then 'reserved'
    else 'available'
  end where id = p_bed and status not in ('archived','maintenance')
$$;

create function manager_ops.phone(p_value text) returns text
language plpgsql immutable set search_path = '' as $$
declare digits text := regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g');
begin
  if digits ~ '^[6-9][0-9]{9}$' then return '+91' || digits; end if;
  if digits ~ '^91[6-9][0-9]{9}$' then return '+' || digits; end if;
  raise exception 'Enter a valid Indian mobile number';
end;
$$;

create function manager_ops.reserve(p_org uuid, p_key uuid, p_data jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  property uuid := (p_data->>'property_id')::uuid;
  bed uuid := (p_data->>'bed_id')::uuid;
  room uuid := manager_ops.lock_bed(p_org, property, bed);
  joined date := (p_data->>'join_on')::date;
  rent bigint := manager_ops.amount(p_data->>'rent_paise');
  advance bigint := manager_ops.amount(coalesce(p_data->>'advance_paise','0'), false);
  lead public.manager_leads;
  booking uuid;
begin
  if joined is null or joined < manager_ops.today() then raise exception 'Choose an expected move-in date'; end if;
  if advance > rent then raise exception 'Booking advance cannot exceed the agreed rent'; end if;
  if exists (select 1 from public.bookings where bed_id = bed and status = 'pending') then
    raise exception 'This bed has a pending reservation';
  end if;
  if exists (select 1 from public.occupancies where bed_id = bed and status = 'active'
      and (notice_end_date is null or notice_end_date > joined or joined <= manager_ops.today())) then
    raise exception 'An occupied bed can only be reserved for a future date after planned move-out';
  end if;
  if nullif(p_data->>'lead_id','') is not null then
    select * into lead from public.manager_leads where id = (p_data->>'lead_id')::uuid
      and organization_id = p_org and status in ('new','contacted') for update;
    if not found then raise exception 'Choose an open enquiry in this workspace'; end if;
  end if;
  insert into public.bookings (
    organization_id, property_id, room_id, bed_id, name, phone, expected_join_date,
    status, advance_amount, agreed_rent_paise
  ) values (
    p_org, property, room, bed, coalesce(lead.name,manager_ops.required(p_data->>'name','Resident name')),
    coalesce(lead.phone,manager_ops.phone(p_data->>'phone')), joined, 'pending', advance / 100.0, rent
  ) returning id into booking;
  if advance > 0 then
    perform manager_ops.add_posting(p_org, property, p_key, manager_ops.verify_date(p_data->>'received_on'), 'booking_advance',
      p_cash => advance, p_advance => advance, p_booking => booking,
      p_method => manager_ops.required(p_data->>'method','Payment method'),
      p_reference => manager_ops.required(p_data->>'reference','Verification reference'));
  end if;
  if lead.id is not null then update public.manager_leads set status = 'booked', booking_id = booking where id = lead.id; end if;
  perform manager_ops.sync_bed(bed);
  return booking;
end;
$$;

create function manager_ops.cancel_reservation(p_org uuid, p_key uuid, p_data jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  booking public.bookings;
  refund bigint := manager_ops.amount(coalesce(p_data->>'refund_paise','0'), false);
  retained bigint := manager_ops.amount(coalesce(p_data->>'retain_paise','0'), false);
  held bigint;
  refund_on date;
  reason text := manager_ops.required(p_data->>'reason','Cancellation reason');
begin
  select * into booking from public.bookings where id = (p_data->>'booking_id')::uuid and organization_id = p_org;
  if not found then raise exception 'Choose a booking in this workspace'; end if;
  perform manager_ops.lock_bed(p_org, booking.property_id, booking.bed_id);
  select * into booking from public.bookings where id = booking.id for update;
  if booking.status not in ('pending','cancelled') then raise exception 'This booking has already been applied'; end if;
  select coalesce(sum(advance_paise),0) into held from public.manager_postings where booking_id = booking.id;
  if refund + retained > held then raise exception 'Refund or retention exceeds the advance held'; end if;
  if booking.status = 'cancelled' and refund + retained = 0 then raise exception 'Booking already cancelled'; end if;

  if refund > 0 then
    refund_on := manager_ops.verify_date(p_data->>'refund_on');
    if not exists (select 1 from public.manager_postings where booking_id = booking.id and advance_paise > 0 and occurred_on <= refund_on) then
      raise exception 'Refund date cannot precede the verified booking advance';
    end if;
    perform manager_ops.add_posting(p_org, booking.property_id, p_key, refund_on, 'booking_refund',
      p_cash => -refund, p_advance => -refund, p_booking => booking.id, p_note => reason,
      p_method => manager_ops.required(p_data->>'method','Refund method'),
      p_reference => manager_ops.required(p_data->>'reference','Refund reference'));
  end if;
  if retained > 0 then
    perform manager_ops.add_posting(p_org, booking.property_id, p_key, manager_ops.today(), 'advance_retained',
      p_advance => -retained, p_income => retained, p_booking => booking.id, p_note => reason);
  end if;
  update public.bookings set status = 'cancelled' where id = booking.id;
  perform manager_ops.sync_bed(booking.bed_id);
  return booking.id;
end;
$$;

create function manager_ops.admit(p_org uuid, p_key uuid, p_data jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  property uuid := (p_data->>'property_id')::uuid;
  bed uuid := (p_data->>'bed_id')::uuid;
  room uuid := manager_ops.lock_bed(p_org, property, bed);
  joined date := manager_ops.verify_date(p_data->>'join_on');
  paid_on date := manager_ops.verify_date(p_data->>'received_on');
  rent bigint := manager_ops.amount(p_data->>'rent_paise');
  fees bigint := manager_ops.amount(p_data->>'admission_paise', false);
  deposit bigint := manager_ops.amount(p_data->>'deposit_paise', false);
  receipt bigint := manager_ops.amount(p_data->>'amount_paise', false);
  anchor_day integer := (p_data->>'anchor_day')::integer;
  next_date date := (p_data->>'next_due_on')::date;
  method text := manager_ops.required(p_data->>'method','Payment method');
  reference text := manager_ops.required(p_data->>'reference','Verification reference');
  booking public.bookings;
  advance bigint := 0;
  resident uuid;
  stay uuid;
  bill uuid;
begin
  if exists (select 1 from public.occupancies where bed_id = bed and status = 'active') then
    raise exception 'Confirm the previous resident has left before assigning this bed';
  end if;
  if nullif(p_data->>'booking_id','') is not null then
    select * into booking from public.bookings where id = (p_data->>'booking_id')::uuid
      and bed_id = bed and property_id = property and organization_id = p_org and status = 'pending' for update;
    if not found then raise exception 'Choose the matching pending booking'; end if;
    if booking.agreed_rent_paise is not null and rent <> booking.agreed_rent_paise then
      raise exception 'Check-in rent does not match the booking agreement';
    end if;
    select coalesce(sum(advance_paise),0) into advance from public.manager_postings where booking_id = booking.id;
    if booking.advance_amount > 0 and advance = 0 then raise exception 'Verify and import this legacy booking advance first'; end if;
  elsif exists (select 1 from public.bookings where bed_id = bed and status = 'pending') then
    raise exception 'Use the booking attached to this bed to check in';
  end if;
  if advance > rent or receipt <> rent + fees + deposit - advance then
    raise exception 'Verify receipt of the full arrival balance';
  end if;
  if next_date is null or anchor_day is null or anchor_day not between 1 and 31 or next_date <= joined
    or next_date > (joined + interval '2 months')::date or manager_ops.anchor(next_date, anchor_day) <> next_date then
    raise exception 'Confirm the first rent period and next billing date';
  end if;

  insert into public.tenants(organization_id, property_id, name, phone, emergency_contact, employer, join_date, status)
    values(p_org, property, manager_ops.required(p_data->>'name','Resident name'),
      manager_ops.phone(p_data->>'phone'), nullif(btrim(p_data->>'emergency_contact'),''), nullif(btrim(p_data->>'employer'),''),
      joined, 'active') returning id into resident;
  insert into public.occupancies(tenant_id, property_id, room_id, bed_id, start_date, status, monthly_rent, rent_due_day,
      admission_fee, deposit_amount, deposit_status, manager_booking_id, booking_advance, move_in_collection)
    values(resident, property, room, bed, joined, 'active', rent / 100.0, least(anchor_day,28),
      fees / 100.0, deposit / 100.0, case when deposit > 0 then 'held' else 'none' end,
      booking.id, advance / 100.0, (rent + fees + deposit) / 100.0)
    returning id into stay;
  perform manager_ops.register_billing(p_org, stay, anchor_day, next_date);
  bill := manager_ops.add_bill(p_org, property, stay, 'regular', joined, next_date, joined, rent);
  if advance > 0 then
    perform manager_ops.add_posting(p_org, property, p_key, joined, 'advance_applied',
      p_bill => bill, p_stay => stay, p_booking => booking.id, p_applied => advance, p_advance => -advance);
  end if;
  if rent > advance then
    perform manager_ops.add_posting(p_org, property, p_key, paid_on, 'rent_receipt',
      p_cash => rent - advance, p_bill => bill, p_stay => stay, p_applied => rent - advance, p_method => method, p_reference => reference);
  end if;
  if fees > 0 then
    perform manager_ops.add_posting(p_org, property, p_key, paid_on, 'admission',
      p_cash => fees, p_stay => stay, p_income => fees, p_method => method, p_reference => reference);
  end if;
  if deposit > 0 then
    perform manager_ops.add_posting(p_org, property, p_key, paid_on, 'deposit_held',
      p_cash => deposit, p_stay => stay, p_deposit => deposit, p_method => method, p_reference => reference);
  end if;
  if booking.id is not null then update public.bookings set status = 'converted', tenant_id = resident where id = booking.id; end if;
  perform manager_ops.sync_bed(bed);
  return stay;
end;
$$;

create function manager_ops.stay_action(p_org uuid, p_key uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  stay public.occupancies;
  actual date;
  planned date;
  previous_bed uuid;
  new_bed uuid;
  new_room uuid;
  deposit bigint;
  amount bigint;
  note text;
  notice_days integer;
begin
  select o.* into stay from public.occupancies o join public.properties pr on o.property_id = pr.id
    where o.id = (p_data->>'occupancy_id')::uuid and pr.organization_id = p_org;
  if not found then raise exception 'Choose a resident stay in this workspace'; end if;

  previous_bed := stay.bed_id;
  if p_action in ('depart','move_bed') then
    new_bed := case when p_action = 'move_bed' then (p_data->>'bed_id')::uuid else stay.bed_id end;
    if new_bed is null then raise exception 'Choose a destination bed'; end if;
    perform manager_ops.lock_bed(p_org, stay.property_id, least(new_bed, stay.bed_id));
    new_room := manager_ops.lock_bed(p_org, stay.property_id, greatest(new_bed, stay.bed_id));
    if new_bed < stay.bed_id then new_room := manager_ops.lock_bed(p_org, stay.property_id, new_bed); end if;
  end if;
  select * into stay from public.occupancies where id = stay.id for update;
  if p_action in ('depart','move_bed') and stay.bed_id <> previous_bed then
    raise exception 'The resident recently moved. Refresh before continuing';
  end if;
  if p_action = 'deposit_settlement' then
    if stay.status <> 'ended' then raise exception 'Confirm departure before settling the deposit'; end if;
    select coalesce(sum(deposit_paise),0) into deposit from public.manager_postings where occupancy_id = stay.id;
    amount := manager_ops.amount(p_data->>'amount_paise');
    actual := manager_ops.verify_date(p_data->>'settled_on');
    note := manager_ops.required(p_data->>'reason','Deposit decision or exception');
    if amount > deposit or actual < stay.end_date then raise exception 'Check the held liability and actual settlement date'; end if;
    if p_data->>'outcome' = 'return' then
      perform manager_ops.add_posting(p_org, stay.property_id, p_key, actual, 'deposit_returned',
        p_cash => -amount, p_stay => stay.id, p_deposit => -amount, p_note => note,
        p_method => manager_ops.required(p_data->>'method','Refund method'),
        p_reference => manager_ops.required(p_data->>'reference','Refund reference'));
    elsif p_data->>'outcome' = 'retain' then
      perform manager_ops.add_posting(p_org, stay.property_id, p_key, actual, 'deposit_retained',
        p_stay => stay.id, p_deposit => -amount, p_income => amount, p_note => note);
    else raise exception 'Choose return or retention'; end if;
    if amount = deposit then
      update public.occupancies set deposit_status = case when p_data->>'outcome' = 'return' then 'returned' else 'forfeited' end,
        deposit_settled_at = (actual::timestamp at time zone 'Asia/Kolkata') where id = stay.id;
    end if;
    return jsonb_build_object('id', stay.id, 'remaining_paise', deposit - amount);
  end if;

  if stay.status <> 'active' then raise exception 'Choose an active stay'; end if;
  case p_action
    when 'notice' then
      actual := manager_ops.verify_date(p_data->>'given_on');
      planned := (p_data->>'planned_on')::date;
      if planned is null or planned < actual or actual < stay.start_date then raise exception 'Check the notice and planned departure dates'; end if;
      update public.occupancies set notice_given_on = actual, notice_end_date = planned,
        notice_channel = manager_ops.required(p_data->>'channel','Notice channel'), notice_deposit_action = 'later' where id = stay.id;
    when 'clear_notice' then
      update public.occupancies set notice_given_on = null, notice_end_date = null,
        notice_channel = null, notice_deposit_action = null where id = stay.id;
    when 'depart' then
      actual := manager_ops.verify_date(p_data->>'left_on');
      if actual < stay.start_date then raise exception 'Departure cannot be before move-in'; end if;
      perform manager_ops.generate_bills(p_org, stay.property_id, actual - 1);
      update public.manager_rent_bills b set void_reason = 'Unstarted cycle after confirmed departure'
        where occupancy_id = stay.id and starts_on >= actual and void_reason is null
        and not exists (select 1 from public.manager_postings p where p.bill_id = b.id);
      update public.occupancies set status = 'ended', end_date = actual, notice_deposit_action = null where id = stay.id;
      update public.tenants set status = 'archived' where id = stay.tenant_id;
      perform manager_ops.sync_bed(stay.bed_id);
      select ms.notice_days into notice_days from public.manager_settings ms where organization_id = p_org;
      return jsonb_build_object('id', stay.id, 'notice_eligible', coalesce(actual - stay.notice_given_on >= notice_days, false));
    when 'move_bed' then
      if new_bed = stay.bed_id then raise exception 'Choose a different bed'; end if;
      actual := manager_ops.verify_date(p_data->>'moved_on');
      if actual < stay.start_date or exists (select 1 from manager_ops.bed_moves m where m.occupancy_id = stay.id and m.moved_on > actual) then
        raise exception 'Check the date against this stay’s bed history';
      end if;
      if exists (select 1 from public.occupancies where bed_id = new_bed and status = 'active')
        or exists (select 1 from public.bookings where bed_id = new_bed and status = 'pending') then
        raise exception 'Destination bed is occupied or reserved';
      end if;
      update public.occupancies set bed_id = new_bed, room_id = new_room where id = stay.id;
      insert into manager_ops.bed_moves(occupancy_id,request_id,moved_on,from_bed,to_bed,actor)
        values(stay.id,p_key,actual,stay.bed_id,new_bed,auth.uid());
      perform manager_ops.sync_bed(stay.bed_id);
      perform manager_ops.sync_bed(new_bed);
      return jsonb_build_object('id',stay.id,'previous_bed_id',stay.bed_id,'bed_id',new_bed);
    when 'resident_details' then
      update public.tenants set name = manager_ops.required(p_data->>'name','Resident name'),
        phone = manager_ops.phone(p_data->>'phone'), emergency_contact = nullif(btrim(p_data->>'emergency_contact'),''),
        employer = nullif(btrim(p_data->>'employer'),'') where id = stay.tenant_id and organization_id = p_org;
    else raise exception 'Unknown resident action %', p_action;
  end case;
  return jsonb_build_object('id',stay.id);
end;
$$;

-- Explicit booking ID and ledger replace the old bed-based conversion and
-- month-of-insert trigger only for enabled organizations.
create or replace function public.convert_booking_on_occupancy_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' and not exists (
    select 1 from public.properties p join public.manager_settings s on s.organization_id = p.organization_id
      where p.id = new.property_id and s.enabled
  ) then
    update public.bookings set status = 'converted', tenant_id = new.tenant_id, updated_at = now()
      where bed_id = new.bed_id and status = 'pending';
  end if;
  return new;
end;
$$;

create or replace function public.create_payment_record_on_occupancy() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.properties p join public.manager_settings s on s.organization_id = p.organization_id
      where p.id = new.property_id and s.enabled
  ) then
    insert into public.payment_records(property_id, tenant_id, occupancy_id, month, amount, due_day, status)
      values(new.property_id,new.tenant_id,new.id,to_char(current_date,'YYYY-MM'),new.monthly_rent,coalesce(new.rent_due_day,1),'unpaid')
      on conflict (occupancy_id,month) do nothing;
  end if;
  return new;
end;
$$;

commit;

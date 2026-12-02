begin;

create function manager_ops.opening_row(p_org uuid, p_key uuid, p_row jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  property uuid := (p_row->>'property_id')::uuid;
  stay uuid := nullif(p_row->>'occupancy_id','')::uuid;
  booking uuid := nullif(p_row->>'booking_id','')::uuid;
  bed uuid := nullif(p_row->>'bed_id','')::uuid;
  room uuid;
  resident uuid;
  bill uuid;
  joined date;
  effective date := manager_ops.verify_date(p_row->>'as_of');
  reference text := manager_ops.required(p_row->>'reference','Source record reference');
  kind text := p_row->>'kind';
  amount bigint;
begin
  perform manager_ops.require_property(p_org,property);
  if kind = 'stay' then
    if stay is null then
      room := manager_ops.lock_bed(p_org,property,bed);
      if exists (select 1 from public.occupancies where bed_id = bed and status = 'active')
        or exists (select 1 from public.bookings where bed_id = bed and status = 'pending') then
        raise exception 'Opening bed already occupied or reserved';
      end if;
      joined := manager_ops.verify_date(p_row->>'join_on');
      if joined > effective then raise exception 'Join date is after the opening snapshot'; end if;
      insert into public.tenants(organization_id,property_id,name,phone,join_date,status)
        values(p_org,property,manager_ops.required(p_row->>'name','Resident name'),
          manager_ops.phone(p_row->>'phone'),joined,'active') returning id into resident;
      insert into public.occupancies(tenant_id,property_id,room_id,bed_id,start_date,status,monthly_rent,rent_due_day)
        values(resident,property,room,bed,joined,'active',manager_ops.amount(p_row->>'rent_paise') / 100.0,
          least((p_row->>'anchor_day')::integer,28)) returning id into stay;
      perform manager_ops.sync_bed(bed);
    elsif not exists (select 1 from public.occupancies where id = stay and property_id = property) then
      raise exception 'Opening stay does not belong to the selected property';
    end if;
    if (p_row->>'next_due_on')::date < effective then raise exception 'Import earlier unpaid periods as opening rent bills'; end if;
    perform manager_ops.register_billing(p_org,stay,(p_row->>'anchor_day')::integer,(p_row->>'next_due_on')::date);
    update public.manager_billing set opening_reference = reference where occupancy_id = stay;
    if nullif(p_row->>'rent_paise','') is not null then
      update public.occupancies set monthly_rent = manager_ops.amount(p_row->>'rent_paise') / 100.0 where id = stay;
    end if;
    return stay;
  end if;

  amount := manager_ops.amount(p_row->>'amount_paise');
  if kind = 'advance' then
    perform 1 from public.bookings where id = booking and property_id = property and organization_id = p_org and status = 'pending' for update;
    if not found then raise exception 'Opening advance needs a matching pending booking'; end if;
    if exists (select 1 from public.manager_postings where booking_id = booking and advance_paise > 0) then
      raise exception 'This booking already has a recorded advance';
    end if;
    update public.bookings set advance_amount = amount / 100.0, agreed_rent_paise = manager_ops.amount(p_row->>'rent_paise')
      where id = booking;
    return manager_ops.add_posting(p_org,property,p_key,effective,'opening_advance',
      p_booking => booking,p_advance => amount,p_reference => reference);
  end if;

  perform 1 from public.occupancies where id = stay and property_id = property for update;
  if not found then raise exception 'Opening balance needs a matching occupancy'; end if;
  if kind = 'deposit' then
    if exists (select 1 from public.manager_postings where occupancy_id = stay and deposit_paise > 0) then
      raise exception 'This stay already has a deposit receipt or opening liability';
    end if;
    update public.occupancies set deposit_amount = amount / 100.0, deposit_status = 'held' where id = stay;
    return manager_ops.add_posting(p_org,property,p_key,effective,'opening_deposit',
      p_stay => stay,p_deposit => amount,p_reference => reference);
  elsif kind = 'rent' then
    if (p_row->>'due_on')::date >= effective then raise exception 'Opening rent must be due before the opening snapshot'; end if;
    if exists (select 1 from public.manager_billing b where b.occupancy_id = stay and (p_row->>'ends_before')::date > b.next_start) then
      raise exception 'Opening arrears overlap the first new rent cycle';
    end if;
    bill := manager_ops.add_bill(p_org,property,stay,'opening',(p_row->>'starts_on')::date,
      (p_row->>'ends_before')::date,(p_row->>'due_on')::date,amount);
    update public.manager_rent_bills set source_reference = reference where id = bill;
    return bill;
  end if;
  raise exception 'Unknown opening record kind %',kind;
end;
$$;

create function manager_ops.import_opening(p_org uuid, p_key uuid, p_data jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  row_data jsonb;
  result jsonb := '[]'::jsonb;
  imported jsonb := '{}'::jsonb;
  source_key text;
  id uuid;
begin
  if jsonb_typeof(p_data->'rows') is distinct from 'array' or jsonb_array_length(p_data->'rows') not between 1 and 500 then
    raise exception 'Choose a reviewed import with 1 to 500 rows';
  end if;
  if p_data->>'reviewed' is distinct from 'true' then raise exception 'Confirm the source records before importing'; end if;
  for row_data in select value from jsonb_array_elements(p_data->'rows') loop
    source_key := nullif(row_data->>'stay_key','');
    if source_key is not null and row_data->>'kind' <> 'stay' then
      if not imported ? source_key then raise exception 'Place the matching stay row before its balances'; end if;
      row_data := row_data || jsonb_build_object('occupancy_id', imported->>source_key);
    end if;
    id := manager_ops.opening_row(p_org,p_key,row_data);
    if source_key is not null and row_data->>'kind' = 'stay' then
      if imported ? source_key then raise exception 'Duplicate stay key in import'; end if;
      imported := imported || jsonb_build_object(source_key,id);
    end if;
    result := result || jsonb_build_array(id);
  end loop;
  return jsonb_build_object('ids',result,'rows',jsonb_array_length(result));
end;
$$;

create function manager_ops.save_settings(p_org uuid, p_data jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  enabled_now boolean := coalesce((p_data->>'enabled')::boolean,false);
  old_enabled boolean;
  rates jsonb := coalesce(p_data->'rent_defaults','{}'::jsonb);
begin
  select s.enabled into old_enabled from public.manager_settings s where organization_id = p_org;
  if old_enabled and not enabled_now then raise exception 'Manager operations are already enabled and require a reviewed rollback'; end if;
  if enabled_now and not coalesce(old_enabled,false) then
    if p_data->>'reconciled' is distinct from 'true' then raise exception 'Confirm opening balances were reconciled'; end if;
    if exists (select 1 from public.properties p where p.organization_id = p_org and p.is_demo) then
      raise exception 'Clear the sample workspace before reconciling live records';
    end if;
    if exists (
      select 1 from public.occupancies o join public.properties p on p.id = o.property_id
        where p.organization_id = p_org and p.status = 'active' and o.status = 'active'
          and not exists (select 1 from public.manager_billing b where b.occupancy_id = o.id)
    ) then raise exception 'Register billing for every active stay first'; end if;
    if exists (
      select 1 from public.bookings b where b.organization_id = p_org and b.status = 'pending' and b.advance_amount > 0
        and not exists (select 1 from public.manager_postings l where l.booking_id = b.id and l.advance_paise > 0)
    ) then raise exception 'Import existing paid booking advances first'; end if;
    if exists (
      select 1 from public.occupancies o join public.properties p on p.id = o.property_id
        where p.organization_id = p_org and o.deposit_status = 'held' and o.deposit_amount > 0
          and not exists (select 1 from public.manager_postings l where l.occupancy_id = o.id and l.deposit_paise > 0)
    ) then raise exception 'Import existing held deposits first'; end if;
  end if;
  if jsonb_typeof(rates) <> 'object' then raise exception 'Enter valid room rent defaults'; end if;
  perform manager_ops.amount(value) from jsonb_each_text(rates);
  insert into public.manager_settings(organization_id,enabled,advance_percent,admission_paise,deposit_paise,notice_days,rent_defaults)
    values(p_org,enabled_now,(p_data->>'advance_percent')::numeric,
      manager_ops.amount(p_data->>'admission_paise',false),manager_ops.amount(p_data->>'deposit_paise',false),
      (p_data->>'notice_days')::integer,rates)
  on conflict (organization_id) do update set enabled = excluded.enabled, advance_percent = excluded.advance_percent,
    admission_paise = excluded.admission_paise,deposit_paise = excluded.deposit_paise,notice_days = excluded.notice_days,
    rent_defaults = excluded.rent_defaults;
  return jsonb_build_object('enabled',enabled_now);
end;
$$;

create function public.manager_command(p_org uuid,p_key uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  existing manager_ops.commands;
  digest bytea := sha256(convert_to(p_data::text,'UTF8'));
  result jsonb;
begin
  perform manager_ops.require_role(p_org,p_action in ('settings','import_opening'));
  if p_key is null or p_action is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid manager request'; end if;
  -- A workspace lock serializes short commands. Bed and bill locks also guard
  -- the shared occupancy and financial records involved in each transition.
  perform pg_advisory_xact_lock(hashtextextended('manager:' || p_org::text,0));
  select * into existing from manager_ops.commands where organization_id = p_org and request_id = p_key;
  if found then
    if existing.actor <> auth.uid() or existing.action <> p_action or existing.payload_checksum <> digest then
      raise exception 'This request was already used for a different change';
    end if;
    return existing.result;
  end if;
  if p_action not in ('settings','import_opening') and not exists (
    select 1 from public.manager_settings where organization_id = p_org and enabled
  ) then raise exception 'Enable manager operations after reconciliation'; end if;

  case
    when p_action = 'settings' then result := manager_ops.save_settings(p_org,p_data);
    when p_action = 'import_opening' then result := manager_ops.import_opening(p_org,p_key,p_data);
    when p_action = 'generate_rent' then result := jsonb_build_object('created',
      manager_ops.generate_bills(p_org,nullif(p_data->>'property_id','')::uuid,(p_data->>'through')::date));
    when p_action = 'collect_rent' then result := jsonb_build_object('id',manager_ops.collect_rent(p_org,p_key,p_data));
    when p_action = 'correct_rent' then result := jsonb_build_object('id',manager_ops.reverse_rent(p_org,p_key,p_data));
    when p_action = 'rent_refund' then result := jsonb_build_object('id',manager_ops.refund_rent(p_org,p_key,p_data));
    when p_action = 'change_anchor' then result := manager_ops.change_anchor(p_org,p_data);
    when p_action = 'room' then
      perform manager_ops.require_property(p_org,(p_data->>'property_id')::uuid);
      result := public.create_room_with_beds((p_data->>'property_id')::uuid,p_data->>'room_number',(p_data->>'beds')::integer);
    when p_action = 'reserve' then result := jsonb_build_object('id',manager_ops.reserve(p_org,p_key,p_data));
    when p_action = 'cancel_booking' then result := jsonb_build_object('id',manager_ops.cancel_reservation(p_org,p_key,p_data));
    when p_action = 'admit' then result := jsonb_build_object('id',manager_ops.admit(p_org,p_key,p_data));
    when p_action in ('notice','clear_notice','depart','move_bed','resident_details','deposit_settlement') then
      result := manager_ops.stay_action(p_org,p_key,p_action,p_data);
    when p_action in ('supplier_bill','supplier_payment','paid_expense','other_income','owner_draw','loan_principal','finance_cost','transfer') then
      result := jsonb_build_object('id',manager_ops.cash_action(p_org,p_key,p_action,p_data));
    when p_action = 'link_statement' then result := jsonb_build_object('linked',manager_ops.link_statement(p_org,p_data));
    when p_action = 'recurring' then result := jsonb_build_object('id',manager_ops.save_recurring(p_org,p_data));
    when p_action = 'generate_payables' then
      result := jsonb_build_object('created',manager_ops.generate_payables(p_org,(p_data->>'month')::date));
    when p_action = 'lead' then result := jsonb_build_object('id',manager_ops.save_lead(p_org,p_data));
    else raise exception 'Unknown manager action %',p_action;
  end case;
  insert into manager_ops.commands(organization_id,request_id,actor,action,payload_checksum,result)
    values(p_org,p_key,auth.uid(),p_action,digest,result);
  return result;
end;
$$;

create function public.manager_property_enabled(p_property uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.properties p join public.manager_settings s on s.organization_id = p.organization_id
      join public.memberships m on m.organization_id = p.organization_id
      where p.id = p_property and s.enabled and m.user_id = auth.uid()
  )
$$;

create function public.manager_guard_legacy_writes() returns trigger
language plpgsql set search_path = '' as $$
declare old_property uuid; new_property uuid;
begin
  if current_user = 'authenticated' then
    if tg_table_name = 'beds' then
      if tg_op <> 'INSERT' then select property_id into old_property from public.rooms where id = old.room_id; end if;
      if tg_op <> 'DELETE' then select property_id into new_property from public.rooms where id = new.room_id; end if;
    else
      if tg_op <> 'INSERT' then old_property := old.property_id; end if;
      if tg_op <> 'DELETE' then new_property := new.property_id; end if;
    end if;
    if public.manager_property_enabled(old_property) or public.manager_property_enabled(new_property) then
      raise exception 'Use manager operations for this workspace' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

do $$
declare name text;
begin
  foreach name in array array['rooms','beds','occupancies','tenants','bookings','payment_records','expenses'] loop
    execute format('create trigger managed_financial_write before insert or update or delete on public.%I
      for each row execute function public.manager_guard_legacy_writes()',name);
  end loop;
  if to_regclass('storage.objects') is not null and to_regclass('storage.buckets') is not null then
    execute 'update storage.buckets set public = false where id = ''tenant-photos''';
    execute $policy$create policy tenant_photo_org_boundary on storage.objects as restrictive for all to public
      using (bucket_id <> 'tenant-photos' or exists (select 1 from public.memberships m
        where m.user_id = auth.uid() and m.organization_id::text = split_part(name,'/',1) and m.role in ('owner','manager')))
      with check (bucket_id <> 'tenant-photos' or exists (select 1 from public.memberships m
        where m.user_id = auth.uid() and m.organization_id::text = split_part(name,'/',1) and m.role in ('owner','manager')))$policy$;
  end if;
end;
$$;

revoke all on function public.manager_command(uuid,uuid,text,jsonb) from public, anon;
revoke all on function public.manager_property_enabled(uuid) from public, anon;
grant execute on function public.manager_command(uuid,uuid,text,jsonb) to authenticated;
grant execute on function public.manager_property_enabled(uuid) to authenticated;

commit;

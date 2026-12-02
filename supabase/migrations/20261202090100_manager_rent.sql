begin;

create function manager_ops.bill_balance(p_bill uuid)
returns bigint language sql stable set search_path = '' as $$
  select b.charge_paise - coalesce(sum(p.applied_paise + p.adjustment_paise), 0)::bigint
  from public.manager_rent_bills b left join public.manager_postings p on p.bill_id = b.id
  where b.id = p_bill group by b.id
$$;

create function manager_ops.register_billing(p_org uuid, p_stay uuid, p_day integer, p_next date)
returns void language plpgsql set search_path = '' as $$
declare stay record;
begin
  select o.property_id, o.start_date into stay
    from public.occupancies o join public.properties pr on pr.id = o.property_id
    where o.id = p_stay and pr.organization_id = p_org and o.status = 'active' for update of o;
  if not found then raise exception 'Choose an active stay in this workspace'; end if;
  if p_day is null or p_day not between 1 and 31 or p_next is null
    or manager_ops.anchor(p_next, p_day) <> p_next or p_next < stay.start_date then
    raise exception 'Next bill date must match the agreed billing day';
  end if;
  insert into public.manager_billing(occupancy_id, organization_id, property_id, anchor_day, next_start)
    values(p_stay, p_org, stay.property_id, p_day, p_next);
end;
$$;

create function manager_ops.collect_rent(p_org uuid, p_key uuid, p_data jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  bill public.manager_rent_bills;
  balance bigint;
  cash bigint := manager_ops.amount(p_data->>'amount_paise', false);
  reduction bigint := manager_ops.amount(coalesce(p_data->>'deduction_paise','0'), false);
  received date := manager_ops.verify_date(p_data->>'received_on');
  entry uuid;
begin
  select * into bill from public.manager_rent_bills
    where id = (p_data->>'bill_id')::uuid and organization_id = p_org and void_reason is null for update;
  if not found then raise exception 'Choose an outstanding bill in this workspace'; end if;
  balance := manager_ops.bill_balance(bill.id);
  if balance <= 0 then raise exception 'This bill is already settled'; end if;
  if cash + reduction <> balance then raise exception 'Verified rent and the approved deduction must equal the outstanding balance'; end if;

  if reduction > 0 then
    entry := manager_ops.add_posting(p_org, bill.property_id, p_key, received, 'rent_adjustment',
      p_bill => bill.id, p_stay => bill.occupancy_id, p_adjustment => reduction,
      p_note => manager_ops.required(p_data->>'deduction_reason', 'Deduction reason'));
  end if;
  if cash > 0 then
    entry := manager_ops.add_posting(p_org, bill.property_id, p_key, received, 'rent_receipt',
      p_cash => cash, p_bill => bill.id, p_stay => bill.occupancy_id, p_applied => cash,
      p_method => manager_ops.required(p_data->>'method', 'Payment method'),
      p_reference => manager_ops.required(p_data->>'reference', 'Verification reference'));
  end if;
  return entry;
end;
$$;

create function manager_ops.reverse_rent(p_org uuid, p_key uuid, p_data jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  bill public.manager_rent_bills;
  source public.manager_postings;
  corrected_on date := manager_ops.verify_date(p_data->>'corrected_on');
  reason text := manager_ops.required(p_data->>'reason', 'Correction reason');
  source_key uuid;
begin
  select * into bill from public.manager_rent_bills
    where id = (p_data->>'bill_id')::uuid and organization_id = p_org and void_reason is null for update;
  if not found then raise exception 'Choose a bill in this workspace'; end if;
  if exists (select 1 from public.manager_postings where bill_id = bill.id and kind = 'rent_refund') then
    raise exception 'This bill has an approved refund. Reconcile its original receipt before correcting';
  end if;
  select p.request_id into source_key from public.manager_postings p
    where p.bill_id = bill.id and p.kind in ('rent_receipt','rent_adjustment')
      and not exists (select 1 from public.manager_postings reversal where reversal.reverses = p.id)
    order by p.recorded_at desc limit 1;
  if not found then raise exception 'There is no recorded rent payment or deduction to correct'; end if;

  for source in select p.* from public.manager_postings p
    where p.bill_id = bill.id and p.request_id = source_key and p.kind in ('rent_receipt','rent_adjustment')
      and not exists (select 1 from public.manager_postings reversal where reversal.reverses = p.id)
  loop
    if corrected_on < source.occurred_on then raise exception 'Correction date is earlier than the recorded transaction'; end if;
    insert into public.manager_postings (
      organization_id, property_id, request_id, occurred_on, kind, cash_paise, applied_paise,
      adjustment_paise, bill_id, occupancy_id, actor, note, reverses
    ) values (
      p_org, bill.property_id, p_key, corrected_on, 'correction', -source.cash_paise, -source.applied_paise,
      -source.adjustment_paise, bill.id, bill.occupancy_id, auth.uid(), reason, source.id
    );
  end loop;
  return bill.id;
end;
$$;

create function manager_ops.refund_rent(p_org uuid, p_key uuid, p_data jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  bill public.manager_rent_bills;
  departed_on date;
  available bigint;
  amount bigint := manager_ops.amount(p_data->>'amount_paise');
  paid_on date := manager_ops.verify_date(p_data->>'refund_on');
begin
  select * into bill from public.manager_rent_bills where id = (p_data->>'bill_id')::uuid
    and organization_id = p_org and void_reason is null for update;
  if not found then raise exception 'Choose a rent bill in this workspace'; end if;
  select end_date into departed_on from public.occupancies where id = bill.occupancy_id and status = 'ended';
  if departed_on is null or paid_on < departed_on then raise exception 'Confirm the physical departure and check the refund date'; end if;
  select coalesce(sum(case when p.kind = 'rent_refund' then p.cash_paise
    when p.occurred_on <= paid_on then p.applied_paise else 0 end),0)
    into available from public.manager_postings p where p.bill_id = bill.id;
  if manager_ops.bill_balance(bill.id) <> 0 or amount > available then raise exception 'Refund cannot exceed verified rent on a settled bill'; end if;
  return manager_ops.add_posting(p_org,bill.property_id,p_key,paid_on,'rent_refund',
    p_cash => -amount, p_income => -amount, p_bill => bill.id, p_stay => bill.occupancy_id,
    p_method => manager_ops.required(p_data->>'method','Refund method'),
    p_reference => manager_ops.required(p_data->>'reference','Refund reference'),
    p_note => manager_ops.required(p_data->>'reason','Approved rent refund reason'));
end;
$$;

create function manager_ops.anchor_plan(p_org uuid, p_stay uuid, p_from date, p_next date, p_day integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare billing record;
begin
  select b.*, o.monthly_rent into billing from public.manager_billing b join public.occupancies o on o.id = b.occupancy_id
    where b.occupancy_id = p_stay and b.organization_id = p_org and o.status = 'active';
  if not found then raise exception 'Choose a stay with an agreed billing schedule'; end if;
  if p_from is null or p_next is null or p_day is null or p_day not between 1 and 31
    or p_next <= p_from or p_next > (p_from + interval '1 month')::date
    or manager_ops.anchor(p_next, p_day) <> p_next then
    raise exception 'Choose the first new due date, within one month of the old cycle start';
  end if;
  if p_from <> billing.next_start and not exists (
    select 1 from public.manager_rent_bills b where b.occupancy_id = p_stay
      and b.starts_on = p_from and b.kind = 'regular' and b.void_reason is null
  ) then raise exception 'Bridge must start at an existing or next scheduled cycle boundary'; end if;
  if exists (
    select 1 from public.manager_rent_bills b
    where b.occupancy_id = p_stay and b.void_reason is null
      and b.starts_on < p_from and b.ends_before > p_from
  ) then raise exception 'The bridge overlaps previously billed days'; end if;
  if exists (
    select 1 from public.manager_rent_bills b where b.occupancy_id = p_stay and b.void_reason is null
      and b.starts_on >= p_from and b.kind <> 'regular'
  ) then raise exception 'The bridge would replace an opening or previously agreed bridge bill'; end if;
  if exists (
    select 1 from public.manager_rent_bills b join public.manager_postings p on p.bill_id = b.id
    where b.occupancy_id = p_stay and b.void_reason is null and b.starts_on >= p_from
  ) then raise exception 'A later bill already has a recorded payment or adjustment'; end if;
  return jsonb_build_object(
    'bridge_start', p_from, 'new_due_on', p_next, 'days', p_next - p_from, 'anchor_day', p_day,
    'bridge_paise', round(billing.monthly_rent * 100 * (p_next - p_from) / 30)::bigint,
    'regular_paise', round(billing.monthly_rent * 100)::bigint
  );
end;
$$;

create function public.manager_anchor_preview(p_org uuid, p_stay uuid, p_from date, p_next date, p_day integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform manager_ops.require_role(p_org);
  return manager_ops.anchor_plan(p_org, p_stay, p_from, p_next, p_day);
end;
$$;

create function manager_ops.change_anchor(p_org uuid, p_data jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  stay uuid := (p_data->>'occupancy_id')::uuid;
  previous date := (p_data->>'bridge_start')::date;
  next_date date := (p_data->>'new_due_on')::date;
  new_day integer := (p_data->>'anchor_day')::integer;
  reason text := manager_ops.required(p_data->>'reason', 'Reason for the billing change');
  plan jsonb;
  property uuid;
  close_date date;
begin
  select property_id into property from public.manager_billing where occupancy_id = stay and organization_id = p_org for update;
  if not found then raise exception 'Choose a stay with an agreed billing schedule'; end if;
  perform 1 from public.manager_rent_bills where occupancy_id = stay and starts_on >= previous
    and void_reason is null order by starts_on for update;
  plan := manager_ops.anchor_plan(p_org, stay, previous, next_date, new_day);
  if p_data->'preview' is distinct from plan then raise exception 'Review the updated bridge preview before saving'; end if;
  update public.manager_rent_bills set void_reason = reason
    where occupancy_id = stay and starts_on >= previous and void_reason is null;
  perform manager_ops.add_bill(p_org, property, stay, 'bridge', previous, next_date, previous, (plan->>'bridge_paise')::bigint);
  close_date := manager_ops.anchor((next_date + interval '1 month')::date, new_day);
  perform manager_ops.add_bill(p_org, property, stay, 'regular', next_date, close_date, next_date, (plan->>'regular_paise')::bigint);
  update public.manager_billing set anchor_day = new_day, next_start = close_date where occupancy_id = stay;
  return plan;
end;
$$;

create function public.manager_bills(p_org uuid, p_property uuid, p_from date default null, p_until date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform manager_ops.require_role(p_org);
  perform manager_ops.require_property(p_org, p_property);
  return coalesce((
    select jsonb_agg(to_jsonb(b) || jsonb_build_object(
      'tenant_id', t.id, 'name', t.name, 'phone', t.phone, 'room_number', r.room_number, 'bed_number', bd.bed_number,
      'outstanding_paise', x.balance, 'stay_active', o.status = 'active',
      'history', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'date', p.occurred_on,
        'kind', p.kind, 'cash_paise', p.cash_paise, 'applied_paise', p.applied_paise,
        'adjustment_paise', p.adjustment_paise, 'method', p.method, 'reference', p.reference, 'note', p.note)
        order by p.occurred_on, p.recorded_at) from public.manager_postings p where p.bill_id = b.id),'[]'::jsonb),
      'refundable_paise', case when o.status = 'ended' and x.balance = 0 then coalesce((select
        sum(p.applied_paise + case when p.kind = 'rent_refund' then p.cash_paise else 0 end)
        from public.manager_postings p where p.bill_id = b.id),0) else 0 end,
      'correctable', not exists (select 1 from public.manager_postings where bill_id = b.id and kind = 'rent_refund')
        and exists (select 1 from public.manager_postings p where p.bill_id = b.id
        and p.kind in ('rent_receipt', 'rent_adjustment')
        and not exists (select 1 from public.manager_postings undo where undo.reverses = p.id))
    ) order by b.due_on, t.name)
    from public.manager_rent_bills b
      join public.occupancies o on o.id = b.occupancy_id
      join public.tenants t on t.id = o.tenant_id and t.organization_id = p_org
      join public.rooms r on r.id = o.room_id and r.property_id = p_property
      join public.beds bd on bd.id = o.bed_id and bd.room_id = r.id
      cross join lateral (select manager_ops.bill_balance(b.id) as balance) x
    where b.organization_id = p_org and b.property_id = p_property and b.void_reason is null
      and (p_from is null or b.due_on >= p_from) and (p_until is null or b.due_on <= p_until)
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.manager_anchor_preview(uuid,uuid,date,date,integer) from public, anon;
revoke all on function public.manager_bills(uuid,uuid,date,date) from public, anon;
grant execute on function public.manager_anchor_preview(uuid,uuid,date,date,integer) to authenticated;
grant execute on function public.manager_bills(uuid,uuid,date,date) to authenticated;

commit;

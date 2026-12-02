begin;

create function manager_ops.cash_action(p_org uuid, p_key uuid, p_action text, p_data jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  property uuid := nullif(p_data->>'property_id','')::uuid;
  amount bigint := manager_ops.amount(p_data->>'amount_paise');
  category text := nullif(btrim(p_data->>'category'),'');
  proof_reference text := manager_ops.required(p_data->>'reference', 'Transaction or bill reference');
  note text := nullif(btrim(p_data->>'note'),'');
  occurred date;
  next_due date;
  invoice public.manager_payables;
  linked record;
  remaining bigint := amount;
  portion bigint;
  outstanding bigint;
  entry uuid;
begin
  if property is not null then perform manager_ops.require_property(p_org,property); end if;
  if p_action = 'supplier_bill' then
    occurred := manager_ops.verify_date(p_data->>'bill_on');
    next_due := (p_data->>'due_on')::date;
    if next_due is null then raise exception 'Supplier due date is required'; end if;
    insert into public.manager_payables (organization_id, property_id, supplier,category,bill_on,due_on,amount_paise,reference,statement_reference)
      values(p_org,property,manager_ops.required(p_data->>'supplier','Supplier'),manager_ops.required(category,'Category'),
        occurred,next_due,amount,proof_reference,nullif(btrim(p_data->>'statement_reference'),''))
      returning id into entry;
    return entry;
  end if;

  occurred := manager_ops.verify_date(p_data->>'paid_on');
  if p_action = 'supplier_payment' then
    select * into invoice from public.manager_payables where id = (p_data->>'payable_id')::uuid
      and organization_id = p_org for update;
    if not found then raise exception 'Choose a supplier bill in this workspace'; end if;
    if exists (select 1 from public.manager_postings p where p.organization_id = p_org and p.kind = 'supplier_payment'
      and p.occurred_on = occurred and lower(p.reference) = lower(proof_reference)) then
      raise exception 'This supplier payment reference was already recorded for that date';
    end if;
    if coalesce((p_data->>'statement')::boolean,false) then
      if invoice.statement_reference is null then raise exception 'Link the supplier bills to a statement first'; end if;
      for linked in
        select b.id,b.property_id,b.category,b.bill_on,b.amount_paise + coalesce((
          select sum(p.cash_paise) from public.manager_postings p where p.payable_id = b.id),0) as balance
        from public.manager_payables b where b.organization_id = p_org and b.supplier = invoice.supplier
          and b.statement_reference = invoice.statement_reference order by b.bill_on,b.due_on,b.id for update
      loop
        if remaining = 0 then exit; end if;
        if linked.balance <= 0 then continue; end if;
        if occurred < linked.bill_on then raise exception 'Settlement date is earlier than the supplier bill'; end if;
        portion := least(remaining,linked.balance);
        entry := manager_ops.add_posting(p_org,linked.property_id,p_key,occurred,'supplier_payment',
          p_cash => -portion,p_payable => linked.id,p_category => linked.category,
          p_method => manager_ops.required(p_data->>'method','Payment method'),p_reference => proof_reference,p_note => note);
        remaining := remaining - portion;
      end loop;
      if remaining <> 0 then raise exception 'Settlement exceeds the statement balance'; end if;
      return entry;
    end if;
    select invoice.amount_paise + coalesce(sum(p.cash_paise),0) into outstanding
      from public.manager_postings p where p.payable_id = invoice.id;
    if amount > outstanding or occurred < invoice.bill_on then raise exception 'Check the outstanding balance and settlement date'; end if;
    return manager_ops.add_posting(p_org,invoice.property_id,p_key,occurred,'supplier_payment',
      p_cash => -amount, p_payable => invoice.id, p_category => invoice.category,
      p_method => manager_ops.required(p_data->>'method','Payment method'), p_reference => proof_reference, p_note => note);
  end if;

  if p_action = 'transfer' then
    note := manager_ops.required(p_data->>'from_account','Source account') || ' → ' ||
      manager_ops.required(p_data->>'to_account','Destination account');
    if p_data->>'from_account' = p_data->>'to_account' then raise exception 'Choose two different accounts'; end if;
  elsif p_action = 'paid_expense' then
    if category is null or category = 'deposit_refund' then raise exception 'Choose an operating expense category'; end if;
  elsif p_action not in ('owner_draw','loan_principal','finance_cost','other_income') then
    raise exception 'Unknown cash action %',p_action;
  end if;
  return manager_ops.add_posting(p_org,property,p_key,occurred,p_action,
    p_cash => case when p_action = 'transfer' then 0 when p_action = 'other_income' then amount else -amount end,
    p_income => case when p_action = 'other_income' then amount else 0 end,
    p_cost => case when p_action = 'paid_expense' then amount else 0 end,
    p_finance_cost => case when p_action = 'finance_cost' then amount else 0 end,
    p_transfer => case when p_action = 'transfer' then amount else 0 end,
    p_category => category, p_method => manager_ops.required(p_data->>'method','Payment method'),
    p_reference => proof_reference, p_note => note);
end;
$$;

create function manager_ops.link_statement(p_org uuid, p_data jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  ids uuid[];
  found_count integer;
  supplier_count integer;
  label text := manager_ops.required(p_data->>'statement_reference', 'Statement reference');
begin
  select array_agg(distinct value::uuid) into ids from jsonb_array_elements_text(p_data->'bill_ids');
  if coalesce(cardinality(ids),0) = 0 then raise exception 'Select at least one supplier bill'; end if;
  perform 1 from public.manager_payables where organization_id = p_org and id = any(ids) order by id for update;
  select count(*),count(distinct supplier) into found_count,supplier_count from public.manager_payables
    where organization_id = p_org and id = any(ids);
  if found_count <> cardinality(ids) or supplier_count <> 1 then raise exception 'Select bills from one supplier in this workspace'; end if;
  update public.manager_payables set statement_reference = label where organization_id = p_org and id = any(ids);
  return found_count;
end;
$$;

create function manager_ops.save_recurring(p_org uuid,p_data jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  property uuid := nullif(p_data->>'property_id','')::uuid;
  entry uuid := nullif(p_data->>'schedule_id','')::uuid;
  schedule_name text := manager_ops.required(p_data->>'name','Obligation name');
  expense_category text := manager_ops.required(p_data->>'category','Category');
  rent bigint := manager_ops.amount(p_data->>'amount_paise');
  day integer := (p_data->>'due_day')::integer;
begin
  if property is not null then perform manager_ops.require_property(p_org,property); end if;
  if entry is null then
    insert into public.manager_recurring (organization_id,property_id,label,category,due_day,amount_paise)
      values(p_org,property,schedule_name,expense_category,day,rent) returning id into entry;
  else
    update public.manager_recurring set active = coalesce((p_data->>'active')::boolean,true), label = schedule_name,
      category = expense_category, due_day = day, amount_paise = rent, property_id = property
      where organization_id = p_org and id = entry;
    if not found then raise exception 'Choose an obligation in this workspace'; end if;
  end if;
  return entry;
end;
$$;

create function manager_ops.generate_payables(p_org uuid,p_month date) returns integer
language plpgsql set search_path = '' as $$
declare created integer;
begin
  if p_month is null then raise exception 'Choose the obligation month'; end if;
  insert into public.manager_payables (organization_id,property_id,supplier,category,bill_on,due_on,amount_paise,reference,schedule_key)
    select s.organization_id,s.property_id,s.label,s.category,date_trunc('month',p_month)::date,
      manager_ops.anchor(p_month,s.due_day),s.amount_paise,
      to_char(p_month,'YYYY-MM') || ' ' || s.id::text,
      s.id::text || ':' || to_char(p_month,'YYYY-MM')
    from public.manager_recurring s where s.organization_id = p_org and s.active
    on conflict (organization_id,schedule_key) do nothing;
  get diagnostics created = row_count;
  return created;
end;
$$;

create function public.manager_report(p_org uuid,p_property uuid,p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  start_on date := date_trunc('month',p_month)::date;
  end_before date := (date_trunc('month',p_month) + interval '1 month')::date;
  earned_before date := least(end_before, manager_ops.today() + 1);
  earned_rent bigint;
  totals jsonb;
  invoices jsonb;
begin
  perform manager_ops.require_role(p_org);
  if p_property is not null then perform manager_ops.require_property(p_org,p_property); end if;
  if p_month is null then raise exception 'Choose a reporting month'; end if;
  select coalesce(sum(
    round((b.charge_paise - d.adjustments)::numeric * (least(b.ends_before,earned_before) - b.starts_on) / (b.ends_before - b.starts_on))
      - round((b.charge_paise - d.adjustments)::numeric * (greatest(b.starts_on,start_on) - b.starts_on) / (b.ends_before - b.starts_on))
  ),0)::bigint into earned_rent
  from public.manager_rent_bills b cross join lateral (
    select coalesce(sum(p.adjustment_paise),0) as adjustments from public.manager_postings p where p.bill_id = b.id
  ) d
  where b.organization_id = p_org and (p_property is null or b.property_id = p_property) and b.void_reason is null
    and b.kind <> 'opening' and earned_before > start_on and b.starts_on < earned_before and b.ends_before > start_on;

  select jsonb_build_object(
    'cash_in_paise',coalesce(sum(greatest(p.cash_paise,0)) filter (where p.occurred_on >= start_on),0),
    'cash_out_paise',coalesce(sum(greatest(-p.cash_paise,0)) filter (where p.occurred_on >= start_on),0),
    'other_income_paise',coalesce(sum(p.income_paise) filter (where p.occurred_on >= start_on),0),
    'paid_operating_paise',coalesce(sum(p.operating_cost_paise) filter (where p.occurred_on >= start_on),0),
    'financing_cost_paise',coalesce(sum(p.finance_cost_paise) filter (where p.occurred_on >= start_on),0),
    'deposits_held_paise',coalesce(sum(p.deposit_paise),0),
    'advances_held_paise',coalesce(sum(p.advance_paise),0),
    'transfers_paise',coalesce(sum(p.transfer_paise) filter (where p.occurred_on >= start_on),0)
  ) into totals from public.manager_postings p where p.organization_id = p_org
    and (p_property is null or p.property_id = p_property) and p.occurred_on < end_before;

  select jsonb_build_object(
    'accrued_cost_paise',coalesce(sum(b.amount_paise) filter (where b.bill_on >= start_on),0),
    'suppliers_owed_paise',coalesce(sum(b.amount_paise + s.settlements),0)
  ) into invoices from public.manager_payables b cross join lateral (
    select coalesce(sum(p.cash_paise),0) as settlements from public.manager_postings p
      where p.payable_id = b.id and p.occurred_on < end_before
  ) s where b.organization_id = p_org and (p_property is null or b.property_id = p_property) and b.bill_on < end_before;

  return totals || invoices || jsonb_build_object('earned_rent_paise', earned_rent);
end;
$$;

create function public.manager_payable_list(p_org uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform manager_ops.require_role(p_org);
  return coalesce((
    select jsonb_agg(to_jsonb(b) || jsonb_build_object('outstanding_paise', b.amount_paise + s.cash) order by b.due_on,b.supplier)
    from public.manager_payables b cross join lateral (
      select coalesce(sum(p.cash_paise),0) as cash from public.manager_postings p where p.payable_id = b.id
    ) s where b.organization_id = p_org
  ),'[]'::jsonb);
end;
$$;

create function manager_ops.save_lead(p_org uuid,p_data jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  property uuid := nullif(p_data->>'property_id','')::uuid;
  entry uuid := nullif(p_data->>'lead_id','')::uuid;
  full_name text := manager_ops.required(p_data->>'name','Enquiry name');
  mobile text := manager_ops.phone(p_data->>'phone');
  stage text := coalesce(p_data->>'status','new');
begin
  if property is not null then perform manager_ops.require_property(p_org,property); end if;
  if stage not in ('new','contacted','closed') then raise exception 'Choose an enquiry status'; end if;
  if entry is null then
    insert into public.manager_leads(organization_id,property_id,name,phone,source,move_in_on,room_preference,follow_up_on,status,note)
      values(p_org,property,full_name,mobile,p_data->>'source',(p_data->>'move_in_on')::date,
        p_data->>'room_preference',(p_data->>'follow_up_on')::date,stage,p_data->>'note') returning id into entry;
  else
    update public.manager_leads set property_id = property, name = full_name, phone = mobile,
      source = p_data->>'source', move_in_on = (p_data->>'move_in_on')::date,
      room_preference = p_data->>'room_preference', follow_up_on = (p_data->>'follow_up_on')::date,
      status = stage, note = p_data->>'note'
      where id = entry and organization_id = p_org and status <> 'booked';
    if not found then raise exception 'Choose an enquiry that has not been booked'; end if;
  end if;
  return entry;
end;
$$;

revoke all on function public.manager_report(uuid,uuid,date) from public, anon;
revoke all on function public.manager_payable_list(uuid) from public, anon;
grant execute on function public.manager_report(uuid,uuid,date) to authenticated;
grant execute on function public.manager_payable_list(uuid) to authenticated;
commit;

set local lock_timeout='4s';
alter table public.occupancies
  add column extension_from date,
  add column extension_no_food boolean not null default false,
  add column checkout_summary jsonb,
  drop constraint occupancies_deposit_status_check,
  add constraint occupancies_deposit_status_check check(deposit_status in ('held','none','returned','forfeited','adjusted'));
alter table public.expenses
  add column refund_stay uuid references public.occupancies(id),
  add column payment_method text check(payment_method in ('UPI','Cash','Bank transfer','Other')),
  add column payment_reference varchar(100),
  add column reversed_at timestamptz,
  add column reversal_reason text,
  add column reversed_by uuid;
create unique index one_active_stay_refund on public.expenses(refund_stay)
  where refund_stay is not null and reversed_at is null;

create function public.link_deposit_refund() returns trigger language plpgsql security invoker set search_path='' as $$
declare resident text; reason text;
begin
  if tg_op='DELETE' then
    if old.refund_stay is not null then raise exception 'Reverse the linked refund instead.'; end if;
    return old;
  end if;
  if tg_op='UPDATE' and old.refund_stay is not null then
    if old.reversed_at is not null or nullif(trim(new.reversal_reason),'') is null
       or not public.is_org_owner_or_manager(old.organization_id) then
      raise exception 'A manager must give a reason to reverse this refund.';
    end if;
    update public.occupancies set deposit_status='held',deposit_settled_at=null,notice_deposit_action='later'
      where id=old.refund_stay and status='ended' and deposit_status='returned';
    if not found then raise exception 'Deposit changed. Refresh before reversing.'; end if;
    reason:=new.reversal_reason;
    new:=old;
    new.reversal_reason:=trim(reason);
    new.reversed_at:=now();
    new.reversed_by:=auth.uid();
    return new;
  end if;
  if new.reversed_at is not null then raise exception 'Only linked refunds can be reversed here.'; end if;
  if new.refund_stay is null then
    -- Legacy clients and historical standalone expenses have no stay identity.
    -- Never infer the resident from a name or amount.
    return new;
  end if;
  if tg_op<>'INSERT' or new.category<>'deposit_refund' or new.is_shared is not false or new.payment_method is null
    or new.expense_date not between date '2026-12-01' and (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Choose an individual property, payment date and method.';
  end if;
  update public.occupancies o set deposit_status='returned',deposit_settled_at=new.expense_date::timestamp at time zone 'Asia/Kolkata',
    notice_deposit_action='returned'
    from public.tenants t, public.properties p
    where o.id=new.refund_stay and o.tenant_id=t.id and o.property_id=p.id and p.id=new.property_id
      and o.status='ended' and o.deposit_status='held' and o.deposit_amount=new.amount and new.amount>0
      and o.end_date<=new.expense_date and t.organization_id=p.organization_id
    returning t.name,p.organization_id into resident,new.organization_id;
  if not found then raise exception 'Check the stay, checkout date, amount and refund status.'; end if;
  new.description:=concat_ws(' · ',resident,nullif(trim(new.description),''));
  return new;
end $$;
create trigger link_deposit_refund before insert or update or delete on public.expenses
  for each row execute function public.link_deposit_refund();

create function public.checkout_stay(stay uuid, resident uuid, departure date, decision text,
  renewal date, no_food boolean, confirmed numeric, method text, ref text, refund_method text, refund_ref text, expected_rent numeric, expected_deposit numeric)
returns void language plpgsql security invoker set search_path='' as $$
declare
  o public.occupancies%rowtype;
  b public.payment_records%rowtype;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  days integer:=departure-renewal;
  credit numeric:=0; net numeric:=0; snapshot jsonb;
begin
  select * into strict o from public.occupancies where id=stay and tenant_id=resident and status='active' for update;
  if not public.is_property_member(o.property_id) or departure is null or departure>today or departure<o.start_date
     or departure<date '2026-12-01' or o.monthly_rent is distinct from expected_rent
     or coalesce(o.deposit_amount,0) is distinct from expected_deposit
     or decision is null or decision not in ('later','returned','forfeited','adjusted') then
    raise exception 'Stay changed or invalid checkout. Refresh and check the date.';
  end if;
  if decision<>'later' and (o.deposit_status is distinct from 'held' or coalesce(o.deposit_amount,0)<=0) then
    raise exception 'No pending deposit.';
  end if;
  if decision='adjusted' then
    if renewal is null then raise exception 'Select an extension first.'; end if;
    credit:=o.deposit_amount;
  end if;
  if renewal is not null then
    if o.rent_due_day is null or renewal<=o.start_date or renewal<date '2026-12-01' or days not between 1 and 31
      or extract(day from renewal)<>least(o.rent_due_day,extract(day from date_trunc('month',renewal)+interval '1 month - 1 day'))
      then raise exception 'Check the renewal date and extension length.'; end if;
    net:=round((o.monthly_rent-case when no_food then 2000 else 0 end)*days/30-credit);
    if net<0 or confirmed is distinct from net or (net>0 and method is null) then
      raise exception 'Confirm the actual extension payment or leave the deposit pending.';
    end if;
  end if;

  -- Only replace an untouched renewal. Never erase a paid or partly paid bill.
  for b in select * from public.payment_records where occupancy_id=stay
    and month>=to_char(coalesce(renewal,departure),'YYYY-MM') order by month for update loop
    if renewal is not null and b.month=to_char(renewal,'YYYY-MM') then
      if b.status<>'unpaid' or b.partial_total<>0 or b.amount_collected is not null or b.due_day<>extract(day from renewal) then
        raise exception 'Renewal has payments or a different due date. Review before prorating.';
      end if;
    elsif b.month=to_char(departure,'YYYY-MM') and (b.month=to_char(o.start_date,'YYYY-MM') or
          (renewal is null and extract(day from departure)>b.due_day)) then
      continue;
    elsif b.status='paid' or b.partial_total>0 then
      if renewal is not null then raise exception 'Later payments exist. Review before checkout.'; end if;
      continue;
    end if;
    if b.status='unpaid' and b.partial_total=0 and b.amount_collected is null then
      snapshot:=coalesce(snapshot,'[]'::jsonb)||jsonb_build_array(to_jsonb(b));
      update public.payment_records set amount=0,status='paid',amount_collected=0,paid_at=now(),
        deduction_reason='No renewal at checkout',payment_link=null,payment_link_id=null where id=b.id;
    end if;
  end loop;
  if renewal is not null then
    insert into public.payment_records(occupancy_id,tenant_id,property_id,month,due_day,amount,amount_collected,status,paid_at,
      deduction_reason,receipt_method,receipt_reference)
    values(stay,resident,o.property_id,to_char(renewal,'YYYY-MM'),extract(day from renewal),net,net,'paid',now(),
      'Prorated rent',case when net>0 then method end,ref)
    on conflict(occupancy_id,month) do update set amount=excluded.amount,amount_collected=excluded.amount_collected,
      status='paid',paid_at=now(),deduction_reason=excluded.deduction_reason,receipt_method=excluded.receipt_method,
      receipt_reference=excluded.receipt_reference
    where payment_records.amount=0 and payment_records.deduction_reason='No renewal at checkout';
    if not found then raise exception 'Bill changed. Refresh and review.'; end if;
  end if;
  update public.occupancies set status='ended',end_date=departure,notice_end_date=null,
    extension_from=renewal,extension_no_food=renewal is not null and coalesce(no_food,false),
    checkout_summary=jsonb_build_object('previous_bills',snapshot,'notice',o.notice_end_date,'days',days,
      'net',net,'credit',credit,'decision',decision,'by',auth.uid(),'at',now()),
    notice_deposit_action=case when decision='forfeited' then 'forfeited' when decision='later' then 'later' end,
    deposit_status=case when decision in ('adjusted','forfeited') then decision else deposit_status end,
    deposit_settled_at=case when decision in ('adjusted','forfeited') then now() else deposit_settled_at end
    where id=stay;
  update public.tenants set status='archived' where id=resident;
  if not found then raise exception 'Tenant changed.'; end if;
  update public.beds set status='available' where id=o.bed_id and status='occupied';
  if not found then raise exception 'Bed changed. Refresh before checkout.'; end if;
  if decision='returned' then
    insert into public.expenses(property_id,category,amount,expense_date,is_shared,refund_stay,payment_method,payment_reference)
    values(o.property_id,'deposit_refund',o.deposit_amount,today,false,stay,refund_method,refund_ref);
  end if;
end $$;
revoke all on function public.checkout_stay from public,anon;
grant execute on function public.checkout_stay to authenticated;
CREATE OR REPLACE FUNCTION public.stayb_meals(pass text, kitchen boolean, service_day date, change_data jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 local_now timestamp:=clock_timestamp() at time zone 'Asia/Kolkata';
 who text; resident public.stayb_roster%rowtype;
 slot integer:=(change_data->>'meal')::integer;
 deadline timestamp:=service_day-1+time '21:00';
begin
 select scope into who from public.stayb_passes where digest=sha256(convert_to(pass,'UTF8')) and expires>now() for share;
 if who is null or kitchen is distinct from (who='kitchen') then raise exception 'Access expired or invalid'; end if;
 if service_day is null or service_day not between local_now::date-(case when kitchen then 7 else 0 end) and local_now::date+6
 then raise exception 'Choose a date in the current range'; end if;
 if change_data is not null and (slot is null or slot not between 0 and 2) then raise exception 'Invalid meal'; end if;
 if not kitchen then
   select * into resident from public.stayb_roster where stay::text=who and included and not exists(select from public.occupancies o
      where o.id=stay and o.extension_no_food and service_day between o.extension_from and o.notice_end_date);
   if not found then raise exception 'Inactive meal plan'; end if;
   if service_day<resident.start_date or service_day>resident.until_day then raise exception 'Outside stay dates'; end if;
   if change_data is not null then
     if local_now>=deadline then raise exception 'Meal changes closed'; end if;
     insert into public.stayb_choices values(resident.stay,service_day,slot,change_data->>'choice')
     on conflict(stay,day,meal) do update set choice=excluded.choice;
   end if;
   return jsonb_build_object('name',resident.name,'meals',(select jsonb_agg(jsonb_build_object('choice',coalesce(c.choice,'eat'),'open',local_now<deadline) order by i)
   from generate_series(0,2) i left join public.stayb_choices c on c.day=service_day and c.stay=resident.stay and c.meal=i));
 end if;
 if change_data is not null then
   if service_day>local_now::date then raise exception 'Cannot log future service'; end if;
   insert into public.stayb_service values(service_day,slot,(change_data->>'prepared')::int,(change_data->>'served')::int,
    (change_data->>'packed')::int,(change_data->>'discarded')::int,(change_data->>'shortage')::int)
   on conflict(day,meal) do update set prepared=excluded.prepared,served=excluded.served,packed=excluded.packed,discarded=excluded.discarded,shortage=excluded.shortage;
 end if;
 return jsonb_build_object('meals',(select jsonb_agg(jsonb_build_object(
  'open',local_now<deadline,'log',(select to_jsonb(s) from public.stayb_service s where day=service_day and meal=i),
  'counts',(select jsonb_build_object('unknown',count(*) filter(where included is null),
  'eat',count(*) filter(where included and coalesce(choice,'eat')='eat'),
  'pack',count(*) filter(where included and choice='pack'),
  'skip',count(*) filter(where included and choice='skip'))
  from public.stayb_roster r left join public.stayb_choices c on r.stay=c.stay and c.day=service_day and c.meal=i
  where not exists(select from public.occupancies o where o.id=r.stay and o.extension_no_food
    and service_day between o.extension_from and o.notice_end_date) and r.start_date<=service_day and (r.until_day is null or r.until_day>=service_day))
 ) order by i) from generate_series(0,2) i));
end $function$
;

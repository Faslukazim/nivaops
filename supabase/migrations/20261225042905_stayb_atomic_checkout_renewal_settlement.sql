-- Settle an untouched renewal exactly once during checkout; retain all existing audit guards.
DO $guard$ BEGIN
 IF (SELECT md5(pg_get_functiondef('public.checkout_stay(uuid,uuid,date,text,date,boolean,numeric,text,text,text,text,numeric,numeric)'::regprocedure))) <> 'ac37eaeb08243da20986bc2395f959be' THEN
   RAISE EXCEPTION 'checkout_stay changed since review; revalidate migration';
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.checkout_stay(stay uuid, resident uuid, departure date, decision text, renewal date, no_food boolean, confirmed numeric, method text, ref text, refund_method text, refund_ref text, expected_rent numeric, expected_deposit numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  o public.occupancies%rowtype;
  b public.payment_records%rowtype;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  days integer:=departure-renewal;
  credit numeric:=0; net numeric:=0; snapshot jsonb;
  daily_rate smallint;
  renewal_settled boolean:=false;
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
    -- The saved notice determines daily pricing, not a client-supplied amount.
    if o.notice_end_date is not null and o.extension_from is not null and o.extension_daily_rate is not null then
      if renewal is distinct from o.extension_from then
        raise exception 'The extension notice changed. Review the saved renewal date.';
      end if;
      daily_rate:=o.extension_daily_rate;
      no_food:=daily_rate=350;
    end if;
    net:=round(case when daily_rate is not null then daily_rate*days
      else (o.monthly_rent-case when no_food then 2000 else 0 end)*days/30 end-credit);
    if net<0 or confirmed is distinct from net or (net>0 and method is null) then
      raise exception 'Confirm the actual extension payment or leave the deposit pending.';
    end if;
  end if;

  -- Only replace an untouched renewal. Never erase a paid or partly paid bill.
  for b in select * from public.payment_records where occupancy_id=stay
    and month>=to_char(coalesce(renewal,departure),'YYYY-MM') order by month for update loop
    if renewal is not null and b.month=to_char(renewal,'YYYY-MM') then
      if b.status<>'unpaid' or b.partial_total<>0 or b.amount_collected is not null or b.paid_at is not null or b.installments is distinct from '[]'::jsonb or b.due_day<>extract(day from renewal) then
        raise exception 'Renewal has payments or a different due date. Review before prorating.';
      end if;
      -- Settle the untouched renewal directly. Marking it paid at zero first
      -- would make the second update look like a correction of a paid bill.
      snapshot:=coalesce(snapshot,'[]'::jsonb)||jsonb_build_array(to_jsonb(b));
      update public.payment_records set amount=net,amount_collected=net,status='paid',paid_at=now(),
        deduction_reason='Prorated rent',payment_link=null,payment_link_id=null,
        receipt_method=case when net>0 then method end,receipt_reference=ref where id=b.id;
      if not found then raise exception 'Bill changed. Refresh and review.'; end if;
      renewal_settled:=true;
      continue;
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
  if renewal is not null and not renewal_settled then
    insert into public.payment_records(occupancy_id,tenant_id,property_id,month,due_day,amount,amount_collected,status,paid_at,
      deduction_reason,receipt_method,receipt_reference)
    values(stay,resident,o.property_id,to_char(renewal,'YYYY-MM'),extract(day from renewal),net,net,'paid',now(),
      'Prorated rent',case when net>0 then method end,ref)
    on conflict(occupancy_id,month) do nothing;
    if not found then raise exception 'Bill changed. Refresh and review.'; end if;
  end if;
  update public.occupancies set status='ended',end_date=departure,notice_end_date=null,
    extension_from=renewal,extension_no_food=renewal is not null and coalesce(no_food,false),
    extension_daily_rate=daily_rate,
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
end $function$;

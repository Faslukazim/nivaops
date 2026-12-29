-- Permit scheduled rent days 1–30 without updating any existing rent dates or receipts.
-- The actual due date in a shorter month is its last calendar day.
DO $guard$ BEGIN
 if md5(pg_get_functiondef('public.checkout_stay(uuid,uuid,date,text,date,boolean,numeric,text,text,text,text,numeric,numeric)'::regprocedure)) is distinct from 'c4be0af9aa955fa0fb2080b0749a4cab' then raise exception 'checkout_stay changed; re-review before migration'; end if;
 if md5(pg_get_functiondef('public.edit_current_stay(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure)) is distinct from 'f4db62a8db7af140a0f572ec8bc0cf58' then raise exception 'edit_current_stay changed; re-review before migration'; end if;
 if md5(pg_get_functiondef('public.save_booking_with_advance(uuid,uuid,uuid,uuid,date,text,text,numeric,numeric,numeric,integer,numeric,numeric)'::regprocedure)) is distinct from '86b8473d961e78a4e7621502dee8eff7' then raise exception 'save_booking_with_advance changed; re-review before migration'; end if;
 if md5(pg_get_functiondef('public.save_future_booking(uuid,uuid,uuid,uuid,date,text,text,numeric,numeric,numeric,integer)'::regprocedure)) is distinct from '201fbde2c03296fca81c3455930eaa62' then raise exception 'save_future_booking changed; re-review before migration'; end if;
 if md5(pg_get_functiondef('public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamp with time zone,text)'::regprocedure)) is distinct from '61b58d79cd9fda6e81fea022558ac299' then raise exception 'stayb_correct_verified_rent_cycle changed; re-review before migration'; end if;
 if md5(pg_get_functiondef('public.stayb_settle_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamp with time zone,text,text,numeric,date,text,text,text)'::regprocedure)) is distinct from '3e70a1b73d73e1ab4dbfd66db7d45fe1' then raise exception 'stayb_settle_verified_rent_cycle changed; re-review before migration'; end if;
END $guard$;

ALTER TABLE public.occupancies DROP CONSTRAINT occupancies_rent_due_day_check, ADD CONSTRAINT occupancies_rent_due_day_check CHECK (rent_due_day BETWEEN 1 AND 30);
ALTER TABLE nivaops_review.rent_cycle_adjustments DROP CONSTRAINT rent_cycle_adjustments_old_day_check, DROP CONSTRAINT rent_cycle_adjustments_check, ADD CONSTRAINT rent_cycle_adjustments_old_day_check CHECK (old_day BETWEEN 1 AND 30), ADD CONSTRAINT rent_cycle_adjustments_check CHECK (new_day BETWEEN 1 AND 30 AND new_day<>old_day);
ALTER TABLE nivaops_review.rent_cycle_bridge_settlements DROP CONSTRAINT rent_cycle_bridge_settlements_check, ADD CONSTRAINT rent_cycle_bridge_settlements_check CHECK (bridge_end>bridge_start OR (bridge_end=bridge_start AND decision='not_required' AND quote_amount=0 AND actual_amount=0));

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
      if b.status<>'unpaid' or b.partial_total<>0 or b.amount_collected is not null or b.paid_at is not null or b.installments is distinct from '[]'::jsonb or (b.due_day<>o.rent_due_day and b.due_day<>extract(day from renewal)) then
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

CREATE OR REPLACE FUNCTION public.edit_current_stay(p_stay uuid, p_tenant uuid, p_bed uuid, p_person jsonb, p_terms jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  o public.occupancies;
  t public.tenants;
  changed public.occupancies;
begin
  select * into strict o from public.occupancies where id=p_stay and tenant_id=p_tenant and bed_id=p_bed and status='active' for update;
  if public.is_property_member(o.property_id) is not true then raise exception 'Property access required'; end if;
  select * into strict t from public.tenants where id=p_tenant and status='active' for update;
  if public.stay_phone_key(t.phone) is distinct from public.stay_phone_key(p_person->>'phone')
    and exists(select from public.find_stays_by_phone(o.property_id,p_person->>'phone') where current_stay and stay_id<>o.id) then
    raise exception 'This phone belongs to a current tenant.';
  end if;
  changed := jsonb_populate_record(o,p_terms);
  if nullif(trim(p_person->>'name'),'') is null or nullif(p_person->>'phone','') is null
     or changed.monthly_rent<=0 or changed.rent_due_day not between 1 and 30
     or changed.deposit_amount<0 or changed.admission_fee<0 then raise exception 'Review tenant details.'; end if;
  if changed.start_date>o.notice_end_date or exists(select from public.occupancies where id=o.previous_stay_id and end_date>changed.start_date)
    then raise exception 'Check the joining date against the previous stay and notice.'; end if;
  update public.tenants set name=trim(p_person->>'name'),phone=p_person->>'phone',join_date=changed.start_date where id=t.id;
  if not found then raise exception 'Cannot save tenant'; end if;
  update public.occupancies set start_date=changed.start_date,monthly_rent=changed.monthly_rent,
    rent_due_day=changed.rent_due_day,deposit_amount=changed.deposit_amount,admission_fee=changed.admission_fee,
    move_in_collection=changed.move_in_collection,correction_reason=p_terms->>'correction_reason' where id=o.id;
  if not found then raise exception 'Cannot save stay'; end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_booking_with_advance(p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date, p_name text, p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer, p_expected numeric, p_payment numeric)
 RETURNS bookings
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  prior public.bookings%rowtype;
  result public.bookings%rowtype;
  prop uuid;
  org uuid;
  terms jsonb;
begin
  if p_join is null or p_join < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Choose today or a future joining date.';
  end if;
  if nullif(trim(p_name),'') is null or coalesce(p_rent,0)<=0 or coalesce(p_fee,-1)<0
     or coalesce(p_deposit,-1)<0 or coalesce(p_due,0) not between 1 and 30 then
    raise exception 'Check the name, rent, fees and due day.';
  end if;
  select p.id,p.organization_id into prop,org from public.rooms r
    join public.properties p on p.id=r.property_id
    where r.id=p_room and p.status='active' and r.status='active';
  if org is null then raise exception 'Choose an active room.'; end if;
  if p_original_bed is not null then
    select * into prior from public.bookings
      where id=p_id and organization_id=org and status='pending' and bed_id=p_original_bed for update;
    if not found then raise exception 'Booking changed. Refresh and reopen it.'; end if;
  end if;
  if p_expected is distinct from coalesce(prior.advance_amount,0) then
    raise exception 'Advance changed. Refresh and reopen the booking.';
  end if;
  if p_payment is null or p_payment<0 or p_payment<>trunc(p_payment)
     or p_expected+p_payment>p_rent+p_fee+p_deposit then
    raise exception 'Enter a whole rupee payment within the remaining balance.';
  end if;
  perform id from public.beds where id in (p_original_bed,p_bed) order by id for update;
  if not exists (select from public.beds d where d.id=p_bed and d.room_id=p_room and (
      (d.status=case when p_bed=p_original_bed then 'reserved' else 'available' end
       and not exists(select from public.occupancies where bed_id=p_bed and status='active'))
      or (d.status='occupied' and exists(select from public.occupancies o
        where o.bed_id=p_bed and o.property_id=prop and o.status='active' and o.notice_end_date<=p_join))
      or (d.status='occupied' and not exists(select from public.occupancies where bed_id=p_bed and status='active')
        and exists(select from public.stayb_short_stays s where s.bed_id=p_bed and s.property_id=prop and s.checked_out_at is null
          ))))
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id) then
    raise exception 'Bed unavailable. Choose a free bed, a short-stay bed, or a bed on notice with a suitable joining date.';
  end if;
  if p_bed is distinct from p_original_bed then
    update public.beds set status='reserved' where id=p_bed and status='available';
    if not found and not exists(select from public.beds where id=p_bed and status='occupied') then raise exception 'Could not reserve the new bed.'; end if;
    if p_original_bed is not null then
      update public.beds set status='available' where id=p_original_bed and status='reserved';
      if not found and not exists(select from public.beds where id=p_original_bed and status='occupied') then raise exception 'Original bed changed. Refresh and retry.'; end if;
    end if;
  end if;
  terms := jsonb_build_object('monthlyRent',p_rent,'admissionFee',p_fee,'depositAmount',p_deposit,'rentDueDay',p_due);
  if p_original_bed is null then
    insert into public.bookings(id,organization_id,property_id,room_id,bed_id,name,phone,expected_join_date,advance_amount,status,move_in_terms)
    values(p_id,org,prop,p_room,p_bed,trim(p_name),p_phone,p_join,p_payment,'pending',terms) returning * into result;
  else
    update public.bookings set property_id=prop,room_id=p_room,bed_id=p_bed,name=trim(p_name),phone=p_phone,
      advance_amount=p_expected+p_payment,expected_join_date=p_join,move_in_terms=terms where id=prior.id returning * into result;
    if not found then raise exception 'Could not update booking.'; end if;
  end if;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION public.save_future_booking(p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date, p_name text, p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer)
 RETURNS bookings
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  prior public.bookings%rowtype;
  result public.bookings%rowtype;
  prop uuid;
  org uuid;
  terms jsonb;
begin
  if p_join is null or p_join <= (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Reopen the booking to confirm check-in.';
  end if;
  if nullif(trim(p_name),'') is null or coalesce(p_rent,0)<=0 or coalesce(p_fee,-1)<0
     or coalesce(p_deposit,-1)<0 or coalesce(p_due,0) not between 1 and 30 then
    raise exception 'Check the name, rent, fees and due day.';
  end if;
  select p.id,p.organization_id into prop,org from public.rooms r
    join public.properties p on p.id=r.property_id
    where r.id=p_room and p.status='active' and r.status='active';
  if org is null then raise exception 'Choose an active room.'; end if;
  if p_original_bed is not null then
    select * into prior from public.bookings
      where id=p_id and organization_id=org and status='pending' and bed_id=p_original_bed for update;
    if not found then raise exception 'Booking changed. Refresh and reopen it.'; end if;
  end if;
  perform id from public.beds where id in (p_original_bed,p_bed) order by id for update;
  if not exists (select from public.beds where id=p_bed and room_id=p_room
      and status=case when p_bed=p_original_bed then 'reserved' else 'available' end)
    or exists(select from public.bookings where bed_id in (p_bed,p_original_bed) and status='pending' and id<>p_id)
    or exists(select from public.occupancies where bed_id in (p_bed,p_original_bed) and status='active') then
    raise exception 'Bed unavailable. Refresh and choose a free bed.';
  end if;
  if p_bed is distinct from p_original_bed then
    update public.beds set status='reserved' where id=p_bed and status='available';
    if not found then raise exception 'Could not reserve the new bed.'; end if;
    if p_original_bed is not null then
      update public.beds set status='available' where id=p_original_bed and status='reserved';
      if not found then raise exception 'Original bed changed. Refresh and retry.'; end if;
    end if;
  end if;
  terms := jsonb_build_object('monthlyRent',p_rent,'admissionFee',p_fee,'depositAmount',p_deposit,'rentDueDay',p_due);
  if p_original_bed is null then
    insert into public.bookings(id,organization_id,property_id,room_id,bed_id,name,phone,expected_join_date,advance_amount,status,move_in_terms)
    values(p_id,org,prop,p_room,p_bed,trim(p_name),p_phone,p_join,0,'pending',terms) returning * into result;
  else
    update public.bookings set property_id=prop,room_id=p_room,bed_id=p_bed,name=trim(p_name),phone=p_phone,
      expected_join_date=p_join,move_in_terms=terms where id=prior.id returning * into result;
    if not found then raise exception 'Could not update booking.'; end if;
  end if;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_correct_verified_rent_cycle(p_request uuid, p_stay uuid, p_bill uuid, p_old_day integer, p_new_day integer, p_coverage_start date, p_coverage_end date, p_paid_at timestamp with time zone, p_evidence text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 day_today date:=(now() at time zone 'Asia/Kolkata')::date;
 current_ym text:=to_char(day_today,'YYYY-MM');
 first_day date:=date_trunc('month',day_today)::date;
 o public.occupancies%rowtype;
 b public.payment_records%rowtype;
 prior nivaops_review.rent_cycle_adjustments%rowtype;
 evidence text:=nullif(btrim(p_evidence),'');
begin
 if auth.uid() is null or not nivaops_review.money_owner(company) then raise exception 'StayB owner review required';end if;
 if p_request is null or p_stay is null or p_bill is null or p_old_day is null or p_new_day is null
    or p_old_day not between 1 and 30 or p_new_day not between 1 and 30 or p_new_day=p_old_day
    or evidence is null or length(evidence) not between 10 and 500 or p_paid_at is null then
    raise exception 'Verified paid receipt and coverage evidence required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,947));
 select * into prior from nivaops_review.rent_cycle_adjustments where id=p_request;
 if found then
   if prior.company=company and prior.stay=p_stay and prior.bill=p_bill and prior.old_day=p_old_day
      and prior.new_day=p_new_day and prior.coverage_start=p_coverage_start and prior.coverage_end=p_coverage_end
      and prior.paid_at=p_paid_at and prior.evidence=evidence and prior.actor=auth.uid()
     then return jsonb_build_object('ok',true,'repeat',true,'new_day',p_new_day);end if;
   raise exception 'This review request was already used';end if;
 if p_coverage_start is distinct from first_day+(least(p_new_day,extract(day from first_day+interval '1 month - 1 day')::integer)-1)
    or p_coverage_end is distinct from (first_day+interval '1 month')::date+(least(p_new_day,extract(day from first_day+interval '2 months - 1 day')::integer)-1)
    or p_coverage_start>day_today then raise exception 'Verify actual coverage for the current cycle';end if;
 select o1.* into o from public.occupancies o1 join public.properties p on p.id=o1.property_id
 where o1.id=p_stay and o1.status='active' and p.organization_id=company and p.status='active' and not coalesce(p.is_demo,false)
 for update of o1;
 if not found or o.rent_due_day is distinct from p_old_day or o.notice_end_date is not null
    or to_char(o.start_date,'YYYY-MM')=current_ym then raise exception 'Stay changed or requires manual settlement review';end if;
 if coalesce((select closed from nivaops_review.period_events where org=company and ym=to_char(day_today,'YYYY-MM') order by seq desc limit 1),false)
 then raise exception 'The current financial month is closed';end if;
 select * into b from public.payment_records p where p.id=p_bill and p.occupancy_id=o.id and p.tenant_id=o.tenant_id
    and p.property_id=o.property_id and p.month=to_char(day_today,'YYYY-MM') for update;
 if not found or b.status is distinct from 'paid' or b.paid_at is distinct from p_paid_at
   or b.paid_at>now() or b.amount_collected is null or nullif(btrim(b.receipt_method),'') is null
   or not(b.amount_collected<'Infinity'::numeric) or b.amount_collected<0
   or not(coalesce(b.partial_total,0)<'Infinity'::numeric) or coalesce(b.partial_total,0)<0
   or b.amount_collected+coalesce(b.partial_total,0)<o.monthly_rent then
   raise exception 'Reconcile the actual paid current bill first. No rent-date changes made.';end if;
 if exists(select 1 from public.payment_records p where p.occupancy_id=o.id and p.month>to_char(day_today,'YYYY-MM'))
    or exists(select 1 from public.payment_records p where p.occupancy_id=o.id and p.month=to_char(day_today,'YYYY-MM') and p.id<>b.id)
 then raise exception 'Existing future or duplicate bill needs review';end if;
 -- Existing trigger only updates unpaid current bill; there is exactly one
 -- current bill and it is verified paid. Stay/current bill locks serialize cron.
 update public.occupancies set rent_due_day=p_new_day where id=o.id and rent_due_day=p_old_day;
 if not found then raise exception 'Stay changed. Refresh and review.';end if;
 insert into nivaops_review.rent_cycle_adjustments(id,company,stay,bill,old_day,new_day,coverage_start,coverage_end,paid_at,evidence,actor)
 values(p_request,company,o.id,b.id,p_old_day,p_new_day,p_coverage_start,p_coverage_end,p_paid_at,evidence,auth.uid());
 return jsonb_build_object('ok',true,'repeat',false,'new_day',p_new_day);
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_settle_verified_rent_cycle(p_request uuid, p_stay uuid, p_bill uuid, p_old_day integer, p_new_day integer, p_coverage_start date, p_coverage_end date, p_paid_at timestamp with time zone, p_evidence text, p_decision text, p_extra_amount numeric, p_extra_date date, p_extra_method text, p_extra_reference text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 company constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 o public.occupancies%rowtype;
 b public.payment_records%rowtype;
 prior nivaops_review.rent_cycle_bridge_settlements%rowtype;
 payload jsonb;
 start_day date;
 quote numeric;
 n integer;
 income uuid;
 method text:=nullif(btrim(p_extra_method),'');
 reference_text text:=nullif(btrim(p_extra_reference),'');
 note_text text:=nullif(btrim(p_note),'');
 base_result jsonb;
 resident_name text;
begin
 if auth.uid() is null or not nivaops_review.money_owner(company) then raise exception 'StayB owner review required';end if;
 if p_request is null or p_stay is null or p_bill is null or p_old_day is null or p_new_day is null or p_paid_at is null
    or p_old_day not between 1 and 30 or p_new_day not between 1 and 30 or p_new_day=p_old_day
    or p_coverage_start is null or p_coverage_end is null or p_decision is null
    or p_decision not in ('received','not_required','already_recorded')
    or length(coalesce(reference_text,''))>120 or length(coalesce(note_text,''))>200
    or p_extra_amount is null or p_extra_amount<0 or not(p_extra_amount<'Infinity'::numeric)
    or p_extra_amount<>round(p_extra_amount,2) then
   raise exception 'Review the rent-cycle and extra receipt details';end if;
 if p_decision='received' then
   if p_extra_amount<=0 or p_extra_date is null or p_extra_date<date '2026-12-01' or p_extra_date>today
      or method is null or method not in ('UPI','Cash','Bank transfer','Other') then
     raise exception 'Confirm the actual extra payment, date and method';end if;
 elsif p_extra_amount<>0 or p_extra_date is not null or method is not null or reference_text is not null then
   raise exception 'No new receipt selected; clear extra payment details';
 end if;
 payload:=jsonb_build_object('stay',p_stay,'bill',p_bill,'old_day',p_old_day,'new_day',p_new_day,
  'coverage_start',p_coverage_start,'coverage_end',p_coverage_end,'paid_at',p_paid_at,'evidence',p_evidence,
  'decision',p_decision,'extra_amount',p_extra_amount,'extra_date',p_extra_date,'method',method,'reference',reference_text,'note',note_text);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,947));
 select * into prior from nivaops_review.rent_cycle_bridge_settlements where adjustment_id=p_request;
 if found then
   if prior.actor=auth.uid() and prior.request_payload=payload then
     return jsonb_build_object('ok',true,'repeat',true,'new_day',p_new_day,'income_id',prior.income_id,'quote',prior.quote_amount,'extra',prior.actual_amount);
   end if;
   raise exception 'This review request was already used';
 end if;
 if exists(select 1 from nivaops_review.rent_cycle_adjustments where id=p_request) then
   raise exception 'Previous correction exists; review the receipt before retrying';
 end if;
 select o1.* into o from public.occupancies o1 join public.properties pr on pr.id=o1.property_id
 where o1.id=p_stay and o1.status='active' and pr.organization_id=company
   and pr.status='active' and not coalesce(pr.is_demo,false)
 for update of o1;
 if not found or o.rent_due_day is distinct from p_old_day then raise exception 'Stay changed. Refresh and review';end if;
 if o.monthly_rent is null or not(o.monthly_rent<'Infinity'::numeric) or o.monthly_rent<=0 then raise exception 'Invalid monthly rent';end if;
 -- Calculate the preceding old renewal, not a future boundary or an assumed payment.
 start_day:=date_trunc('month',p_coverage_start)::date+(least(p_old_day,extract(day from date_trunc('month',p_coverage_start)+interval '1 month - 1 day')::integer)-1);
 if start_day>p_coverage_start then start_day:=(date_trunc('month',p_coverage_start)-interval '1 month')::date+(least(p_old_day,extract(day from date_trunc('month',p_coverage_start)-interval '1 day')::integer)-1);end if;
 n:=p_coverage_start-start_day;
 if n not between 0 and 31 or (n=0 and p_decision<>'not_required') then raise exception 'Review the bridge period; matching dates require no extra payment';end if;
 quote:=round(o.monthly_rent*n/30,2);
 if p_decision='received' then
   select * into b from public.payment_records r where r.id=p_bill and r.occupancy_id=o.id and r.tenant_id=o.tenant_id and r.property_id=o.property_id for update;
   if not found or b.status is distinct from 'paid' or b.amount_collected is null or b.amount_collected+coalesce(b.partial_total,0) is distinct from o.monthly_rent then
     raise exception 'Monthly receipt may already include the difference. Review before recording extra income';
   end if;
   select name into resident_name from public.tenants where id=o.tenant_id and organization_id=company;
   if not found then raise exception 'Tenant changed. Refresh and review';end if;
   if p_extra_amount>o.monthly_rent then raise exception 'Extra amount exceeds monthly rent; review manually';end if;
   -- Lock alongside financial period updates and re-check potentially duplicated cash.
   perform pg_advisory_xact_lock(hashtextextended(company::text,512));
   if exists(select 1 from public.income_records i where i.organization_id=company
      and (i.tenant_id=o.tenant_id or (i.tenant_id is null and i.property_id=o.property_id and lower(btrim(coalesce(i.name,'')))=lower(btrim(resident_name)))) and i.reversed_at is null and
      ((i.date=p_extra_date and i.amount=p_extra_amount)
        or (i.category='Rent cycle adjustment' and i.date between start_day and today))) then
     raise exception 'Possible existing extra income. Review the original receipt before adding again';
   end if;
 end if;
 -- Retain the original owner-only current paid receipt checks, future-bill and period fences and audit.
 base_result:=public.stayb_correct_verified_rent_cycle(p_request,p_stay,p_bill,p_old_day,p_new_day,
   p_coverage_start,p_coverage_end,p_paid_at,p_evidence);
 if not coalesce((base_result->>'ok')::boolean,false) or coalesce((base_result->>'repeat')::boolean,false) then
   raise exception 'Rent-cycle correction was not confirmed';
 end if;
 if p_decision='received' then
   insert into public.income_records(organization_id,property_id,tenant_id,type,category,amount,date,name,note,
     short_stay_receipt_method,short_stay_receipt_reference)
   values(company,o.property_id,o.tenant_id,'extra_charge','Rent cycle adjustment',p_extra_amount,p_extra_date,resident_name,
     'Rent cycle day '||p_old_day||' → '||p_new_day||'; bridge '||start_day||' to '||p_coverage_start||' (exclusive), '||n||
     ' nights; calculated INR '||quote||'; owner-confirmed received INR '||p_extra_amount||
     case when note_text is not null then '. '||note_text else '' end,method,reference_text)
   returning id into income;
 end if;
 insert into nivaops_review.rent_cycle_bridge_settlements(adjustment_id,income_id,bridge_start,bridge_end,quote_amount,actual_amount,decision,request_payload,actor)
 values(p_request,income,start_day,p_coverage_start,quote,p_extra_amount,p_decision,payload,auth.uid());
 return jsonb_build_object('ok',true,'repeat',false,'new_day',p_new_day,'income_id',income,'quote',quote,'extra',p_extra_amount);
end $function$;



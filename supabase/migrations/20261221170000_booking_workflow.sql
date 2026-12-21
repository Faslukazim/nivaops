-- Existing bookings remain unchanged. New holds expire independently of the browser.
alter table public.bookings add column hold_until timestamptz, add column expired_at timestamptz,
 add column payment_submission jsonb, add column booking_log jsonb not null default '[]',
 add column admission_details jsonb, add column cancelled_on date, add column refund_due numeric, add column refund_expense_id uuid references public.expenses(id);
alter table public.occupancies add column admission_details jsonb, add column promised_on date, add column checked_in_on date;

create function public.guard_booking_payment() returns trigger language plpgsql set search_path='' as $$
declare
  prior numeric:=0;
  manager boolean:=coalesce(public.is_org_owner_or_manager(new.organization_id),false);
  opts jsonb:=coalesce(nullif(current_setting('nivaops.booking_options',true),'' )::jsonb,'{}');
  reason text:=nullif(trim(opts->>'reason'),'');
  changed boolean:=false;
begin
  if tg_op='UPDATE' then
    prior:=old.advance_amount;
    if old.status<>'pending' then
      if not manager or new.status<>old.status or new.advance_amount is distinct from old.advance_amount or new.refund_due is distinct from old.refund_due then raise exception 'Booking is closed.';end if;
      return new;
    end if;
    if not manager and current_user<>'postgres' and (old.hold_until is distinct from new.hold_until or old.refund_due is distinct from new.refund_due or old.booking_log is distinct from new.booking_log) then raise exception 'Manager required.';end if;
    if new.status='cancelled' then
      if current_user<>'postgres' and not manager then raise exception 'Manager approval required.'; end if;
      new.cancelled_on:=(now() at time zone 'Asia/Kolkata')::date;
      if prior>0 and (new.refund_due is null or new.refund_due not between 0 and prior) then raise exception 'Choose the refund amount before cancelling.'; end if;
      return new;
    end if;
    if old.hold_until<=now() then raise exception 'Hold expired. Refresh bookings.'; end if;
    if new.status='converted' then
      if old.payment_submission is not null or old.hold_until is not null then raise exception 'Verify the advance first.'; end if;
      return new;
    end if;
    changed:=row(old.name,old.phone,old.expected_join_date,old.bed_id,old.move_in_terms)
      is distinct from row(new.name,new.phone,new.expected_join_date,new.bed_id,new.move_in_terms);
    if changed and (not manager or reason is null) then raise exception 'Manager approval and a reason are required for booking changes.'; end if;
  end if;
  if new.advance_amount>prior and (not manager or (opts->>'verified') is distinct from 'true') then
    raise exception 'An owner or manager must verify payment.'; end if;
  if tg_op='INSERT' or changed or new.advance_amount>prior then
    if new.expected_join_date is null or new.move_in_terms is null or coalesce(public.stay_phone_key(new.phone),'') !~ '^[0-9]{7,15}$' then
      raise exception 'Complete phone, joining date and financial terms.'; end if;
    if new.advance_amount=0 and tg_op='INSERT' then
      if reason is null then raise exception 'Enter a hold reason.'; end if;
      new.hold_until:=now()+interval '24 hours';
    elsif new.advance_amount>prior then
      if new.advance_amount<ceil(((new.move_in_terms->>'monthlyRent')::numeric+(new.move_in_terms->>'admissionFee')::numeric+(new.move_in_terms->>'depositAmount')::numeric)/2)
        and opts->>'accepted' is distinct from 'true' then raise exception 'Confirm reduced advance.'; end if;
      new.hold_until:=null; new.payment_submission:=null;
    end if;
    new.admission_details:=opts->'details';
    new.booking_log:=new.booking_log||jsonb_build_array(jsonb_build_object('at',now(),'by',auth.uid(),'reason',reason,
      'name',new.name,'phone',new.phone,'bed',new.bed_id,'arrival',new.expected_join_date,'terms',new.move_in_terms,'advance',new.advance_amount,
      'previous',case when changed then jsonb_build_object('name',old.name,'phone',old.phone,'bed',old.bed_id,'arrival',old.expected_join_date,'terms',old.move_in_terms) end));
  end if;
  return new;
end $$;
create trigger booking_payment_guard before insert or update on public.bookings for each row execute function public.guard_booking_payment();

create function public.manage_reservation(payload jsonb) returns public.bookings language plpgsql security invoker set search_path='' as $$
declare
 b public.bookings; k uuid:=(payload->>'id')::uuid; op text:=payload->>'action';
 h int:=(payload->>'hours')::int; amt numeric:=(payload->>'payment')::numeric;
 original uuid:=(payload->>'original')::uuid;
 submission boolean:=payload->>'submit'='true';
begin
 if op='save' then
   perform set_config('nivaops.booking_options',payload::text,true);
   if original is not null then
     select * into strict b from public.bookings where id=k and status='pending' for update;
     if coalesce(b.booking_log,'[]')<>coalesce(payload->'history','[]') then raise exception 'Booking changed. Refresh.';end if;
     if b.payment_submission is not null and (submission or amt is distinct from (b.payment_submission->>'amount')::numeric) then raise exception 'Review the submitted payment first.';end if;
   end if;
   b:=public.save_booking_receipt(k,original,(payload->>'room')::uuid,(payload->>'bed')::uuid,(payload->>'joining')::date,
      payload->>'name',payload->>'phone',(payload->>'rent')::numeric,(payload->>'fee')::numeric,(payload->>'deposit')::numeric,
      (payload->>'due')::integer,(payload->>'expected')::numeric,case when submission then 0 else amt end,payload->>'method',payload->>'reference',(payload->>'accepted')::boolean);
   if submission and (amt<=0 or amt> (payload->>'rent')::numeric+(payload->>'deposit')::numeric+(payload->>'fee')::numeric-b.advance_amount) then raise exception 'Check submitted amount.'; end if;
   if submission and amt>0 then
     update public.bookings set payment_submission=jsonb_build_object('amount',amt,'method',payload->>'method','reference',payload->>'reference','by',auth.uid(),'at',now()) where id=k returning * into strict b;
   end if;
   return b;
 end if;
 select * into strict b from public.bookings where id=k for update;
 if public.is_org_owner_or_manager(b.organization_id) is not true then raise exception 'Manager required.';end if;
 if op='extend' and h in(6,12,24,48) and b.status='pending' and b.hold_until>now() then
   update public.bookings set hold_until=hold_until+make_interval(hours=>h),booking_log=booking_log||jsonb_build_array(jsonb_build_object('at',now(),'by',auth.uid(),'extension',h)) where id=k returning * into strict b;
 elsif op='reject' and b.payment_submission is not null and b.status='pending' then
   update public.bookings set booking_log=booking_log||jsonb_build_array(jsonb_build_object('rejected',payment_submission,'at',now(),'by',auth.uid())),payment_submission=null where id=k returning * into strict b;
 elsif op='refund' and b.status='cancelled' and b.refund_due>0 and b.refund_expense_id is null and payload->>'method' in ('UPI','Cash','Bank transfer','Other') then
   insert into public.expenses(organization_id,property_id,category,amount,description,expense_date,payment_method,payment_reference,is_shared)
     values(b.organization_id,b.property_id,'misc',b.refund_due,'Booking refund · '||b.name,(now() at time zone 'Asia/Kolkata')::date,payload->>'method',payload->>'reference',false) returning id into b.refund_expense_id;
   update public.bookings set refund_expense_id=b.refund_expense_id where id=k returning * into strict b;
 elsif op='cancel' and b.status='pending' and b.bed_id=(payload->>'bed')::uuid and b.advance_amount=(payload->>'expected')::numeric
     and amt between 0 and b.advance_amount and nullif(trim(payload->>'reason'),'') is not null and b.payment_submission is null then
   update public.bookings set refund_due=amt where id=k;
   perform public.cancel_stay_booking(k,b.bed_id,payload->>'reason');
   select * into strict b from public.bookings where id=k;
 else raise exception 'Refresh and check the booking status.';end if;
 return b;
end $$;
revoke all on function public.manage_reservation(jsonb) from public,anon;
grant execute on function public.manage_reservation(jsonb) to authenticated;

create function public.expire_stay_holds() returns void language plpgsql security invoker set search_path='' as $$
declare b public.bookings;
begin
 for b in select * from public.bookings where status='pending' and hold_until<=now() and advance_amount=0 for update skip locked loop
   update public.bookings set status='cancelled',expired_at=now(),correction_reason='Unpaid booking hold expired' where id=b.id;
   update public.beds set status='available' where id=b.bed_id and status='reserved' and not exists(select from public.occupancies where bed_id=b.bed_id and status='active');
 end loop;
end $$;
revoke all on function public.expire_stay_holds() from public,anon,authenticated;
select cron.schedule('expire-stay-holds','* * * * *','select public.expire_stay_holds()');

create function public.admission_alerts() returns table(property_id uuid, resident text, kind text, deadline date, balance numeric)
language sql stable security invoker set search_path='' as $$
 select o.property_id,t.name::text,'ID pending',o.checked_in_on+1,0::numeric
 from public.occupancies o join public.tenants t on t.id=o.tenant_id
 where o.status='active' and o.checked_in_on is not null and nullif(t.id_photo_url,'') is null and o.created_at<=now()-interval '24 hours'
 union all
 select o.property_id,t.name::text,'Payment promised',o.promised_on,p.amount
 from public.occupancies o join public.tenants t on t.id=o.tenant_id join public.payment_records p on p.occupancy_id=o.id
 where o.promised_on<=(now() at time zone 'Asia/Kolkata')::date+1 and p.month=to_char(o.start_date,'YYYY-MM') and p.status='unpaid' and p.amount>0
$$;
revoke all on function public.admission_alerts() from public,anon;
grant execute on function public.admission_alerts() to authenticated;

CREATE OR REPLACE FUNCTION public.stayb_request(kind text, joining date, resident text, mobile text, info jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 if joining not between today and today+30 or kind not in ('ac','standard','elite')
 or info->>'accepted' is distinct from 'true' then raise exception 'Review date and contact details'; end if;
 perform pg_advisory_xact_lock(72199204);
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info);
end $function$
;
CREATE OR REPLACE FUNCTION public.stayb_payment_message(source_id uuid, admission boolean, pass text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ref uuid:=source_id; direct boolean:=admission;
  ticket public.stayb_payment_passes%rowtype;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  org uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
  guest text; mobile text; building text; vpa text; arrival date;
  rent numeric; fee numeric; deposit numeric; paid numeric; due numeric; total numeric;
  result jsonb; fingerprint bytea; secret text;
begin
  if pass is not null then
    select * into ticket from public.stayb_payment_passes
      where digest=sha256(convert_to(pass,'UTF8')) and expires>now();
    if not found then return null; end if;
    ref:=ticket.source_id; direct:=ticket.admission;
  elsif not public.finance_allowed(org,'stays') then
    raise exception 'Staff access required';
  end if;

  if direct then
    select t.name,t.phone,p.name,trim(p.upi_id),o.start_date,o.monthly_rent,
      coalesce(o.admission_fee,0),coalesce(o.deposit_amount,0),coalesce(o.booking_advance,0)+coalesce((select m.partial_total from public.payment_records m
        where m.occupancy_id=o.id and m.month=to_char(o.start_date,'YYYY-MM')),0)
    into guest,mobile,building,vpa,arrival,rent,fee,deposit,paid
    from public.occupancies o join public.properties p on p.id=o.property_id
      join public.tenants t on t.id=o.tenant_id
    where o.id=ref and o.status='active' and p.organization_id=org and t.organization_id=org
      and o.start_date=today and lower(o.payment_status::text)='unpaid'
      and not exists(select from public.payment_records m where m.occupancy_id=o.id
        and m.month=to_char(o.start_date,'YYYY-MM') and (m.status<>'unpaid' or coalesce(m.amount_collected,0)>0 or m.deduction_reason is not null));
  else
    select b.name,b.phone,p.name,trim(p.upi_id),b.expected_join_date,
      (b.move_in_terms->>'monthlyRent')::numeric,(b.move_in_terms->>'admissionFee')::numeric,
      (b.move_in_terms->>'depositAmount')::numeric,coalesce(b.advance_amount,0)
    into guest,mobile,building,vpa,arrival,rent,fee,deposit,paid
    from public.bookings b join public.properties p on p.id=b.property_id
    where b.id=ref and b.status='pending' and b.payment_submission is null and (b.hold_until is null or b.hold_until>now()) and b.organization_id=org and p.organization_id=org;
  end if;
  if arrival is null or arrival<today or rent is null or rent<=0 or fee is null or deposit is null or paid<0 then return null; end if;
  total:=rent+fee+deposit;
  if paid>total then return null; end if;
  due:=greatest(0,(case when direct then total else ceil(total/2) end)-paid);
  if not direct and paid>0 and exists(
    select from public.bookings b where b.id=ref and b.advance_history->-1->>'accepted'='true'
  ) then due:=0; end if;
  if vpa !~ '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$' then vpa:=null; end if;
  result:=jsonb_build_object('name',guest,'phone',mobile,'building',building,'arrival',arrival,
    'paid',paid,'due',due,'remaining',total-paid-due,'admission',direct,'sameDay',arrival=today,'upi',vpa);
  fingerprint:=sha256(convert_to(result::text,'UTF8'));
  if pass is not null then
    if ticket.snapshot<>fingerprint or due<=0 or vpa is null then return null; end if;
    return jsonb_build_object('due',due,'upi',vpa,'building',building);
  end if;
  if due>0 and vpa is not null then
    secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    delete from public.stayb_payment_passes where expires<=now();
    insert into public.stayb_payment_passes values(sha256(convert_to(secret,'UTF8')),ref,direct,fingerprint,now()+interval '24 hours');
  end if;
  if not direct then
    result:=result||jsonb_build_object('monthlyRent',rent,'roomType',(select case when b.room_id in ('5825567d-7db9-4cd8-9985-4abaf7832502','47a9cb5d-6730-44c2-a720-98bc0f6d3b39','f79a1f75-e848-46a3-8651-d362a554fecc') then 'AC' else 'Non-AC' end from public.bookings b where b.id=ref));
  end if;
  return result||jsonb_build_object('pass',secret);
end $function$
;
CREATE OR REPLACE FUNCTION public.admit_tenant_with_receipt(p_request uuid, p_input jsonb, p_receipt jsonb, p_previous uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  company uuid;
  property uuid := (p_input->>'propertyId')::uuid;
  joined date := (p_input->>'joinDate')::date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  bill_month text := to_char(joined,'YYYY-MM');
  receipt_day date := (p_receipt->>'date')::date;
  receipt_at timestamptz;
  received numeric := (p_receipt->>'amount')::numeric;
  expected numeric := (p_input->>'moveInCollection')::numeric-coalesce((p_input->>'bookingAdvance')::numeric,0);
  method text := p_receipt->>'method';
  reference_text text := nullif(btrim(p_receipt->>'reference'),'');
  stay jsonb;
  bill public.payment_records%rowtype;
  first_receipt jsonb;
  existing boolean;
begin
  select organization_id into company from public.properties where id=property;
  if auth.uid() is null or company is null
    or not coalesce(public.finance_allowed(company,'stays'),false)
    or not coalesce(public.finance_allowed(company,'collections'),false)
  then raise exception 'Stay and payment access required.' using errcode='42501'; end if;

  if p_request is null or joined is null or joined>today or bill_month<'2026-12'
    or public.is_org_owner_or_manager(company) is not true
    or expected is null or received is null or received<=0 or received>expected or received<>round(received,2)
    or method is null or method not in ('UPI','Cash','Bank transfer','Other')
    or receipt_day is null or receipt_day not between date '2026-12-01' and today
    or length(reference_text)>100
  then raise exception 'Check the direct move-in amount, payment method and receipt date.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  existing := exists(select from public.tenants where id=p_request);
  if not existing and bill_month<>to_char(today,'YYYY-MM') then
    raise exception 'Record payment separately for a move-in from an earlier month.';
  end if;

  p_input := p_input || jsonb_build_object('paymentStatus','Unpaid','paymentDate','');
  if p_previous is null then
    stay := public.admit_tenant(p_request,p_input);
  else
    stay := public.readmit_tenant(p_request,p_input,p_previous);
  end if;

  select * into strict bill from public.payment_records
    where occupancy_id=(stay->>'id')::uuid and tenant_id=p_request
      and property_id=property and month=bill_month for update;

  if existing then
    -- A retry can acknowledge the original receipt, never apply a second payment
    -- to an already admitted tenant, even if the amount or method was changed.
    first_receipt := bill.installments->0;
    if not coalesce(
      (first_receipt is not null
        and (first_receipt->>'amount')::numeric=received
        and first_receipt->>'method'=method
        and (first_receipt->>'reference') is not distinct from reference_text
        and ((first_receipt->>'at')::timestamptz at time zone 'Asia/Kolkata')::date=receipt_day)
      or (first_receipt is null and bill.status='paid' and bill.amount_collected=received
        and bill.receipt_method=method and bill.receipt_reference is not distinct from reference_text
        and (bill.paid_at at time zone 'Asia/Kolkata')::date=receipt_day), false)
    then raise exception 'Tenant already assigned. Check the saved payments before recording another receipt.'; end if;
  else
    if bill.status<>'unpaid' or bill.amount is distinct from expected then
      raise exception 'Move-in charges changed. Review the amount before saving.';
    end if;
    receipt_at := case when receipt_day=today then now() else
      (receipt_day+time '00:00') at time zone 'Asia/Kolkata' end;
    perform public.checked_rent_payment(bill.id,expected,received,receipt_at,method,reference_text,
      received<expected,null,false);
    select * into strict bill from public.payment_records where id=bill.id;
  end if;

  return stay || (
    select jsonb_build_object('payment_status',o.payment_status,'payment_date',o.payment_date,
      'paid_bill_month',o.paid_bill_month,
      'amount_collected',case when bill.status='paid' then coalesce(bill.amount_collected,0) else 0 end + bill.partial_total,
      'move_in_receipt_saved',true)
    from public.occupancies o where o.id=bill.occupancy_id
  );
end;
$function$
;
CREATE OR REPLACE FUNCTION public.admit_tenant(p_request uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_property uuid := (p_input->>'propertyId')::uuid;
  v_room uuid := (p_input->>'roomId')::uuid;
  v_bed uuid := (p_input->>'bedId')::uuid;
  v_booking uuid := (p_input->>'bookingId')::uuid;
  v_advance numeric := 0;
  v_stay uuid;
  v_org uuid;
  v_status text;
  v_result jsonb;
begin
  select organization_id into strict v_org from public.properties where id = v_property;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request::text, 0));
  if not exists (select 1 from public.tenants where id = p_request) then
    if (p_input->>'joinDate')::date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Cannot admit a future stay.';end if;
    perform pg_advisory_xact_lock(hashtextextended(v_org::text||public.stay_phone_key(p_input->>'phone'),0));
    if exists(select from public.find_stays_by_phone(v_property,p_input->>'phone') where current_stay) then raise exception 'Phone already belongs to a current tenant.';end if;
    select b.status into strict v_status
    from public.beds b join public.rooms r on r.id = b.room_id
    where b.id = v_bed and r.id = v_room and r.property_id = v_property
    for update of b;

    if v_booking is not null then
      update public.bookings
         set status = 'converted'
       where id = v_booking and property_id = v_property and room_id = v_room
         and expected_join_date<=(now() at time zone 'Asia/Kolkata')::date
         and public.stay_phone_key(phone)=public.stay_phone_key(p_input->>'phone')
         and lower(trim(name))=lower(trim(p_input->>'name'))
         and advance_amount=(p_input->>'bookingAdvance')::numeric
         and advance_amount<=(p_input->>'moveInCollection')::numeric
         and bed_id = v_bed and status = 'pending' and v_status = 'reserved'
       returning coalesce(advance_amount, 0) into v_advance;
      if not found then raise exception 'Booking changed. Reopen the booking before check-in.'; end if;
    elsif v_status <> 'available' or exists (
      select 1 from public.bookings where bed_id = v_bed and status = 'pending'
    ) then
      raise exception 'This bed is no longer available.';
    end if;

    insert into public.tenants (id, organization_id, property_id, name, phone, join_date, status)
    values (p_request, v_org, v_property, p_input->>'name', p_input->>'phone', (p_input->>'joinDate')::date, 'active');

    insert into public.occupancies (
      booking_id, booking_advance, tenant_id, property_id, room_id, bed_id, monthly_rent, payment_status, payment_date,
      start_date, rent_due_day, status, deposit_amount, deposit_status, admission_fee, move_in_collection
    ) values (
      v_booking, v_advance, p_request, v_property, v_room, v_bed, (p_input->>'monthlyRent')::numeric,
      coalesce(p_input->>'paymentStatus', 'Unpaid'), nullif(p_input->>'paymentDate', '')::date,
      (p_input->>'joinDate')::date, (p_input->>'rentDueDay')::integer, 'active',
      (p_input->>'depositAmount')::numeric,
      case when (p_input->>'depositAmount')::numeric > 0 then 'held' else 'none' end,
      (p_input->>'admissionFee')::numeric, (p_input->>'moveInCollection')::numeric
    ) returning id into v_stay;

    update public.occupancies set admission_details=p_input->'admissionDetails',promised_on=nullif(p_input->>'promisedOn','')::date,
      checked_in_on=(now() at time zone 'Asia/Kolkata')::date where id=v_stay;
    -- Only the new stay's move-in bill, if already created by the occupancy trigger.
    if v_advance > 0 then
      update public.payment_records
         set amount = greatest(0, (p_input->>'monthlyRent')::numeric
           + coalesce((p_input->>'admissionFee')::numeric, 0)
           + coalesce((p_input->>'depositAmount')::numeric, 0) - v_advance)
       where occupancy_id = v_stay and status = 'unpaid'
         and month = left(p_input->>'joinDate', 7);
    end if;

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
    and o.property_id = v_property and o.bed_id = v_bed and o.status = 'active'
    and o.booking_id is not distinct from v_booking;
  return v_result;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.finance_period(company uuid, period text, operation text DEFAULT 'view'::text, note text DEFAULT NULL::text, expected text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 first_day date; last_day date; result jsonb; latest nivaops_review.period_events%rowtype;
 manager boolean; locked boolean; fingerprint text;
begin
 if auth.uid() is null or not public.finance_allowed(company,'reports') then raise exception 'Owner or manager access required'; end if;
 manager:=coalesce(public.is_org_owner_or_manager(company),false);
 if period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or period<'2026-12' or period>to_char(today,'YYYY-MM') then raise exception 'Invalid reporting month'; end if;
 first_day:=(period||'-01')::date;
 last_day:=least(today,(first_day+interval '1 month - 1 day')::date);
 if operation<>'view' then
   if not manager or operation not in ('close','reopen') or period>=to_char(today,'YYYY-MM') then raise exception 'Only managers can change completed months'; end if;
   perform pg_advisory_xact_lock(hashtextextended(company::text, 512));
 end if;
 select * into latest from nivaops_review.period_events where org=company and ym=period order by seq desc limit 1;
 locked:=coalesce(latest.closed,false);
 if locked then result:=latest.snapshot;
 else
 with props as (select id,name from public.properties where organization_id=company and not coalesce(is_demo,false)),
 stays as (select o.*,f.included,exists(select from nivaops_review.reconciliation a where a.action='admission' and a.source_id=o.id) verified
   from public.occupancies o join props p on p.id=o.property_id left join public.stayb_food f on f.stay=o.id),
 weights as (
   select s.property_id,count(*) beds,count(*) filter(where included is null) unknown,
     count(*) filter(where included is not false and not (extension_no_food and d>=extension_from and d<coalesce(end_date,notice_end_date,last_day+1))) meals
   from stays s cross join lateral generate_series(greatest(s.start_date,first_day)::timestamp,least(last_day,coalesce(s.end_date-1,last_day))::timestamp,interval '1 day') d
   where s.status in ('active','ended') group by 1),
 bills as (
   select m.* from public.payment_records m join props p on m.property_id=p.id),
 cash as (
   select property_id,(paid_at at time zone 'Asia/Kolkata')::date as day,coalesce(amount_collected,amount) value,'receipts' kind
     from bills where status='paid'
   union all select coalesce((x->>'property')::uuid,property_id),((x->>'at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'receipts'
     from bills cross join lateral jsonb_array_elements(installments) x
   union all select b.property_id,((x->>'recorded_at')::timestamptz at time zone 'Asia/Kolkata')::date,(x->>'amount')::numeric,'advances'
     from public.bookings b join props p on p.id=b.property_id cross join lateral jsonb_array_elements(b.advance_history) x
     where not exists(select from nivaops_review.reconciliation a where a.source_id=b.id and a.action='test_booking')
   union all select property_id,date,amount,'other' from public.income_records where reversed_at is null and organization_id=company and property_id in (select id from props)
   union all select property_id,start_date,admission_fee,'fees' from stays where verified
   union all select property_id,start_date,deposit_amount,'deposits' from stays where verified),
 ledger as (
   select property_id,day,value,kind from cash where day between first_day and last_day and value>0),
 accrual as (
   select b.property_id,
     sum(b.amount+b.partial_total) gross,
     sum(case when b.status='paid' then b.amount-coalesce(b.amount_collected,b.amount) else 0 end) deductions,
     sum(case when b.status='unpaid' then b.amount else 0 end) outstanding,
     sum(case when s.start_date between first_day and last_day then
       case when s.verified then coalesce(s.admission_fee,0) else coalesce(s.booking_advance,0)-case when s.deposit_pre_accounted then 0 else coalesce(s.deposit_amount,0) end end
       else 0 end + case when to_char(s.extension_from,'YYYY-MM')=period then coalesce((s.checkout_summary->>'credit')::numeric,0) else 0 end) adjustments
   from bills b join stays s on s.id=b.occupancy_id where b.month=period group by 1)
 select jsonb_build_object(
   'properties',(select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'beds',coalesce(w.beds,0),'meals',coalesce(w.meals,0),'unknown',coalesce(w.unknown,0),
     'gross',a.gross,'deductions',a.deductions,'outstanding',a.outstanding,'adjustments',a.adjustments,
     'cancellations',(select coalesce(sum(advance_amount-refund_due),0) from public.bookings where property_id=p.id and status='cancelled' and cancelled_on between first_day and last_day),
     'forfeited',(select coalesce(sum(deposit_amount),0) from stays where property_id=p.id and deposit_status='forfeited' and (deposit_settled_at at time zone 'Asia/Kolkata')::date between first_day and last_day),
     'pending',(select count(*) from stays where property_id=p.id and status='ended' and deposit_status='held' and deposit_amount>0 and end_date<=last_day),
     'missing',(select count(*) from stays s where s.property_id=p.id and s.start_date<=last_day and coalesce(s.end_date,last_day+1)>first_day and s.status='active' and not exists(select from bills b where b.occupancy_id=s.id and b.month=period))
     ) order by p.id) from props p left join weights w on w.property_id=p.id left join accrual a on a.property_id=p.id),
   'cash',coalesce((select jsonb_agg(to_jsonb(l) order by l.day,l.property_id,l.kind,l.value) from ledger l),'[]'),
   'accruals',nivaops_review.service_costs(company,first_day),
   'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',id,'propertyId',property_id,'shared',is_shared,'category',case when exists(select from public.bookings z where z.refund_expense_id=expenses.id) then 'booking_refund' else category end,'description',description,'amount',amount,'expenseDate',expense_date,'scheduled',is_scheduled_payment,
       'opening',(select o.service_period from nivaops_review.opening_costs o where o.id=expenses.id and o.organization_id=company)) order by id)
     from public.expenses where organization_id=company and (property_id in (select id from props) or (property_id is null and is_shared)) and reversed_at is null and expense_date between first_day and last_day),'[]')
 ) into result;
 end if;
 fingerprint:=md5(result::text||coalesce(latest.seq,0)::text);
 if operation<>'view' then
   if expected is distinct from fingerprint or locked=(operation='close') then raise exception 'Report changed. Refresh and review again.'; end if;
   if nullif(trim(note),'') is null then raise exception 'Enter a reason.'; end if;
   locked:=not locked;
   insert into nivaops_review.period_events(org,ym,closed,actor,reason,snapshot)
     values(company,period,locked,auth.uid(),trim(note),result);
   return jsonb_build_object('closed',locked);
 end if;
 return result || jsonb_build_object('closed',locked,'manager',manager,'version',fingerprint,
 'history',(select jsonb_agg(jsonb_build_object('closed',closed,'date',event_at,'note',reason,'changes',(select count(*) from nivaops_review.reopened_changes where event_seq=seq)) order by seq desc) from nivaops_review.period_events where org=company and ym=period));
end $function$
;

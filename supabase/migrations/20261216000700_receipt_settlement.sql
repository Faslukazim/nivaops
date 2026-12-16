-- Preserve the original bill as amount + partial_total. The open amount
-- remains compatible with existing reminders. Only final receipts close bills.
alter table public.payment_records
  add column partial_total numeric(14,2) not null default 0 check(partial_total >= 0),
  add column installments jsonb not null default '[]' check(jsonb_typeof(installments)='array'),
  add column receipt_method text check(receipt_method in ('UPI','Cash','Bank transfer','Other')),
  add column receipt_reference varchar(100);

create function public.collect_rent_payment(
  bill uuid, expected numeric, received numeric, receipt_at timestamptz,
  method text, reference_text text, keep_due boolean, reason text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  r public.payment_records%rowtype;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  receipt_day date := (receipt_at at time zone 'Asia/Kolkata')::date;
  entry jsonb;
begin
  select * into r from public.payment_records where id=bill for update;
  if not found or r.status <> 'unpaid' or r.amount is distinct from expected
    or r.month < '2026-12' or not public.is_property_member(r.property_id) then
    raise exception 'Bill changed or unavailable. Refresh before recording payment.';
  end if;
  if received is null or received<=0 or received>r.amount or received<>round(received,2)
    or receipt_day is null or receipt_day not between date '2026-12-01' and today
    or method is null or method not in ('UPI','Cash','Bank transfer','Other')
    or length(reference_text)>100 or keep_due is null then
    raise exception 'Check the amount, payment method and receipt date.';
  end if;
  reason:=nullif(trim(reason),'');
  reference_text:=nullif(trim(reference_text),'');
  if keep_due then
    if received>=r.amount or reason is not null then raise exception 'Invalid partial payment.'; end if;
    entry:=jsonb_build_object('id',gen_random_uuid(),'amount',received,'at',receipt_at,
      'method',method,'reference',reference_text,'by',auth.uid(),'recorded_at',now(),'property',r.property_id);
    update public.payment_records set amount=amount-received,partial_total=partial_total+received,
      installments=installments||jsonb_build_array(entry),payment_link=null,payment_link_id=null
      where id=bill returning * into strict r;
  else
    if (received<r.amount) <> (reason is not null) then raise exception 'Confirm the deduction reason.'; end if;
    update public.payment_records set status='paid',paid_at=receipt_at,amount_collected=received,
      deduction_reason=reason,receipt_method=method,receipt_reference=reference_text
      where id=bill returning * into strict r;
    if r.month=to_char(today,'YYYY-MM') then
      update public.occupancies set payment_status='Paid',payment_date=today
        where id=r.occupancy_id and tenant_id=r.tenant_id and status='active';
      if not found then raise exception 'Stay changed. Refresh before collecting.'; end if;
    end if;
  end if;
  return jsonb_build_object('paidAt',r.paid_at,'amount',r.amount,'partialTotal',r.partial_total);
end $$;
revoke all on function public.collect_rent_payment from public,anon;
grant execute on function public.collect_rent_payment to authenticated;

-- Only new move-ins incur one-time charges. An advance is credited once.
create or replace function public.create_payment_record_on_occupancy()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  ym text := to_char(today,'YYYY-MM');
  due numeric:=new.monthly_rent;
begin
  if new.start_date>today or ym<'2026-12' then return new; end if;
  if to_char(new.start_date,'YYYY-MM')=ym then
    due:=due+coalesce(new.admission_fee,0)
      +case when new.deposit_pre_accounted then 0 else coalesce(new.deposit_amount,0) end
      -coalesce(new.booking_advance,0);
  end if;
  if due<0 then raise exception 'Advance exceeds move-in charges.'; end if;
  insert into public.payment_records(property_id,tenant_id,occupancy_id,month,amount,due_day,status,paid_at,amount_collected)
    values(new.property_id,new.tenant_id,new.id,ym,due,coalesce(new.rent_due_day,1),
      case when due=0 then 'paid' else 'unpaid' end,case when due=0 then now() end,case when due=0 then 0 end)
    on conflict(occupancy_id,month) do nothing;
  if due=0 then
    update public.occupancies set payment_status='Paid',payment_date=today where id=new.id;
  end if;
  return new;
end $$;

-- Transient input for quick bookings. The trigger moves it to that history entry.
alter table public.bookings add column advance_receipt jsonb;
CREATE OR REPLACE FUNCTION public.track_booking_advance()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare previous numeric:=0; meta jsonb;
begin
  meta:=coalesce(new.advance_receipt,nullif(current_setting('nivaops.receipt',true),'')::jsonb);
  new.advance_receipt:=null;
  if meta is not null and (coalesce(meta->>'method','') not in ('UPI','Cash','Bank transfer','Other')
     or length(meta->>'reference')>100) then raise exception 'Invalid payment details.'; end if;
  if tg_op='UPDATE' then
    previous:=coalesce(old.advance_amount,0);
    if current_user='postgres' and new.advance_amount is not distinct from old.advance_amount then
      return new;
    end if;
    new.advance_history:=old.advance_history;
    if old.status<>'pending' and previous<>coalesce(new.advance_amount,0) then
      raise exception 'Booking is closed.';
    end if;
  else
    new.advance_history:='[]';
  end if;
  if coalesce(new.advance_amount,0)<previous then raise exception 'Cannot reduce an advance.'; end if;
  if new.advance_amount>previous then
    new.advance_history:=new.advance_history || jsonb_build_array(jsonb_build_object(
      'accepted',coalesce((meta->>'accepted')::boolean,false),'method',meta->>'method','reference',nullif(trim(meta->>'reference'),''),'recorded_at',now(),'amount',new.advance_amount-previous));
  end if;
  return new;
end $function$
;

create function public.save_booking_receipt(
  p_id uuid, p_original_bed uuid, p_room uuid, p_bed uuid, p_join date, p_name text,
  p_phone text, p_rent numeric, p_fee numeric, p_deposit numeric, p_due integer,
  p_expected numeric, p_payment numeric, p_method text, p_reference text, p_accept boolean
) returns public.bookings language plpgsql security invoker set search_path='' as $$
declare saved public.bookings;
begin
  perform set_config('nivaops.receipt',jsonb_build_object('method',p_method,'reference',p_reference,'accepted',p_accept)::text,true);
  saved:=public.save_booking_with_advance(p_id,p_original_bed,p_room,p_bed,p_join,p_name,p_phone,
    p_rent,p_fee,p_deposit,p_due,p_expected,p_payment);
  perform set_config('nivaops.receipt','',true);
  return saved;
end $$;
revoke all on function public.save_booking_receipt from public,anon;
grant execute on function public.save_booking_receipt to authenticated;

-- Recompute the admission link after installments. Old QR snapshots expire on amount changes.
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
  elsif not exists(select from public.memberships where user_id=auth.uid() and organization_id=org) then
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
    where b.id=ref and b.status='pending' and b.organization_id=org and p.organization_id=org;
  end if;
  if arrival is null or arrival<today or rent is null or rent<=0 or fee is null or deposit is null or paid<0 then return null; end if;
  total:=rent+fee+deposit;
  if paid>total then return null; end if;
  due:=greatest(0,(case when arrival=today then rent else ceil(rent/2) end)+fee+deposit-paid);
  if not direct and arrival>today and paid>0 and exists(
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
  return result||jsonb_build_object('pass',secret);
end $function$
;

-- Tested booking payment-proof safety. Functions only; no existing operational rows mutated.
set local lock_timeout='4s';

CREATE OR REPLACE FUNCTION public.guard_booking_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      if old.payment_submission is not null then raise exception 'Review or reject the submitted payment before cancelling.'; end if;
      if current_user<>'postgres' and not manager then raise exception 'Manager approval required.'; end if;
      new.cancelled_on:=(now() at time zone 'Asia/Kolkata')::date;
      if prior>0 and (new.refund_due is null or new.refund_due not between 0 and prior) then raise exception 'Choose the refund amount before cancelling.'; end if;
      return new;
    end if;
    if old.hold_until<=now() then
      -- Only a manager's explicit review may alter a hold with proof after expiry.
      if old.payment_submission is null or not manager or new.status<>'pending'
        or row(old.name,old.phone,old.expected_join_date,old.property_id,old.room_id,old.bed_id,old.move_in_terms)
           is distinct from row(new.name,new.phone,new.expected_join_date,new.property_id,new.room_id,new.bed_id,new.move_in_terms)
        or not coalesce(
          (opts->>'review_submission'='true' and opts->>'verified'='true'
           and new.advance_amount=old.advance_amount+(old.payment_submission->>'amount')::numeric)
          or (new.advance_amount=old.advance_amount and new.payment_submission is null
              and opts->>'reject_submission'='true'), false)
      then raise exception 'Hold expired. Review the submitted payment or refresh bookings.'; end if;
    end if;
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
end $function$;

CREATE OR REPLACE FUNCTION public.manage_reservation(payload jsonb)
 RETURNS bookings
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 b public.bookings; k uuid:=(payload->>'id')::uuid; op text:=payload->>'action';
 h int:=(payload->>'hours')::int; amt numeric:=(payload->>'payment')::numeric;
 original uuid:=(payload->>'original')::uuid;
 submission boolean:=coalesce(payload->>'submit'='true',false);
 proof jsonb;
 review_ref text;
begin
 if op='save' then
   perform set_config('nivaops.booking_options',payload::text,true);
   if original is not null then
     select * into strict b from public.bookings where id=k and status='pending' for update;
     if coalesce(b.booking_log,'[]')<>coalesce(payload->'history','[]') then raise exception 'Booking changed. Refresh.';end if;
     if b.payment_submission is not null then
       proof:=b.payment_submission;
       if public.is_org_owner_or_manager(b.organization_id) is not true
          or submission or payload->>'verified' is distinct from 'true'
          or payload->>'submissionAt' is distinct from proof->>'at'
          or (payload->>'expected')::numeric is distinct from b.advance_amount
          or amt is null or amt='NaN'::numeric or amt<=0 or amt<>trunc(amt)
          or amt is distinct from (proof->>'amount')::numeric
          or amt+b.advance_amount> (b.move_in_terms->>'monthlyRent')::numeric+(b.move_in_terms->>'admissionFee')::numeric+(b.move_in_terms->>'depositAmount')::numeric
          or coalesce(proof->>'method','') not in ('UPI','Cash','Bank transfer','Other')
          or length(proof->>'reference')>100
       then raise exception 'Verify the exact current submitted payment before continuing.';end if;
       review_ref:=nullif(trim(proof->>'reference'),'');
       if b.bed_id is distinct from original
          or b.room_id is distinct from (payload->>'room')::uuid or b.bed_id is distinct from (payload->>'bed')::uuid
          or b.expected_join_date is distinct from (payload->>'joining')::date
          or trim(b.name) is distinct from trim(payload->>'name')
          or public.stay_phone_key(b.phone) is distinct from public.stay_phone_key(payload->>'phone')
          or b.move_in_terms is distinct from jsonb_build_object('monthlyRent',(payload->>'rent')::numeric,'admissionFee',(payload->>'fee')::numeric,'depositAmount',(payload->>'deposit')::numeric,'rentDueDay',(payload->>'due')::integer)
          or coalesce(b.admission_details,'{}'::jsonb) is distinct from coalesce(payload->'details','{}'::jsonb)
          or proof->>'method' is distinct from payload->>'method'
          or review_ref is distinct from nullif(trim(payload->>'reference'),'')
       then raise exception 'Verify the stored payment first; edit booking details separately.';end if;
       perform set_config('nivaops.booking_options',(payload||jsonb_build_object('review_submission',true,'details',b.admission_details))::text,true);
       perform set_config('nivaops.receipt',jsonb_build_object('method',proof->>'method','reference',review_ref,'accepted',coalesce((payload->>'accepted')::boolean,false))::text,true);
       -- No rescheduling or reallocation: this is an explicit receipt review only.
       update public.bookings set advance_amount=advance_amount+amt,
         booking_log=booking_log||jsonb_build_array(jsonb_build_object('verified_submission',proof,'at',now(),'by',auth.uid()))
       where id=k returning * into strict b;
       perform set_config('nivaops.receipt','',true);
       perform set_config('nivaops.booking_options','',true);
       return b;
     elsif payload->>'submissionAt' is not null then
       raise exception 'Payment already reviewed. Refresh bookings.';
     end if;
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
 elsif op='reject' and b.payment_submission is not null and b.status='pending' and payload->>'submissionAt' is not distinct from b.payment_submission->>'at' then
   perform set_config('nivaops.booking_options','{"reject_submission":true}',true);
   update public.bookings set booking_log=booking_log||jsonb_build_array(jsonb_build_object('rejected',payment_submission,'at',now(),'by',auth.uid())),payment_submission=null where id=k returning * into strict b;
   perform set_config('nivaops.booking_options','',true);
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
end $function$;

CREATE OR REPLACE FUNCTION public.expire_stay_holds()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare b public.bookings;
begin
 for b in select * from public.bookings where status='pending' and hold_until<=now() and advance_amount=0 and payment_submission is null for update skip locked loop
   update public.bookings set status='cancelled',expired_at=now(),correction_reason='Unpaid booking hold expired' where id=b.id;
   update public.beds set status='available' where id=b.bed_id and status='reserved' and not exists(select from public.occupancies where bed_id=b.bed_id and status='active');
 end loop;
end $function$;

create or replace function public.stayb_link_enquiry_booking() returns trigger
language plpgsql security definer set search_path='' as $$
declare f public.stayb_followups%rowtype;
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare is_ac boolean:=new.room_id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid);
begin
 if new.organization_id is distinct from org then return new;end if;
 if tg_op='UPDATE' then
   if old.status='pending' and new.status='cancelled' then
     -- Keep the completed enquiry and linked cancelled reservation in history.
     update public.stayb_followups set status='closed'
       where linked_booking_id=new.id and status='booked' returning * into f;
     if found and old.expired_at is null and new.expired_at is not null then
       -- Preserve the cancelled booking/lead in history; a fresh ID can be booked again.
       -- The existing open-source and phone/date unique indexes make requeue idempotent.
       insert into public.stayb_followups(organization_id,source,source_request_id,kind,contact_name,phone,room_type,beds,split_rooms,property_id,target_date,follow_on,status)
       values(f.organization_id,f.source,f.source_request_id,f.kind,f.contact_name,f.phone,f.room_type,f.beds,f.split_rooms,f.property_id,f.target_date,(now() at time zone 'Asia/Kolkata')::date,'waiting')
       on conflict do nothing;
     end if;
   end if;
   return new;
 end if;
 if new.status<>'pending' then return new;end if;
 -- Only the explicitly selected one-bed enquiry uses the booking's stable id.
 select * into f from public.stayb_followups where id=new.id and organization_id=org for update;
 if not found then return new;end if;
 if f.kind<>'enquiry' or f.beds<>1 or f.status not in ('waiting','offered') or f.linked_booking_id is not null
   or public.stay_phone_key(f.phone) is distinct from public.stay_phone_key(new.phone)
   or (f.property_id is not null and f.property_id<>new.property_id)
   or (f.room_type='ac' and not is_ac) or (f.room_type='nonac' and is_ac)
 then raise exception 'This enquiry changed. Reopen it before booking.';end if;
 update public.stayb_followups set status='booked',linked_booking_id=new.id where id=f.id;
 -- Also resolve the older website request if this follow-up was created from it.
 update public.stayb_requests set closed=true where id=f.source_request_id and not closed
   and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
   and coalesce(details->>'flow','') not like 'short_stay%';
 return new;
end $$;

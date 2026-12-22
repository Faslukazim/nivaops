-- Accept new v7 short-stay pricing policy without changing prior guest records or v6 support.
CREATE OR REPLACE FUNCTION public.stayb_drive_short_prepare(p_id uuid, p_kind text, p_joining date, p_resident text, p_mobile text, p_info jsonb, p_digest text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  existing stayb_admission_private.drive_short_uploads%rowtype;
  safe jsonb;
  checkout date;
  room text := p_info->>'room';
  food text := p_info->>'food';
  arrival_time text := p_info->>'arrivalTime';
begin
  if p_id is null or p_joining is null or p_joining not between d and d+7
   or length(btrim(coalesce(p_resident,''))) not between 2 and 100
   or coalesce(p_mobile,'') !~ '^[6-9][0-9]{9}$'
   or coalesce(p_digest,'') !~ '^[a-f0-9]{64}$'
   or room is null or room not in ('ac','nonac')
   or p_kind is distinct from (case when room='ac' then 'ac' else 'standard' end)
   or food is null or food not in ('with','without')
   or coalesce(p_info->>'flow','') not in ('short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
   or p_info->>'accepted' is distinct from 'true'
   or coalesce(arrival_time,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
   or coalesce(p_info->>'checkout','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise exception 'Review date and contact details' using errcode='22023'; end if;
  checkout := (p_info->>'checkout')::date;
  if checkout not between p_joining+1 and p_joining+7
  then raise exception 'Review the stay dates' using errcode='22023'; end if;
  safe := jsonb_build_object('kind',p_kind,'resident',btrim(p_resident),'info',
    jsonb_build_object('flow',p_info->>'flow','accepted',true,'room',room,'food',food,
    'arrivalTime',arrival_time,'checkout',checkout,'early',case when arrival_time<'10:00' then arrival_time end,'late',null));
  perform pg_advisory_xact_lock(72199204);
  select * into existing from stayb_admission_private.drive_short_uploads where id=p_id;
  if found then
    if (existing.phone,existing.joining,existing.payload,existing.digest) is distinct from (p_mobile,p_joining,safe,p_digest)
    then raise exception 'Upload retry differs' using errcode='22023'; end if;
    if existing.request_id is not null then return 'saved'; end if;
    if existing.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
    return 'ready';
  end if;
  if exists(select from public.stayb_requests r where r.phone=p_mobile and r.arrival=p_joining and not r.closed)
  then raise exception 'Already requested' using errcode='23505'; end if;
  if exists(select from stayb_admission_private.drive_short_uploads
    where phone=p_mobile and joining=p_joining and request_id is null and created_at>now()-interval '15 minutes')
  then raise exception 'Upload already in progress' using errcode='55P03'; end if;
  if ((select count(*) from stayb_admission_private.request_ids where uploaded_at>now()-interval '1 day') +
      (select count(*) from stayb_admission_private.drive_short_uploads where created_at>now()-interval '1 day'))>=40
    or (select count(*) from stayb_admission_private.drive_short_uploads where phone=p_mobile and created_at>now()-interval '1 day')>=5
    or (select count(*) from public.stayb_requests r where r.phone=p_mobile and r.created_at>now()-interval '1 day')>=5
  then raise exception 'Please contact management'; end if;
  insert into stayb_admission_private.drive_short_uploads(id,phone,joining,payload,digest)
    values(p_id,p_mobile,p_joining,safe,p_digest);
  return 'ready';
end $function$;

CREATE OR REPLACE FUNCTION stayb_admission_private.set_request_status(p_id uuid, p_status text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not stayb_admission_private.is_manager() then raise exception 'Manager access required'; end if;
  if p_status is null or p_status not in ('confirmed','declined','open') then
    raise exception 'Choose a valid request status';
  end if;

  update public.stayb_requests
  set closed=(p_status<>'open'),
      short_stay_resolution=nullif(p_status,'open'),
      short_stay_resolved_at=case when p_status<>'open' then now() end
  where id=p_id
    and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
    and details->>'flow' in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
    and ((not closed and p_status<>'open') or (closed and short_stay_resolution is not null and p_status='open'));

  return found;
end
$function$;

CREATE OR REPLACE FUNCTION stayb_admission_private.save_request_with_id(kind text, joining date, resident text, mobile text, info jsonb, id_base64 text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  bytes bytea;
  mime text;
  request uuid;
  room_type text := info->>'room';
  food text := info->>'food';
  checkout date;
  arrival_time text := info->>'arrivalTime';
begin
  if joining is null or joining not between d and d+7
    or length(btrim(coalesce(resident,''))) not between 2 and 100
    or coalesce(mobile,'') !~ '^[6-9][0-9]{9}$'
    or room_type is null or room_type not in ('ac','nonac')
    or kind is distinct from (case when room_type='ac' then 'ac' else 'standard' end)
    or food is null or food not in ('with','without')
    or coalesce(info->>'flow','') not in ('short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
    or info->>'accepted' is distinct from 'true'
    or coalesce(arrival_time,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(info->>'checkout','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then raise exception 'Review date and contact details' using errcode='22023'; end if;
  checkout:=(info->>'checkout')::date;
  if checkout not between joining+1 and joining+7 then
    raise exception 'Review the stay dates' using errcode='22023';
  end if;

  -- Same lock as stayb_request, so request creation and duplicate recovery stay consistent.
  perform pg_advisory_xact_lock(72199204);
  if exists(select from public.stayb_requests r
    where r.phone=mobile and r.arrival=joining and not r.closed) then
    raise exception 'Already requested' using errcode='23505';
  end if;
  if (select count(*) from stayb_admission_private.request_ids where uploaded_at>now()-interval '1 day')>=40
   or (select count(*) from public.stayb_requests r where r.phone=mobile and r.created_at>now()-interval '1 day')>=5
    then raise exception 'Please contact management' using errcode='P0001'; end if;
  if id_base64 is null or octet_length(id_base64)>6990508 then
    raise exception 'Choose a photo or PDF up to 5 MB' using errcode='22023';
  end if;
  bytes:=decode(id_base64,'base64');
  if octet_length(bytes) not between 12 and 5242880 then
    raise exception 'Choose a photo or PDF up to 5 MB' using errcode='22023';
  end if;
  mime:=case
    when substring(bytes from 1 for 3)=decode('ffd8ff','hex') then 'image/jpeg'
    when substring(bytes from 1 for 8)=decode('89504e470d0a1a0a','hex') then 'image/png'
    when substring(bytes from 1 for 5)=decode('255044462d','hex') then 'application/pdf'
    when substring(bytes from 1 for 4)=decode('52494646','hex')
     and substring(bytes from 9 for 4)=decode('57454250','hex') then 'image/webp'
  end;
  if mime is null then raise exception 'Unsupported ID file' using errcode='22023'; end if;

  perform public.stayb_request(kind,joining,resident,mobile,
    jsonb_build_object('flow',info->>'flow','accepted',true,'room',room_type,'food',food,
      'arrivalTime',arrival_time,'checkout',checkout,
      'early',case when arrival_time<'10:00' then arrival_time end,'late',null));
  update public.stayb_requests r set short_id_attached=true
    where r.phone=mobile and r.arrival=joining and not r.closed
    returning r.id into strict request;
  insert into stayb_admission_private.request_ids(request_id,content_type,proof) values(request,mime,bytes);
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_confirm_short_stay(p_request uuid, p_bed uuid, p_checkout timestamp without time zone, p_amount numeric, p_method text, p_reference text, p_receipt_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare req public.stayb_requests%rowtype;
declare existing public.stayb_short_stays%rowtype;
declare receipt public.income_records%rowtype;
declare company uuid; prop uuid; nights integer;
declare stayb constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare today date:=(now() at time zone 'Asia/Kolkata')::date;
declare ref text:=nullif(btrim(p_reference),'');
begin
 select p.id,p.organization_id into prop,company from public.beds b join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id where b.id=p_bed;
 if auth.uid() is null or company is distinct from stayb or public.is_org_owner_or_manager(company) is not true
 or not coalesce(public.finance_allowed(company,'stays'),false)
 or not coalesce(public.finance_allowed(company,'income'),false)
 then raise exception 'StayB stay and payment access required.' using errcode='42501';end if;
 if p_request is null or p_checkout is null or p_amount is null or p_amount='NaN'::numeric or p_amount<=0 or p_amount>100000 or p_amount<>round(p_amount,2)
 or p_method is null or p_method not in ('Cash','UPI','Bank transfer','Other') or length(ref)>100
 or p_receipt_date is null or p_receipt_date<date '2026-12-01' or p_receipt_date>today
 then raise exception 'Review actual amount, payment method and receipt date.' using errcode='22023'; end if;
 select * into req from public.stayb_requests where id=p_request for update;
 if not found or req.property_id not in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')
 or coalesce(req.details->>'flow','') not in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
 then raise exception 'Short-stay request unavailable.'; end if;
 select * into existing from public.stayb_short_stays where source_request_id=p_request;
 if found then
   select * into receipt from public.income_records where short_stay_request_id=p_request;
   if found and receipt.reversed_at is null and existing.bed_id=p_bed and existing.expected_checkout=p_checkout
      and receipt.amount=p_amount and receipt.date=p_receipt_date and receipt.short_stay_receipt_method=p_method
      and receipt.short_stay_receipt_reference is not distinct from ref
   then return existing.id; end if;
   raise exception 'This stay was already confirmed. Review the saved stay and Finance; no new payment was recorded.';
 end if;
 if req.closed then raise exception 'Reopen the request before checking in.';end if;
 if req.arrival is null or req.arrival>today then raise exception 'Confirm and assign only after the guest arrives.';end if;
 if p_checkout<=(now() at time zone 'Asia/Kolkata') then raise exception 'Choose a future checkout time.';end if;
 perform pg_advisory_xact_lock(hashtextextended(stayb::text||':short-phone:'||coalesce(public.stay_phone_key(req.phone),lower(btrim(req.full_name))),0));
 if ref is not null then perform pg_advisory_xact_lock(hashtextextended(stayb::text||':short-ref:'||p_method||':'||ref,0)); end if;
 if exists(select 1 from public.stayb_short_stays s where s.organization_id=stayb and s.checked_out_at is null
 and s.source_request_id is null and lower(btrim(s.guest_name))=lower(btrim(req.full_name))) then
 raise exception 'A matching short-stay guest is already on the grid. Review it before checking in again.'; end if;
 -- Detect potentially already-posted Day Guest receipts and require the owner to review instead of doubling income.
 if exists(select from public.income_records i where i.organization_id=stayb and i.type='day_guest' and i.reversed_at is null
   and ((ref is not null and i.short_stay_receipt_reference=ref and i.short_stay_receipt_method=p_method)
   or (i.date=p_receipt_date and i.amount=p_amount and (
       public.stay_phone_key(i.phone)=public.stay_phone_key(req.phone)
       or lower(btrim(i.name))=lower(btrim(req.full_name))))))
 then raise exception 'A matching Day Guest payment is already in Finance. Review it before recording again.'; end if;
 -- The existing check-in RPC locks and verifies the physical bed: no monthly or future reservations.
 perform public.stayb_grid_short_checkin(p_request,p_bed,req.full_name,p_checkout);
 update public.stayb_short_stays set source_request_id=p_request where id=p_request and source_request_id is null;
 if not found then raise exception 'Could not link the check-in to the request.'; end if;
 nights:=greatest(1,p_checkout::date-req.arrival);
 insert into public.income_records(id,organization_id,property_id,type,amount,date,days,daily_rate,name,phone,note,
 short_stay_request_id,short_stay_receipt_method,short_stay_receipt_reference)
 values(p_request,stayb,prop,'day_guest',p_amount,p_receipt_date,nights,p_amount/nights,req.full_name,req.phone,'Short stay',p_request,p_method,ref);
 update public.stayb_requests set closed=true,short_stay_resolution='confirmed',short_stay_resolved_at=now() where id=p_request;
 return p_request;
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_enquiry_inbox_counts()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object(
 'waiting',(select count(*) from public.stayb_followups where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and status in ('waiting','offered')),
 'short',(select count(*) from public.stayb_requests where not closed and details->>'flow' in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4','short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
 and property_id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4')),
 'monthly',(select count(m.id) from public.stayb_monthly_admissions m where m.submitted_at is not null and not exists(select from public.tenants t where t.id=m.id))
 ) where public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is true
$function$;

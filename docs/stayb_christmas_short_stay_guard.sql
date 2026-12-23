-- Reject new fully closed Christmas stays with food at all public intake paths.
-- Existing requests, historical pricing and previously prepared upload retries are unchanged.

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
  if food='with' and p_joining>=date '2026-12-24' and checkout<=date '2026-12-27'
  then raise exception 'Mess closed for these dates. Choose Without food.' using errcode='22023'; end if;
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

  if food='with' and joining>=date '2026-12-24' and checkout<=date '2026-12-27'
  then raise exception 'Mess closed for these dates. Choose Without food.' using errcode='22023'; end if;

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
 -- Only short-stay requests are affected. A prepared Drive upload may already
 -- be in progress; permit only its exact payload when completing as service_role.
 if info->>'flow' in ('short_stay_request_v2','short_stay_request_v3','short_stay_request_v4',
    'short_stay_request_v5','short_stay_request_v6','short_stay_request_v7')
   and info->>'food'='with' and joining>=date '2026-12-24'
   and info->>'checkout' between to_char(joining+1,'YYYY-MM-DD') and '2026-12-27'
   and not (
     coalesce(current_setting('role',true),'')='service_role'
     and exists(select from stayb_admission_private.drive_short_uploads job
       where job.phone=$4 and job.joining=$2 and job.request_id is null
       and job.created_at>now()-interval '15 minutes'
       and job.payload->>'kind'=$1 and job.payload->>'resident'=btrim($3)
       and job.payload->'info'=$5)
   )
 then raise exception 'Mess closed for these dates. Choose Without food.' using errcode='22023'; end if;
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info);
end $function$;

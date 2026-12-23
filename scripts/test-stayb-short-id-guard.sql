-- DISPOSABLE STAGING ONLY. Requires the original older staging schema; never run production.
\set ON_ERROR_STOP on

BEGIN;
-- Stage has an older trigger; use its exact current production definition for this rollback-only fixture.
CREATE OR REPLACE FUNCTION public.sync_property_total_beds()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_property_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT property_id INTO v_property_id FROM public.rooms WHERE id = OLD.room_id;
  ELSE
    SELECT property_id INTO v_property_id FROM public.rooms WHERE id = NEW.room_id;
  END IF;

  IF v_property_id IS NOT NULL THEN
    UPDATE public.properties
    SET total_beds = (
      SELECT COUNT(*)
      FROM public.beds b
      JOIN public.rooms r ON r.id = b.room_id
      WHERE r.property_id = v_property_id
        AND r.status = 'active'
    )
    WHERE id = v_property_id;
  END IF;

  RETURN NULL;
END;
$function$;
CREATE SCHEMA IF NOT EXISTS nivaops_review;
CREATE SCHEMA IF NOT EXISTS stayb_admission_private;
CREATE TABLE nivaops_review.finance_access(member uuid not null,rights text[] not null);
CREATE TABLE public.stayb_requests(
 id uuid primary key default gen_random_uuid(),property_id uuid not null references public.properties(id),
 plan text not null check(plan in ('standard','elite','ac')),arrival date not null,full_name text not null check(length(btrim(full_name)) between 2 and 100),
 phone text not null check(phone ~ '^[6-9][0-9]{9}$'),details jsonb not null check(jsonb_typeof(details)='object' and octet_length(details::text)<=3500),
 created_at timestamptz not null default now(),closed boolean not null default false,short_id_attached boolean not null default false,
 short_stay_resolution text check(short_stay_resolution in ('confirmed','declined')),short_stay_resolved_at timestamptz);
CREATE UNIQUE INDEX stayb_open_request ON public.stayb_requests(phone,arrival) WHERE NOT closed;
CREATE TABLE stayb_admission_private.drive_short_uploads(
 id uuid primary key,phone text not null,joining date not null,payload jsonb not null,digest text not null check(digest ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default now(),
 request_id uuid unique references public.stayb_requests(id) on delete restrict,removed_at timestamptz,file_id text unique check(file_id ~ '^[A-Za-z0-9_-]{10,150}$'));
CREATE TABLE stayb_admission_private.request_ids(
 request_id uuid primary key references public.stayb_requests(id) on delete cascade,content_type text not null check(content_type in ('image/jpeg','image/png','image/webp','application/pdf')),
 proof bytea not null check(octet_length(proof) between 12 and 5242880),uploaded_at timestamptz not null default now());
CREATE TABLE public.stayb_short_stays(
 id uuid primary key,organization_id uuid not null references public.organizations(id),property_id uuid not null references public.properties(id),
 bed_id uuid references public.beds(id),guest_name text not null check(length(btrim(guest_name)) between 2 and 100),
 checked_in_at timestamptz not null default now(),expected_checkout timestamp not null,checked_out_at timestamptz,
 source_request_id uuid unique references public.stayb_requests(id),meal_included boolean);
CREATE UNIQUE INDEX stayb_one_active_short_stay ON public.stayb_short_stays(bed_id) WHERE checked_out_at IS NULL;
ALTER TABLE public.income_records ADD COLUMN IF NOT EXISTS reversed_at timestamptz;
ALTER TABLE public.income_records ADD COLUMN IF NOT EXISTS short_stay_request_id uuid;
ALTER TABLE public.income_records ADD COLUMN IF NOT EXISTS short_stay_receipt_method text;
ALTER TABLE public.income_records ADD COLUMN IF NOT EXISTS short_stay_receipt_reference text;
-- Default OFF. Flip only after production Drive and current clients pass smoke tests.
create table stayb_admission_private.drive_cutover (
  singleton boolean primary key default true check (singleton),
  legacy_writes_blocked boolean not null default false
);
alter table stayb_admission_private.drive_cutover enable row level security;
revoke all on stayb_admission_private.drive_cutover from public, anon, authenticated;
insert into stayb_admission_private.drive_cutover default values;
grant usage on schema stayb_admission_private to anon, authenticated;

create function stayb_admission_private.drive_legacy_writes_open()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select not legacy_writes_blocked from stayb_admission_private.drive_cutover where singleton),false);
$$;
revoke all on function stayb_admission_private.drive_legacy_writes_open() from public;
grant execute on function stayb_admission_private.drive_legacy_writes_open() to anon, authenticated;

create function stayb_admission_private.block_legacy_request_id()
returns trigger language plpgsql set search_path='' as $$
begin
  if not stayb_admission_private.drive_legacy_writes_open()
    then raise exception 'Refresh the booking page before uploading ID' using errcode='55000'; end if;
  return new;
end $$;
revoke all on function stayb_admission_private.block_legacy_request_id() from public,anon,authenticated;
create trigger block_legacy_stayb_request_id_write before insert or update
  on stayb_admission_private.request_ids for each row execute function stayb_admission_private.block_legacy_request_id();


INSERT INTO auth.users(id,email,aud,role) VALUES
 ('f9200000-0000-4000-8000-000000000011','guard-owner@invalid.example','authenticated','authenticated'),
 ('f9200000-0000-4000-8000-000000000012','guard-outsider@invalid.example','authenticated','authenticated');
INSERT INTO public.organizations(id,name,approved) VALUES
 ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic StayB guard',true),
 ('f9200000-0000-4000-8000-000000000013','Synthetic outsider org',true) ON CONFLICT(id) DO NOTHING;
INSERT INTO public.memberships(organization_id,user_id,role) values
 ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','f9200000-0000-4000-8000-000000000011','owner'),
 ('f9200000-0000-4000-8000-000000000013','f9200000-0000-4000-8000-000000000012','owner');
INSERT INTO public.properties(id,organization_id,name,status) VALUES
 ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic StayB guard 1','active'),
 ('d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic StayB guard 2','active') ON CONFLICT(id) DO NOTHING;
INSERT INTO public.rooms(id,property_id,room_number,capacity,status) VALUES
 ('f9200000-0000-4000-8000-000000000020','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','TEST-GUARD',6,'active');
INSERT INTO public.beds(id,room_id,bed_number,status) VALUES
 ('f9200000-0000-4000-8000-000000000021','f9200000-0000-4000-8000-000000000020','1','available'),
 ('f9200000-0000-4000-8000-000000000022','f9200000-0000-4000-8000-000000000020','2','available'),
 ('f9200000-0000-4000-8000-000000000023','f9200000-0000-4000-8000-000000000020','3','available'),
 ('f9200000-0000-4000-8000-000000000024','f9200000-0000-4000-8000-000000000020','4','available'),
 ('f9200000-0000-4000-8000-000000000025','f9200000-0000-4000-8000-000000000020','5','available'),
 ('f9200000-0000-4000-8000-000000000026','f9200000-0000-4000-8000-000000000020','6','available');
CREATE OR REPLACE FUNCTION public.finance_allowed(company uuid, capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select from public.memberships m left join nivaops_review.finance_access a on a.member=m.id
   where m.user_id=auth.uid() and m.organization_id=company and
     (m.role='owner' or capability=any(a.rights)))
$function$;
CREATE OR REPLACE FUNCTION public.stay_phone_key(raw text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
  select case when left(ltrim(raw),1)<>'+' and digits ~ '^[0-9]{10}$' then '91' || digits
              when digits like '00%' then substr(digits,3)
              else digits end
  from (select regexp_replace(raw,'[^0-9]','','g') digits) normalized;
$function$;
CREATE OR REPLACE FUNCTION public.stayb_grid_short_checkin(p_id uuid, p_bed uuid, p_name text, p_checkout timestamp without time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare company uuid; property uuid; bed_status text; previous public.stayb_short_stays%rowtype;
declare current_local timestamp := now() at time zone 'Asia/Kolkata';
begin
 if p_id is null or p_bed is null or length(btrim(coalesce(p_name,''))) not between 2 and 100
   or p_checkout is null or p_checkout<=current_local or p_checkout>current_local+interval '7 days'
 then raise exception 'Enter the guest and expected checkout within 7 days.' using errcode='22023'; end if;
 select p.organization_id,p.id,b.status::text into company,property,bed_status from public.beds b
 join public.rooms r on r.id=b.room_id join public.properties p on p.id=r.property_id
 where b.id=p_bed and r.status='active' and p.status='active' for update of b;
 if not found or auth.uid() is null or company is distinct from 'd58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
   or public.is_org_owner_or_manager(company) is not true then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 select * into previous from public.stayb_short_stays where id=p_id;
 if found then
  if previous.bed_id=p_bed and previous.guest_name=btrim(p_name) and previous.expected_checkout=p_checkout and previous.checked_out_at is null then return p_id; end if;
  raise exception 'Short stay changed. Refresh and review before retrying.';
 end if;
 -- Pending monthly bookings remain in place. A joining date has no time,
 -- so protect the entire joining day and allow only earlier checkouts.
 if exists(select from public.occupancies where bed_id=p_bed and status='active')
    or exists(select from public.stayb_short_stays where bed_id=p_bed and checked_out_at is null)
 then raise exception 'Bed is already occupied. Choose another bed.'; end if;
 if bed_status='available' then
   if exists(select from public.bookings where bed_id=p_bed and status='pending') then
     raise exception 'Bed reservation changed. Refresh and choose again.'; end if;
 elsif bed_status='reserved' then
   if not exists(select from public.bookings where bed_id=p_bed and status='pending')
      or exists(select from public.bookings where bed_id=p_bed and status='pending'
        and (expected_join_date is null or expected_join_date<=p_checkout::date))
   then raise exception 'Short stay must end before the monthly joining date.'; end if;
 else raise exception 'Bed is unavailable. Choose another bed.'; end if;
 insert into public.stayb_short_stays(id,organization_id,property_id,bed_id,guest_name,expected_checkout)
   values(p_id,company,property,p_bed,btrim(p_name),p_checkout);
 update public.beds set status='occupied' where id=p_bed;
 return p_id;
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
 if (select count(*) from public.stayb_requests where created_at > now()-interval '1 hour') >= 50 then
 raise exception 'Please contact management'; end if;
 insert into public.stayb_requests(property_id,plan,arrival,full_name,phone,details)
 values(case when kind='standard' then 'ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid else 'd9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid end,
 kind,joining,trim(resident),mobile,info);
end $function$;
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
CREATE OR REPLACE FUNCTION public.stayb_short_request_with_id(kind text, joining date, resident text, mobile text, info jsonb, id_base64 text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select stayb_admission_private.save_request_with_id(kind,joining,resident,mobile,info,id_base64);
$function$;
CREATE OR REPLACE FUNCTION public.stayb_drive_short_finish(p_id uuid, p_file_id text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare job stayb_admission_private.drive_short_uploads%rowtype; request uuid;
begin
  perform pg_advisory_xact_lock(72199204);
  select * into job from stayb_admission_private.drive_short_uploads where id=p_id for update;
  if not found or coalesce(p_file_id,'') !~ '^[A-Za-z0-9_-]{10,150}$'
    then raise exception 'Upload not ready' using errcode='22023'; end if;
  if job.request_id is not null then
    if job.file_id is distinct from p_file_id then raise exception 'Different file for same upload' using errcode='22023'; end if;
    return 'saved';
  end if;
  if job.created_at<=now()-interval '15 minutes' then raise exception 'Restart upload' using errcode='22023'; end if;
  if exists(select from public.stayb_requests r where r.phone=job.phone and r.arrival=job.joining and not r.closed)
  then raise exception 'Already requested' using errcode='23505'; end if;
  perform public.stayb_request(job.payload->>'kind',job.joining,job.payload->>'resident',job.phone,job.payload->'info');
  update public.stayb_requests r set short_id_attached=true
    where r.phone=job.phone and r.arrival=job.joining and not r.closed returning r.id into strict request;
  update stayb_admission_private.drive_short_uploads set request_id=request,file_id=p_file_id where id=p_id;
  return 'saved';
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
REVOKE ALL ON FUNCTION public.stayb_drive_short_prepare(uuid,text,date,text,text,jsonb,text),public.stayb_drive_short_finish(uuid,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stayb_drive_short_prepare(uuid,text,date,text,text,jsonb,text),public.stayb_drive_short_finish(uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.stayb_confirm_short_stay(uuid,uuid,timestamp without time zone,numeric,text,text,date) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.stayb_confirm_short_stay(uuid,uuid,timestamp without time zone,numeric,text,text,date) TO authenticated;

-- Fixtures that genuinely existed before the candidate migration.
DO $pre$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date;
DECLARE info jsonb:=jsonb_build_object('flow','short_stay_request_v7','accepted',true,'room','nonac','food','without','arrivalTime','10:00','checkout',d+1);
BEGIN
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000001','standard',d,'Synthetic pending','9876543101',info,repeat('a',64))<>'ready' THEN RAISE EXCEPTION 'pending setup'; END IF;
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000002','standard',d,'Synthetic saved','9876543102',info,repeat('b',64))<>'ready' THEN RAISE EXCEPTION 'saved setup'; END IF;
 IF public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000002','synthetic_file_02')<>'saved' THEN RAISE EXCEPTION 'saved setup finish'; END IF;
 -- Old public short tags could bypass ID; create synthetic historical and open fixtures.
 PERFORM public.stayb_request('standard',d,'Synthetic historical','9876543103',info);
 PERFORM public.stayb_request('standard',d,'Synthetic missing ID','9876543104',info);
 PERFORM public.stayb_request('standard',d,'Synthetic flag only','9876543105',info);
 UPDATE public.stayb_requests SET short_id_attached=true WHERE phone='9876543105';
END $pre$;
SELECT set_config('request.jwt.claim.sub','f9200000-0000-4000-8000-000000000011',true);
DO $oldreceipt$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date;
DECLARE req uuid; got uuid;
BEGIN
 SELECT id INTO req FROM public.stayb_requests WHERE phone='9876543103';
 got:=public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000021',(d+1)+time '11:00',350,'Cash','old',d);
 IF got<>req THEN RAISE EXCEPTION 'old historical confirmation setup failed'; END IF;
END $oldreceipt$;
SELECT set_config('request.jwt.claim.sub','',true);
\ir ../supabase/migrations/20261223061349_stayb_short_stay_id_guard.sql
SET LOCAL ROLE anon;
DO $public$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date;
DECLARE flow text;
DECLARE info jsonb:=jsonb_build_object('flow','short_stay_request_v7','accepted',true,'room','nonac','food','without','arrivalTime','10:00','checkout',d+1);
DECLARE bytes text:=encode(decode('89504e470d0a1a0a00000000','hex'),'base64');
BEGIN
 PERFORM public.stayb_request('standard',d,'Synthetic generic','9876543110','{"accepted":true}'::jsonb);
 FOREACH flow IN ARRAY ARRAY['short_stay_v1','short_stay_request_v2','short_stay_request_v4','short_stay_request_v5','short_stay_request_v6','short_stay_request_v7','short_stay_request_v8'] LOOP
  BEGIN
   PERFORM public.stayb_request('standard',d,'Synthetic forged','9876543111',jsonb_set(info,'{flow}',to_jsonb(flow)));
   RAISE EXCEPTION 'protected flow was accepted: %',flow;
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE 'Submit your government ID%' THEN RAISE; END IF; END;
 END LOOP;
 BEGIN
   PERFORM stayb_admission_private.create_id_backed_short_request('standard',d,'Synthetic bypass','9876543111',info);
   RAISE EXCEPTION 'anon private helper allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Cached legacy v5 client still validates and stores real proof bytes while fence is off.
 PERFORM public.stayb_short_request_with_id('standard',d,'Synthetic legacy','9876543112',jsonb_set(info,'{flow}','"short_stay_request_v5"'),bytes);
 BEGIN
   PERFORM public.stayb_short_request_with_id('standard',d,'Synthetic malformed','9876543113',info,encode(convert_to('Malformed synthetic file','UTF8'),'base64'));
   RAISE EXCEPTION 'malformed proof accepted';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE 'Unsupported ID file%' THEN RAISE; END IF; END;
 BEGIN
   PERFORM public.stayb_short_request_with_id('standard',d,'Synthetic generic','9876543110',info,bytes);
   RAISE EXCEPTION 'generic conflict mislabeled as valid short stay';
 EXCEPTION WHEN SQLSTATE 'PST01' THEN NULL; END;
 BEGIN
   PERFORM public.stayb_short_request_with_id('standard',d,'Synthetic legacy','9876543112',info,bytes);
   RAISE EXCEPTION 'legacy duplicate inserted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
END $public$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $service$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date;
DECLARE info jsonb:=jsonb_build_object('flow','short_stay_request_v7','accepted',true,'room','nonac','food','without','arrivalTime','10:00','checkout',d+1);
BEGIN
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000001','standard',d,'Synthetic pending','9876543101',info,repeat('a',64))<>'ready' THEN RAISE EXCEPTION 'old pending retry'; END IF;
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000002','standard',d,'Synthetic saved','9876543102',info,repeat('b',64))<>'saved' THEN RAISE EXCEPTION 'old saved retry'; END IF;
 IF public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000001','synthetic_file_01')<>'saved' THEN RAISE EXCEPTION 'old pending completion'; END IF;
 IF public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000001','synthetic_file_01')<>'saved' THEN RAISE EXCEPTION 'idempotent finish'; END IF;
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000001','standard',d,'Synthetic pending','9876543101',info,repeat('a',64))<>'saved' THEN RAISE EXCEPTION 'lost response recovery'; END IF;
 BEGIN PERFORM public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000001','different_file_01'); RAISE EXCEPTION 'different file accepted';
 EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE 'Different file%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000003','standard',d,'Synthetic generic','9876543110',info,repeat('c',64));RAISE EXCEPTION 'generic conflict prepare accepted';
 EXCEPTION WHEN SQLSTATE 'PST01' THEN NULL; END;
 BEGIN PERFORM stayb_admission_private.create_id_backed_short_request('standard',d,'Synthetic direct helper','9876543111',info);RAISE EXCEPTION 'service private helper directly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000004','standard',d,'Synthetic modern','9876543114',info,repeat('d',64))<>'ready' THEN RAISE EXCEPTION 'modern prepare'; END IF;
 IF public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000004','synthetic_file_04')<>'saved' THEN RAISE EXCEPTION 'modern finish'; END IF;
 BEGIN PERFORM public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000005','standard',d,'Synthetic modern','9876543114',info,repeat('e',64));RAISE EXCEPTION 'modern duplicate created';
 EXCEPTION WHEN unique_violation THEN NULL;END;
 IF public.stayb_drive_short_prepare('f9200000-0000-4000-8000-000000000006','standard',d,'Synthetic race','9876543116',info,repeat('f',64))<>'ready' THEN RAISE EXCEPTION 'race prepare'; END IF;
END $service$;
RESET ROLE;
SET LOCAL ROLE anon;
SELECT public.stayb_request('standard',(now() at time zone 'Asia/Kolkata')::date,'Synthetic generic race','9876543116','{"accepted":true}'::jsonb);
RESET ROLE;
SET LOCAL ROLE service_role;
DO $race$
BEGIN
 BEGIN PERFORM public.stayb_drive_short_finish('f9200000-0000-4000-8000-000000000006','synthetic_file_06');RAISE EXCEPTION 'generic conflict finish accepted';
 EXCEPTION WHEN SQLSTATE 'PST01' THEN NULL; END;
END $race$;
RESET ROLE;
DO $preconfirm$
BEGIN
 IF NOT exists(select from public.stayb_requests r join stayb_admission_private.request_ids i on i.request_id=r.id where phone='9876543112' and r.short_id_attached) THEN RAISE EXCEPTION 'cached legacy compatibility failed'; END IF;
 IF NOT exists(select from public.stayb_requests r join stayb_admission_private.drive_short_uploads j on j.request_id=r.id where r.phone='9876543114' and j.file_id='synthetic_file_04' and r.short_id_attached) THEN RAISE EXCEPTION 'new Drive ID not linked'; END IF;
 IF exists(select from public.stayb_requests where phone in ('9876543111','9876543113')) THEN RAISE EXCEPTION 'rejected request wrote rows'; END IF;
 IF (select legacy_writes_blocked from stayb_admission_private.drive_cutover where singleton) THEN RAISE EXCEPTION 'legacy fence changed'; END IF;
END $preconfirm$;
SELECT set_config('request.jwt.claim.sub','f9200000-0000-4000-8000-000000000012',true);
DO $outsider$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date; req uuid;
BEGIN
 SELECT id INTO req FROM public.stayb_requests WHERE phone='9876543114';
 BEGIN PERFORM public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000022',(d+1)+time '11:00',350,'Cash','out',d);RAISE EXCEPTION 'outsider confirmation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $outsider$;
SELECT set_config('request.jwt.claim.sub','f9200000-0000-4000-8000-000000000011',true);
DO $owner$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date;
DECLARE req uuid; p text; got uuid;
BEGIN
 -- Existing confirmed receipt still recoverable despite missing ID.
 SELECT id INTO req FROM public.stayb_requests WHERE phone='9876543103';
 IF public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000021',(d+1)+time '11:00',350,'Cash','old',d)<>req THEN RAISE EXCEPTION 'historical retry failed'; END IF;
 FOREACH p IN ARRAY ARRAY['9876543104','9876543105'] LOOP
  SELECT id INTO req FROM public.stayb_requests WHERE phone=p;
  BEGIN PERFORM public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000022',(d+1)+time '11:00',350,'Cash','missing',d);RAISE EXCEPTION 'ID-less confirmation accepted: %',p;
  EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM NOT LIKE 'Government ID is missing%' THEN RAISE; END IF; END;
 END LOOP;
 SELECT id INTO req FROM public.stayb_requests WHERE phone='9876543114';
 got:=public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000022',(d+1)+time '11:00',350,'UPI','modern',d);
 IF got<>req THEN RAISE EXCEPTION 'valid Drive confirm failed'; END IF;
 IF (select count(*) from public.income_records where short_stay_request_id=req)<>1 THEN RAISE EXCEPTION 'modern duplicate payment'; END IF;
 UPDATE stayb_admission_private.drive_short_uploads SET file_id=null,removed_at=now() WHERE request_id=req;
 UPDATE public.stayb_requests SET short_id_attached=false WHERE id=req;
 IF public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000022',(d+1)+time '11:00',350,'UPI','modern',d)<>req THEN RAISE EXCEPTION 'archived proof retry failed'; END IF;
 IF (select count(*) from public.income_records where short_stay_request_id=req)<>1 THEN RAISE EXCEPTION 'retry duplicate payment'; END IF;
 SELECT id INTO req FROM public.stayb_requests WHERE phone='9876543112';
 IF public.stayb_confirm_short_stay(req,'f9200000-0000-4000-8000-000000000023',(d+1)+time '11:00',350,'Cash','legacy',d)<>req THEN RAISE EXCEPTION 'cached legacy valid confirmation failed'; END IF;
 -- Ordinary manual grid-only action remains unchanged, not a public form confirmation.
 IF public.stayb_grid_short_checkin('f9200000-0000-4000-8000-000000000099','f9200000-0000-4000-8000-000000000024','Synthetic manual',(d+1)+time '11:00')<>'f9200000-0000-4000-8000-000000000099'::uuid THEN RAISE EXCEPTION 'manual grid flow changed'; END IF;
END $owner$;
SELECT set_config('request.jwt.claim.sub','',true);
DO $final$
BEGIN
 IF (select count(*) from public.income_records where short_stay_request_id in(select id from public.stayb_requests where phone in ('9876543103','9876543104','9876543105','9876543114','9876543112')))<>3 THEN RAISE EXCEPTION 'unexpected receipt count'; END IF;
 IF (select count(*) from public.stayb_short_stays where source_request_id in(select id from public.stayb_requests where phone in ('9876543103','9876543104','9876543105','9876543114','9876543112')))<>3 THEN RAISE EXCEPTION 'unexpected stay count'; END IF;
 IF (select legacy_writes_blocked from stayb_admission_private.drive_cutover where singleton) THEN RAISE EXCEPTION 'legacy fence changed'; END IF;
 IF has_function_privilege('anon','stayb_admission_private.create_id_backed_short_request(text,date,text,text,jsonb)','EXECUTE') OR has_function_privilege('service_role','stayb_admission_private.create_id_backed_short_request(text,date,text,text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'unsafe helper grants'; END IF;
END $final$;
SELECT 'Short-stay ID guard compatibility staging assertions passed' AS result;
ROLLBACK;

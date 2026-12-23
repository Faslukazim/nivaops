-- Run ONLY on disposable staging with no stayb_followups table. Never production.
\set ON_ERROR_STOP on

BEGIN;
CREATE SCHEMA IF NOT EXISTS nivaops_review;
CREATE TABLE public.stayb_followups(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null, source text not null, source_request_id uuid,
 kind text not null, contact_name text not null, phone text not null, occupancy_id uuid, room_label text, room_type text not null,
 beds integer not null, split_rooms boolean not null default false, property_id uuid, target_date date not null,
 follow_on date not null, status text not null default 'waiting', created_at timestamptz not null default now(),linked_booking_id uuid);
CREATE UNIQUE INDEX stayb_followups_open_enquiry ON public.stayb_followups(organization_id,phone,target_date) WHERE kind='enquiry' and status in ('waiting','offered');
CREATE TABLE nivaops_review.stayb_website_enquiry_limits(bucket timestamptz not null,client_digest text not null,hits integer not null,primary key(bucket,client_digest));
INSERT INTO auth.users(id,email,aud,role) VALUES
 ('f9000000-0000-4000-8000-000000000011','revision-owner@invalid.example','authenticated','authenticated'),
 ('f9000000-0000-4000-8000-000000000012','revision-outsider@invalid.example','authenticated','authenticated');
INSERT INTO public.organizations(id,name,approved) VALUES
 ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic StayB audit',true),
 ('f9000000-0000-4000-8000-000000000013','Synthetic outsider org',true)
 ON CONFLICT(id) DO NOTHING;
INSERT INTO public.memberships(organization_id,user_id,role) values
 ('d58a3cb8-9b68-4947-b743-0da9f0e27a41','f9000000-0000-4000-8000-000000000011','owner'),
 ('f9000000-0000-4000-8000-000000000013','f9000000-0000-4000-8000-000000000012','owner');
CREATE OR REPLACE FUNCTION public.stayb_record_website_enquiry(p_name text, p_phone text, p_date date, p_beds integer, p_type text, p_split boolean, p_digest text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
  today date:=(now() at time zone 'Asia/Kolkata')::date;
  hour_bucket timestamptz:=date_trunc('hour',now());
  n text:=trim(p_name);
begin
  if n is null or char_length(n) not between 2 and 80 or n ~ '[[:cntrl:]]'
    or p_phone is null or p_phone !~ '^[1-9][0-9]{9,14}$'
    or p_date is null or p_date not between today and today+365
    or p_beds is null or p_beds not between 1 and 103
    or p_type is null or p_type not in ('ac','nonac','any')
    or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then return 'invalid';end if;

  delete from nivaops_review.stayb_website_enquiry_limits where bucket<now()-interval '2 days';
  insert into nivaops_review.stayb_website_enquiry_limits as q(bucket,client_digest,hits) values(hour_bucket,p_digest,1)
    on conflict(bucket,client_digest) do update set hits=q.hits+1 where q.hits<12;
  if not found then return 'rate';end if;
  insert into nivaops_review.stayb_website_enquiry_limits as q(bucket,client_digest,hits) values(hour_bucket,'all',1)
    on conflict(bucket,client_digest) do update set hits=q.hits+1 where q.hits<180;
  if not found then return 'rate';end if;

  -- The existing open enquiry key handles browser retries without overwriting a prior request.
  insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,room_type,beds,split_rooms,target_date,follow_on)
    values(org,'website','enquiry',n,p_phone,p_type,p_beds,coalesce(p_split,false) and p_beds>1,p_date,today)
    on conflict do nothing;
  return 'accepted';
end $function$;
REVOKE ALL ON FUNCTION public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) TO service_role;
\ir ../supabase/migrations/20261223055829_stayb_website_enquiry_revisions.sql
DO $setup$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date+2;
DECLARE f uuid;
BEGIN
 IF public.stayb_record_website_enquiry('Synthetic A','919876540001',d,2,'nonac',false,repeat('a',64)) <> 'accepted' THEN RAISE EXCEPTION 'first intake failed'; END IF;
 SELECT id INTO f FROM public.stayb_followups WHERE phone='919876540001';
 UPDATE public.stayb_followups SET status='offered',follow_on=d,property_id='f9000000-0000-4000-8000-000000000099' WHERE id=f;
 IF public.stayb_record_website_enquiry('Synthetic A','919876540001',d,2,'nonac',false,repeat('a',64)) <> 'accepted' THEN RAISE EXCEPTION 'exact retry rejected'; END IF;
 IF EXISTS(select from nivaops_review.stayb_website_enquiry_revisions where followup_id=f) THEN RAISE EXCEPTION 'exact retry created revision'; END IF;
 IF public.stayb_record_website_enquiry('Synthetic A','919876540001',d,8,'ac',true,repeat('a',64)) <> 'accepted' THEN RAISE EXCEPTION 'changed intake rejected'; END IF;
 IF public.stayb_record_website_enquiry('Synthetic A','919876540001',d,8,'ac',true,repeat('a',64)) <> 'accepted' THEN RAISE EXCEPTION 'changed retry rejected'; END IF;
 IF (select count(*) from nivaops_review.stayb_website_enquiry_revisions where followup_id=f)<>1 THEN RAISE EXCEPTION 'changed duplicate revision'; END IF;
 IF (select beds from public.stayb_followups where id=f)<>2 OR (select status from public.stayb_followups where id=f)<>'offered' OR (select room_type from public.stayb_followups where id=f)<>'nonac' THEN RAISE EXCEPTION 'original offered requirements changed'; END IF;
 IF (select follow_on from public.stayb_followups where id=f)<>(now() at time zone 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'review not due today'; END IF;
 -- A later revised website request, then a reversion to the original, both retained.
 PERFORM public.stayb_record_website_enquiry('Synthetic A','919876540001',d,3,'any',false,repeat('a',64));
 PERFORM public.stayb_record_website_enquiry('Synthetic A','919876540001',d,2,'nonac',false,repeat('a',64));
 IF (select count(*) from nivaops_review.stayb_website_enquiry_revisions where followup_id=f)<>3 THEN RAISE EXCEPTION 'reversion not preserved'; END IF;
 -- Separate offered lead with an existing booking; review must never mutate booking linkage.
 PERFORM public.stayb_record_website_enquiry('Synthetic B','919876540002',d,1,'nonac',false,repeat('b',64));
 UPDATE public.stayb_followups SET status='offered',linked_booking_id='f9000000-0000-4000-8000-000000000088' WHERE phone='919876540002';
 PERFORM public.stayb_record_website_enquiry('Synthetic B','919876540002',d,2,'ac',true,repeat('b',64));
END $setup$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000012',true);
DO $outsider$ BEGIN
 BEGIN PERFORM public.stayb_website_enquiry_revisions(null); RAISE EXCEPTION 'outsider read allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.stayb_review_website_enquiry_revision(1,'keep','{}'::jsonb); RAISE EXCEPTION 'outsider review allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $outsider$;
SELECT set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000011',true);
DO $owner$
DECLARE rows jsonb; a jsonb; b jsonb;
DECLARE current_a jsonb:='{"contact_name":"Synthetic A","room_type":"nonac","beds":2,"split_rooms":false}';
DECLARE current_b jsonb:='{"contact_name":"Synthetic B","room_type":"nonac","beds":1,"split_rooms":false}';
BEGIN
 rows:=public.stayb_website_enquiry_revisions(null);
 IF jsonb_array_length(rows)<>2 THEN RAISE EXCEPTION 'expected two pending lead summaries'; END IF;
 select e into a from jsonb_array_elements(rows) e where e->'requested'->>'contact_name'='Synthetic A';
 select e into b from jsonb_array_elements(rows) e where e->'requested'->>'contact_name'='Synthetic B';
 IF (a->>'pending_count')::integer<>3 OR a->'requested'<>current_a THEN RAISE EXCEPTION 'latest reversion wrong'; END IF;
 IF (b->>'linked_booking')::boolean is not true THEN RAISE EXCEPTION 'booking not flagged'; END IF;
 BEGIN PERFORM public.stayb_review_website_enquiry_revision((a->>'id')::bigint-1,'apply',current_a); RAISE EXCEPTION 'stale revision applied';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'A newer update%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.stayb_review_website_enquiry_revision((a->>'id')::bigint,'apply','{}'); RAISE EXCEPTION 'stale current details applied';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Enquiry details changed%' THEN RAISE; END IF; END;
 BEGIN PERFORM public.stayb_review_website_enquiry_revision((b->>'id')::bigint,'apply',current_b); RAISE EXCEPTION 'linked booking flow applied';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'A booking is linked%' THEN RAISE; END IF; END;
 IF public.stayb_review_website_enquiry_revision((b->>'id')::bigint,'keep',current_b) IS NOT TRUE THEN RAISE EXCEPTION 'keep linked failed'; END IF;
 IF public.stayb_review_website_enquiry_revision((a->>'id')::bigint,'apply',current_a) IS NOT TRUE THEN RAISE EXCEPTION 'apply latest failed'; END IF;
 IF jsonb_array_length(public.stayb_website_enquiry_revisions(null))<>0 THEN RAISE EXCEPTION 'pending not cleared'; END IF;
END $owner$;
RESET ROLE;
DO $more$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date+2;
BEGIN
 IF (select count(*) from nivaops_review.stayb_website_enquiry_revisions where resolution='superseded')<>2 THEN RAISE EXCEPTION 'audit history lost';END IF;
 IF (select linked_booking_id from public.stayb_followups where phone='919876540002') IS DISTINCT FROM 'f9000000-0000-4000-8000-000000000088'::uuid THEN RAISE EXCEPTION 'linked booking changed'; END IF;
 -- Response-lost retry immediately after keep doesn't re-open review.
 PERFORM public.stayb_record_website_enquiry('Synthetic B','919876540002',d,2,'ac',true,repeat('b',64));
 IF (select count(*) from nivaops_review.stayb_website_enquiry_revisions where resolution='pending')<>0 THEN RAISE EXCEPTION 'recent keep retry reopened'; END IF;
 PERFORM public.stayb_record_website_enquiry('Synthetic A','919876540001',d,6,'ac',true,repeat('a',64));
END $more$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','f9000000-0000-4000-8000-000000000011',true);
DO $apply$
DECLARE item jsonb;
BEGIN
 item:=public.stayb_website_enquiry_revisions(null)->0;
 IF item->'requested'->>'beds'<>'6' THEN RAISE EXCEPTION 'expected six beds revision'; END IF;
 IF public.stayb_review_website_enquiry_revision((item->>'id')::bigint,'apply','{"contact_name":"Synthetic A","room_type":"nonac","beds":2,"split_rooms":false}') IS NOT TRUE THEN RAISE EXCEPTION 'apply changed fields failure'; END IF;
END $apply$;
RESET ROLE;
DO $final$
DECLARE d date:=(now() at time zone 'Asia/Kolkata')::date+2;
BEGIN
 IF (select beds from public.stayb_followups where phone='919876540001')<>6 OR (select room_type from public.stayb_followups where phone='919876540001')<>'ac' OR (select status from public.stayb_followups where phone='919876540001')<>'offered' OR (select property_id from public.stayb_followups where phone='919876540001') IS DISTINCT FROM 'f9000000-0000-4000-8000-000000000099'::uuid
 THEN RAISE EXCEPTION 'apply changed offer/reservation fields'; END IF;
 PERFORM public.stayb_record_website_enquiry('Synthetic A','919876540001',d,6,'ac',true,repeat('a',64));
 IF (select count(*) from nivaops_review.stayb_website_enquiry_revisions where resolution='pending')<>0 THEN RAISE EXCEPTION 'applied retry reopened'; END IF;
 UPDATE public.stayb_followups SET status='closed' WHERE phone='919876540001';
 PERFORM public.stayb_record_website_enquiry('Synthetic A','919876540001',d,1,'nonac',false,repeat('a',64));
 IF (select count(*) from public.stayb_followups where phone='919876540001')<>2 THEN RAISE EXCEPTION 'closed lead failed new intake'; END IF;
 IF has_function_privilege('anon','public.stayb_website_enquiry_revisions(uuid)','EXECUTE') OR has_function_privilege('anon','public.stayb_review_website_enquiry_revision(bigint,text,jsonb)','EXECUTE') OR has_table_privilege('authenticated','nivaops_review.stayb_website_enquiry_revisions','SELECT') THEN RAISE EXCEPTION 'unsafe grants'; END IF;
END $final$;
SELECT 'website enquiry revisions staging assertions passed' as result;
ROLLBACK;

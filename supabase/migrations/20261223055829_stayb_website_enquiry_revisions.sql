-- Preserve changed website submissions as reviewable revisions. Existing lead,
-- offer, and booking data are never overwritten by the public submission.
create table nivaops_review.stayb_website_enquiry_revisions (
  id bigint generated always as identity primary key,
  followup_id uuid not null references public.stayb_followups(id) on delete cascade,
  previous_payload jsonb not null check(jsonb_typeof(previous_payload)='object'),
  requested_payload jsonb not null check(jsonb_typeof(requested_payload)='object'),
  submitted_at timestamptz not null default clock_timestamp(),
  resolution text not null default 'pending' check(resolution in ('pending','applied','dismissed','superseded')),
  resolved_at timestamptz,
  resolved_by uuid,
  resolved_from jsonb
);
alter table nivaops_review.stayb_website_enquiry_revisions enable row level security;
revoke all on nivaops_review.stayb_website_enquiry_revisions from public,anon,authenticated;
revoke all on sequence nivaops_review.stayb_website_enquiry_revisions_id_seq from public,anon,authenticated;
create index stayb_website_enquiry_revisions_lead_idx on nivaops_review.stayb_website_enquiry_revisions(followup_id,id desc);
create index stayb_website_enquiry_revisions_pending_idx on nivaops_review.stayb_website_enquiry_revisions(followup_id,id desc) where resolution='pending';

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
  lead public.stayb_followups%rowtype;
  latest nivaops_review.stayb_website_enquiry_revisions%rowtype;
  proposal jsonb;
  current_payload jsonb;
  attempt integer;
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

  proposal:=jsonb_build_object('contact_name',n,'room_type',p_type,'beds',p_beds,
    'split_rooms',coalesce(p_split,false) and p_beds>1);
  -- Serialize retries for this one guest/date. Other channels still obey the
  -- unique open lead key; if its status changes between statements, retry once.
  perform pg_advisory_xact_lock(hashtextextended(org::text||':website-enquiry:'||p_phone||':'||p_date::text,0));
  for attempt in 1..2 loop
    insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,room_type,beds,split_rooms,target_date,follow_on)
      values(org,'website','enquiry',n,p_phone,p_type,p_beds,coalesce(p_split,false) and p_beds>1,p_date,today)
      on conflict (organization_id,phone,target_date) where (kind='enquiry' and status in ('waiting','offered')) do nothing
      returning * into lead;
    if found then return 'accepted'; end if;
    select * into lead from public.stayb_followups f
      where f.organization_id=org and f.phone=p_phone and f.target_date=p_date
        and f.kind='enquiry' and f.status in ('waiting','offered') for update;
    if found then exit; end if;
    if attempt=2 then raise exception 'The enquiry changed. Try again.'; end if;
  end loop;
  current_payload:=jsonb_build_object('contact_name',lead.contact_name,'room_type',lead.room_type,
    'beds',lead.beds,'split_rooms',lead.split_rooms);
  select * into latest from nivaops_review.stayb_website_enquiry_revisions r
    where r.followup_id=lead.id order by r.id desc limit 1;
  if found and latest.resolution='pending' then
    if latest.requested_payload=proposal then return 'accepted'; end if;
    -- A guest can revert to the original requirement; retain the new event.
  else
    if current_payload=proposal then return 'accepted'; end if;
    -- Protect a response-lost retry immediately after a manager review. Without
    -- a client request ID, a later repeat should be reviewed as renewed interest.
    if found and latest.requested_payload=proposal and latest.resolved_at>now()-interval '5 minutes'
    then return 'accepted'; end if;
  end if;
  insert into nivaops_review.stayb_website_enquiry_revisions(followup_id,previous_payload,requested_payload)
    values(lead.id,current_payload,proposal);
  update public.stayb_followups set follow_on=least(follow_on,today) where id=lead.id;
  return 'accepted';
end $function$;


-- Compact queue payload: latest pending revision per open StayB lead, and count.
create or replace function public.stayb_website_enquiry_revisions(p_followup_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare result jsonb;
begin
  if auth.uid() is null or public.is_org_owner_or_manager(org) is not true
    then raise exception 'StayB manager access required.' using errcode='42501'; end if;
  with ranked as (
    select r.id,r.followup_id,r.previous_payload,r.requested_payload,r.submitted_at,
      f.linked_booking_id is not null as linked_booking,
      count(*) over(partition by r.followup_id) as pending_count,
      row_number() over(partition by r.followup_id order by r.id desc) as seq
    from nivaops_review.stayb_website_enquiry_revisions r
    join public.stayb_followups f on f.id=r.followup_id
    where f.organization_id=org and f.kind='enquiry' and f.status in ('waiting','offered')
      and r.resolution='pending' and (p_followup_id is null or f.id=p_followup_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'followup_id',followup_id,
     'requested',requested_payload,'previous',previous_payload,'submitted_at',submitted_at,
     'pending_count',pending_count,'linked_booking',linked_booking) order by id desc),'[]'::jsonb)
  into result from ranked where seq=1;
  return result;
end $$;
revoke all on function public.stayb_website_enquiry_revisions(uuid) from public,anon;
grant execute on function public.stayb_website_enquiry_revisions(uuid) to authenticated;

-- Only an explicit manager action changes the original requirements. Neither
-- action changes offer/booking state, property, or linked booking. All prior
-- submitted revisions are retained as superseded for the audit trail.
create or replace function public.stayb_review_website_enquiry_revision(
  p_revision bigint,p_action text,p_expected jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare revision nivaops_review.stayb_website_enquiry_revisions%rowtype;
declare lead public.stayb_followups%rowtype;
declare current_payload jsonb;
declare now_day date:=(now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null or public.is_org_owner_or_manager(org) is not true
    then raise exception 'StayB manager access required.' using errcode='42501'; end if;
  if p_revision is null or p_action not in ('apply','keep') or p_action is null
    then raise exception 'Choose the latest enquiry update.' using errcode='22023'; end if;
  select f.* into lead from public.stayb_followups f
    join nivaops_review.stayb_website_enquiry_revisions r on r.followup_id=f.id
    where r.id=p_revision and f.organization_id=org and f.kind='enquiry'
      and f.status in ('waiting','offered') for update of f;
  if not found then raise exception 'Enquiry is no longer open. Refresh and review.'; end if;
  select * into revision from nivaops_review.stayb_website_enquiry_revisions r
    where r.followup_id=lead.id and r.resolution='pending' order by r.id desc limit 1;
  if not found or revision.id<>p_revision
    then raise exception 'A newer update arrived. Refresh and review.'; end if;
  current_payload:=jsonb_build_object('contact_name',lead.contact_name,'room_type',lead.room_type,
    'beds',lead.beds,'split_rooms',lead.split_rooms);
  if current_payload is distinct from p_expected
    then raise exception 'Enquiry details changed. Refresh and review.'; end if;
  if p_action='apply' then
    if lead.linked_booking_id is not null
      then raise exception 'A booking is linked. Review the booking separately before changing requirements.'; end if;
    update public.stayb_followups set contact_name=revision.requested_payload->>'contact_name',
      room_type=revision.requested_payload->>'room_type',beds=(revision.requested_payload->>'beds')::integer,
      split_rooms=(revision.requested_payload->>'split_rooms')::boolean,
      follow_on=least(follow_on,now_day) where id=lead.id;
  end if;
  update nivaops_review.stayb_website_enquiry_revisions r set
    resolution=case when r.id<>p_revision then 'superseded' when p_action='apply' then 'applied' else 'dismissed' end,
    resolved_at=clock_timestamp(),resolved_by=auth.uid(),resolved_from=current_payload
    where r.followup_id=lead.id and r.resolution='pending';
  return true;
end $$;
revoke all on function public.stayb_review_website_enquiry_revision(bigint,text,jsonb) from public,anon;
grant execute on function public.stayb_review_website_enquiry_revision(bigint,text,jsonb) to authenticated;

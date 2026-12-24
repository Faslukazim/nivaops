-- Notice preference only: existing rows unchanged; no receipt, cash movement or deposit settlement.
set local lock_timeout='4s';
alter table public.occupancies drop constraint occupancies_notice_deposit_action_check,
  add constraint occupancies_notice_deposit_action_check
  check (notice_deposit_action in ('returned','forfeited','later','adjusted'));


-- Additive enquiry metadata only. No automatic reservation or payment.
set local lock_timeout='4s';
alter table public.stayb_followups
 add column stay_type text not null default 'monthly',
 add column checkout_date date,
 add column ac_shift_followup_id uuid references public.stayb_followups(id) on delete set null,
 add column nonac_acceptance_at timestamptz,
 add column nonac_acceptance_by uuid,
 add constraint stayb_followups_stay_interval check(
   (stay_type='monthly' and checkout_date is null)
   or (stay_type='short' and kind='enquiry' and checkout_date is not null
       and checkout_date>target_date and checkout_date<=target_date+365 and linked_booking_id is null)
 );
grant update (checkout_date) on public.stayb_followups to authenticated;

CREATE OR REPLACE FUNCTION public.stayb_record_website_enquiry_v2(p_name text, p_phone text, p_date date, p_beds integer, p_type text, p_split boolean, p_digest text, p_stay_type text, p_checkout_date date)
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
    or p_stay_type is null or p_stay_type not in ('monthly','short')
    or (p_stay_type='monthly' and p_checkout_date is not null)
    or (p_stay_type='short' and (p_checkout_date is null or p_checkout_date<=p_date or p_checkout_date>p_date+365))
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
  if p_stay_type='short' then proposal:=proposal||jsonb_build_object('stay_type','short','checkout_date',p_checkout_date); end if;
  -- Serialize retries for this one guest/date. Other channels still obey the
  -- unique open lead key; if its status changes between statements, retry once.
  perform pg_advisory_xact_lock(hashtextextended(org::text||':website-enquiry:'||p_phone||':'||p_date::text,0));
  for attempt in 1..2 loop
    insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,room_type,beds,split_rooms,target_date,follow_on,stay_type,checkout_date)
      values(org,'website','enquiry',n,p_phone,p_type,p_beds,coalesce(p_split,false) and p_beds>1,p_date,today,p_stay_type,p_checkout_date)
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
  if lead.stay_type='short' then current_payload:=current_payload||jsonb_build_object('stay_type','short','checkout_date',lead.checkout_date); end if;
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



revoke all on function public.stayb_record_website_enquiry_v2(text,text,date,integer,text,boolean,text,text,date) from public,anon,authenticated;
grant execute on function public.stayb_record_website_enquiry_v2(text,text,date,integer,text,boolean,text,text,date) to service_role;

-- Existing cached websites/Edge builds keep sending the legacy monthly payload.
create or replace function public.stayb_record_website_enquiry(p_name text,p_phone text,p_date date,p_beds integer,p_type text,p_split boolean,p_digest text)
returns text language sql security invoker set search_path='' as $$
 select public.stayb_record_website_enquiry_v2(p_name,p_phone,p_date,p_beds,p_type,p_split,p_digest,'monthly',null::date)
$$;
revoke all on function public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) from public,anon,authenticated;
grant execute on function public.stayb_record_website_enquiry(text,text,date,integer,text,boolean,text) to service_role;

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
  if lead.stay_type='short' then current_payload:=current_payload||jsonb_build_object('stay_type','short','checkout_date',lead.checkout_date); end if;
  if current_payload is distinct from p_expected
    then raise exception 'Enquiry details changed. Refresh and review.'; end if;
  if p_action='apply' then
    if lead.linked_booking_id is not null
      then raise exception 'A booking is linked. Review the booking separately before changing requirements.'; end if;
    update public.stayb_followups set contact_name=revision.requested_payload->>'contact_name',
      room_type=revision.requested_payload->>'room_type',beds=(revision.requested_payload->>'beds')::integer,
      split_rooms=(revision.requested_payload->>'split_rooms')::boolean,
      stay_type=coalesce(revision.requested_payload->>'stay_type','monthly'),
      checkout_date=(revision.requested_payload->>'checkout_date')::date,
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
 if f.kind<>'enquiry' or f.stay_type<>'monthly' or f.beds<>1 or f.status not in ('waiting','offered') or f.linked_booking_id is not null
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

create or replace function public.stayb_vacancy_followups()
returns jsonb language sql stable security invoker set search_path='' as $$
with clock as (
  select (now() at time zone 'Asia/Kolkata')::date as today, now() at time zone 'Asia/Kolkata' as local_now
), props as (
  select id,name from public.properties
  where organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
    and status='active' and not coalesce(is_demo,false)
), active_stays as (
  select o.bed_id,count(*) as residents,max(o.notice_end_date) as notice_end_date
  from public.occupancies o join public.beds b on b.id=o.bed_id
    join public.rooms r on r.id=b.room_id join props p on p.id=r.property_id
  where o.status='active' group by o.bed_id
), candidates as (
  select distinct b.id as bed_id,r.id as room_id,r.room_number,p.name as property_name,r.property_id,
    r.id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid) as ac,
    case when ss.id is not null then ss.expected_checkout::date+1 when a.residents is null then c.today else a.notice_end_date+1 end as available_on,
    case when ss.id is not null and ss.expected_checkout<=c.local_now then 'relocate' when ss.id is not null then 'short' when a.residents is not null then 'notice' else 'free' end as vacancy_kind
  from public.rooms r join props p on p.id=r.property_id
    join public.beds b on b.room_id=r.id cross join clock c
    left join active_stays a on a.bed_id=b.id
    left join public.stayb_short_stays ss on ss.bed_id=b.id and ss.checked_out_at is null
  where r.status='active'
    and case when b.bed_number ~ '^[0-9]{1,4}$' then b.bed_number::integer between 1 and r.capacity else false end
    and ((b.status='available' and a.residents is null and ss.id is null)
      or (b.status='occupied' and a.residents=1 and ss.id is null and a.notice_end_date>=c.today)
      or (b.status='occupied' and a.residents is null and ss.id is not null))
    and not exists (select 1 from public.bookings k where k.bed_id=b.id and k.status='pending')
    and not exists (select 1 from public.stayb_short_stays extra where extra.bed_id=b.id and extra.checked_out_at is null and extra.id<>ss.id)
), matches as (
  select f.id,f.contact_name,f.kind,f.room_type,f.beds,f.split_rooms,f.target_date,f.status,f.property_id,f.follow_on,f.stay_type,f.checkout_date,
    coalesce(m.vacancy_kind,a.match_kind) as match_kind,
    coalesce(m.property_id,a.property_id) as match_property_id,coalesce(m.property_name,a.property_name) as match_property,
    case when m.vacancy_kind is not null then case when not f.split_rooms then m.room_number else null end else a.room_number end as match_room,
    coalesce(m.available_on,a.available_on,a.later_on) as match_available_on,
    case when m.vacancy_kind is not null then f.beds else a.on_target end as match_count,
    case when m.vacancy_kind is not null then m.free_count else a.free_count end as match_free_count,
    case when m.vacancy_kind is not null then f.beds else a.total_count end as match_total_count,
    a.later_on as match_later_on,
    a.separate_rooms as match_split,
    case when na.property_id is not null then jsonb_build_object('property_id',na.property_id,'property_name',na.property_name,'available_on',na.available_on,'room',na.room_number,'free_count',na.free_count,'count',f.beds,'split',f.split_rooms) end as nonac_alternative,
    f.created_at
  from public.stayb_followups f cross join clock c
  left join public.occupancies current_stay on f.kind='shift' and current_stay.id=f.occupancy_id and current_stay.status='active'
  left join lateral (
    select ranked.available_on,ranked.vacancy_kind,ranked.property_id,ranked.property_name,ranked.room_number,ranked.free_count
    from (
      select case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then c.today else b.available_on end as available_on,
        case when b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date) then 'relocate' else b.vacancy_kind end as vacancy_kind,b.property_id,b.property_name,b.room_number,
        row_number() over pool as bed_rank,
        count(*) filter(where b.vacancy_kind='free') over pool as free_count
      from candidates b
      where (b.available_on<=f.target_date or b.vacancy_kind in ('short','relocate'))
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.kind<>'shift' or (current_stay.id is not null and b.room_id<>current_stay.room_id))
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
      window pool as (
        partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
        order by (b.vacancy_kind='relocate' or (b.vacancy_kind='short' and b.available_on>f.target_date)),b.available_on,(b.vacancy_kind<>'free'),b.bed_id
        rows between unbounded preceding and current row
      )
    ) ranked
    where ranked.bed_rank=f.beds
    order by (ranked.vacancy_kind='relocate'),ranked.available_on,(ranked.vacancy_kind<>'free'),ranked.property_id,ranked.room_number
    limit 1
  ) m on f.target_date>=c.today and f.stay_type='monthly'
  -- A fallback is an opportunity to discuss, never a reservation. Only include
  -- real free beds or expected checkouts; don't promise relocation or combine buildings.
  left join lateral (
    with eligible as (
      select b.*,g.cohort,
        row_number() over(partition by b.property_id,g.cohort
          order by b.available_on,(b.vacancy_kind<>'free'),b.bed_id) as bed_rank
      from candidates b
      cross join lateral (values (b.room_id),(null::uuid)) g(cohort)
      where b.vacancy_kind in ('free','notice','short')
        and b.available_on<=f.target_date+7
        and (f.property_id is null or b.property_id=f.property_id)
        and (f.room_type='any' or (f.room_type='ac' and b.ac) or (f.room_type='nonac' and not b.ac))
    ), groups as (
      select property_id,property_name,cohort,min(room_number) as single_room,
        count(*) filter(where available_on<=f.target_date) as on_target,
        count(*) filter(where vacancy_kind='free' and available_on<=f.target_date) as free_count,
        count(*) as total_count,
        max(available_on) filter(where available_on<=f.target_date) as available_on,
        max(available_on) filter(where available_on>f.target_date) as later_on,
        count(distinct room_id)>1 as separate_rooms
      from eligible where bed_rank<=f.beds
      group by property_id,property_name,cohort
    ), ranked as (
      select *,case when on_target>=f.beds then 'alternative'
        when total_count>=f.beds then 'staged' else 'partial' end match_kind
      from groups where total_count>0
    )
    select property_id,property_name,case when not separate_rooms then single_room end room_number,
      on_target,free_count,total_count,available_on,later_on,separate_rooms,match_kind
    from ranked
    order by (on_target>=f.beds) desc,(on_target>0) desc,(total_count>=f.beds) desc,on_target desc,
      (not separate_rooms) desc,total_count desc,free_count desc,later_on nulls first,
      available_on,property_id,single_room
    limit 1
  ) a on m.vacancy_kind is null and f.kind='enquiry' and f.target_date>=c.today and f.stay_type='monthly'
  -- Short enquiries require a separate full-interval review; never expose a monthly
  -- availability/relocation promise or monthly booking action. For AC monthly
  -- enquiries only, show a distinct complete non-AC option if no exact AC match.
  left join lateral (
    select ranked.property_id,ranked.property_name,case when f.split_rooms then null else ranked.room_number end as room_number,
           ranked.available_on,ranked.free_count
    from (
      select b.*,row_number() over pool as bed_rank,
        count(*) filter(where b.vacancy_kind='free') over pool as free_count
      from candidates b
      where not b.ac and b.vacancy_kind in ('free','notice','short')
        and b.available_on<=f.target_date
        and (f.property_id is null or b.property_id=f.property_id)
      window pool as (
        partition by b.property_id,case when f.split_rooms then null::uuid else b.room_id end
        order by b.available_on,(b.vacancy_kind<>'free'),b.bed_id
        rows between unbounded preceding and current row
      )
    ) ranked
    where ranked.bed_rank=f.beds
    order by ranked.available_on,(ranked.vacancy_kind<>'free'),ranked.property_id,ranked.room_number
    limit 1
  ) na on f.kind='enquiry' and f.stay_type='monthly' and f.room_type='ac' and f.target_date>=c.today and m.vacancy_kind is null
  where f.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and f.status in ('waiting','offered')
  order by (coalesce(m.available_on,a.available_on,a.later_on) is null),f.target_date,f.created_at,f.id
  limit 100
)
select coalesce(jsonb_agg(to_jsonb(f)-'created_at'
  order by (f.match_available_on is null),f.target_date,f.created_at,f.id),'[]'::jsonb) from matches f;
$$;
revoke all on function public.stayb_vacancy_followups() from public, anon, authenticated, service_role;
grant execute on function public.stayb_vacancy_followups() to authenticated, service_role;



-- A guest accepting non-AC never becomes an AC booking automatically. After
-- actual check-in, an owner/manager can explicitly retain that AC preference as
-- a linked shift request. Preserve the original enquiry as closed history.
create or replace function public.stayb_keep_ac_shift_after_nonac_checkin(p_followup uuid,p_guest_accepted boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 lead public.stayb_followups%rowtype;
 staying public.occupancies%rowtype;
 candidate_ids uuid[];
 shift_id uuid;
 current_shift public.stayb_followups%rowtype;
 label text;
begin
 if auth.uid() is null or public.is_org_owner_or_manager(org) is not true then raise exception 'StayB manager access required.' using errcode='42501';end if;
 if p_guest_accepted is not true then raise exception 'Confirm the guest agreed to non-AC and still wants AC.' using errcode='22023';end if;
 select * into lead from public.stayb_followups where id=p_followup and organization_id=org for update;
 if not found or lead.kind<>'enquiry' or lead.stay_type<>'monthly' or lead.room_type<>'ac' or lead.beds<>1
   then raise exception 'Use this action for a single-bed monthly AC enquiry.';end if;
 if lead.ac_shift_followup_id is not null then return lead.ac_shift_followup_id;end if;
 if lead.status not in ('waiting','offered') or lead.linked_booking_id is not null
   or exists(select 1 from nivaops_review.stayb_website_enquiry_revisions r where r.followup_id=lead.id and r.resolution='pending')
   then raise exception 'Review the current enquiry and any guest updates before continuing.';end if;
 select array_agg(o.id) into candidate_ids from public.occupancies o
 join public.tenants t on t.id=o.tenant_id and t.organization_id=org
 join public.properties p on p.id=o.property_id and p.organization_id=org and not coalesce(p.is_demo,false)
 join public.rooms r on r.id=o.room_id and r.property_id=p.id and r.status='active'
 join public.beds b on b.id=o.bed_id and b.room_id=r.id and b.status='occupied'
 where o.status='active' and t.status='active' and p.status='active'
   and o.start_date between lead.target_date and today
   and (lead.property_id is null or lead.property_id=p.id)
   and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
   and public.stay_phone_key(t.phone)=public.stay_phone_key(lead.phone)
   and lower(regexp_replace(trim(t.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(trim(lead.contact_name),'[[:space:]]+',' ','g'));
 if coalesce(cardinality(candidate_ids),0)<>1 then raise exception 'No single verified active stay matches this guest and arrival. Confirm check-in first.';end if;
 select * into staying from public.occupancies where id=candidate_ids[1] and status='active' for update;
 if not found or staying.room_id in ('5825567d-7db9-4cd8-9985-4abaf7832502'::uuid,'47a9cb5d-6730-44c2-a720-98bc0f6d3b39'::uuid,'f79a1f75-e848-46a3-8651-d362a554fecc'::uuid) then
   raise exception 'Guest must have an active non-AC stay.';end if;
 select room_number into label from public.rooms where id=staying.room_id;
 -- Existing open-shift unique index serializes same-occupancy retries.
 insert into public.stayb_followups(organization_id,source,kind,contact_name,phone,occupancy_id,room_label,room_type,beds,split_rooms,property_id,target_date,follow_on)
 values(org,lead.source,'shift',lead.contact_name,lead.phone,staying.id,label,'ac',1,false,staying.property_id,today,today)
 on conflict (organization_id,occupancy_id) where kind='shift' and status in ('waiting','offered') do nothing
 returning id into shift_id;
 if not found then
  select * into current_shift from public.stayb_followups where organization_id=org and occupancy_id=staying.id and kind='shift' and status in ('waiting','offered') for update;
  if not found or current_shift.room_type<>'ac' then raise exception 'An existing room-shift request needs review.';end if;
  shift_id:=current_shift.id;
 end if;
 update public.stayb_followups set status='closed',ac_shift_followup_id=shift_id,nonac_acceptance_at=now(),nonac_acceptance_by=auth.uid() where id=lead.id;
 return shift_id;
end $$;
revoke all on function public.stayb_keep_ac_shift_after_nonac_checkin(uuid,boolean) from public,anon;
grant execute on function public.stayb_keep_ac_shift_after_nonac_checkin(uuid,boolean) to authenticated;


-- Distinct alternative-only match opens To do, not Waiting. No message side effects.
-- Existing owner push text remains generic (Check availability), no AC offer promise.
create or replace function nivaops_review.stayb_owner_push_snapshot()
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(x->>'id',jsonb_build_object(
   'beds',x->>'beds','type',x->>'room_type','arrival',x->>'target_date',
   'kind',coalesce(x->>'match_kind',case when jsonb_typeof(x->'nonac_alternative')='object' then 'nonac_alternative' end,'none'),
   'property',x->>'match_property','room',x->>'match_room','available',x->>'match_available_on',
   'count',coalesce(x->>'match_count',x#>>'{nonac_alternative,count}'),
   'free',coalesce(x->>'match_free_count',x#>>'{nonac_alternative,free_count}'),
   'total',coalesce(x->>'match_total_count',x#>>'{nonac_alternative,count}'),
   'later',x->>'match_later_on','split',x->>'match_split'
 )), '{}'::jsonb)
 from jsonb_array_elements(public.stayb_vacancy_followups()) x
 where x->>'kind'='enquiry' and (x->>'target_date')::date >= (now() at time zone 'Asia/Kolkata')::date
$$;
revoke all on function nivaops_review.stayb_owner_push_snapshot() from public,anon,authenticated,service_role;

-- A changed snapshot is not itself a reason to notify (e.g. an option worsened).
create or replace function nivaops_review.stayb_match_improved(old jsonb,new jsonb)
returns boolean language sql immutable set search_path='' as $$
  with rank as (
    select case old->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 when 'nonac_alternative' then 0.5 else 0 end before,
      case new->>'kind' when 'free' then 6 when 'notice' then 5 when 'short' then 5 when 'relocate' then 4 when 'alternative' then 3 when 'staged' then 2 when 'partial' then 1 when 'nonac_alternative' then 0.5 else 0 end after
  )
  select after>before or (after=before and after>0 and (
    coalesce((new->>'count')::int,0)>coalesce((old->>'count')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'free' is not null and (new->>'free')::int>(old->>'free')::int)
    or coalesce((new->>'total')::int,0)>coalesce((old->>'total')::int,case when before>=3 then (old->>'beds')::int else 0 end)
    or (old->>'available' is not null and new->>'available'<old->>'available')
    or (old->>'later' is not null and new->>'later'<old->>'later')
    or (old->>'split'='true' and new->>'split'='false')
  )) from rank
$$;
revoke all on function nivaops_review.stayb_match_improved(jsonb,jsonb) from public,anon,authenticated,service_role;


-- Narrow already-adjusted correction. No receipt or bill is written; an existing
-- current paid receipt and explicit coverage evidence are mandatory.
set local lock_timeout='4s';
create table nivaops_review.rent_cycle_adjustments (
 id uuid primary key, company uuid not null references public.organizations(id),
 stay uuid not null references public.occupancies(id),
 bill uuid not null references public.payment_records(id),
 old_day integer not null check(old_day between 1 and 28),
 new_day integer not null check(new_day between 1 and 28 and new_day<>old_day),
 coverage_start date not null, coverage_end date not null,
 paid_at timestamptz not null, evidence text not null check(length(btrim(evidence)) between 10 and 500),
 actor uuid not null, created_at timestamptz not null default now()
);
alter table nivaops_review.rent_cycle_adjustments enable row level security;
revoke all on nivaops_review.rent_cycle_adjustments from public,anon,authenticated;
create or replace function public.stayb_correct_verified_rent_cycle(
 p_request uuid,p_stay uuid,p_bill uuid,p_old_day integer,p_new_day integer,
 p_coverage_start date,p_coverage_end date,p_paid_at timestamptz,p_evidence text
) returns jsonb language plpgsql security definer set search_path='' as $fn$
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
    or p_old_day not between 1 and 28 or p_new_day not between 1 and 28 or p_new_day=p_old_day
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
 if p_coverage_start is distinct from first_day+(p_new_day-1)
    or p_coverage_end is distinct from (first_day+interval '1 month')::date+(p_new_day-1)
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
end $fn$;
revoke all on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) from public,anon;
grant execute on function public.stayb_correct_verified_rent_cycle(uuid,uuid,uuid,integer,integer,date,date,timestamptz,text) to authenticated;

-- DRAFT ONLY: audited existing-stay paperwork linkage; no historical data backfill.
set local lock_timeout='4s';
alter table public.stayb_monthly_admissions
 add column linked_stay_id uuid references public.occupancies(id),
 add column linked_at timestamptz,
 add column linked_by uuid,
 add column linked_id_attached boolean not null default false,
 add constraint stayb_monthly_link_consistency check (
  (linked_stay_id is null and linked_at is null and linked_by is null and not linked_id_attached)
  or (linked_stay_id is not null and linked_at is not null and linked_by is not null)
 );
-- Existing owner/manager RLS still governs list reads. No direct update grants.
grant select(linked_stay_id,linked_at,linked_id_attached) on public.stayb_monthly_admissions to authenticated;
create index stayb_monthly_linked_stay on public.stayb_monthly_admissions(linked_stay_id) where linked_stay_id is not null;

create or replace function public.stayb_monthly_attach_existing(p_form uuid,p_stay uuid,p_attach_id boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.stayb_monthly_admissions%rowtype; o public.occupancies%rowtype;
declare t public.tenants%rowtype; phone_key text; new_path text; did_attach boolean:=false;
declare org constant uuid:='d58a3cb8-9b68-4947-b743-0da9f0e27a41';
declare today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 if auth.uid() is null or not exists(select from public.memberships where user_id=auth.uid() and organization_id=org and role::text='owner')
 then raise exception 'StayB owner review required.' using errcode='42501';end if;
 if p_form is null or p_stay is null or p_attach_id is null then raise exception 'Choose a form, stay and ID preference.' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_form::text,0));
 select * into a from public.stayb_monthly_admissions where id=p_form and submitted_at is not null for update;
 if not found then raise exception 'Submitted admission unavailable.';end if;
 new_path:=org::text||'/monthly-id/'||p_form::text;
 if a.linked_stay_id is not null then
   if a.linked_stay_id is distinct from p_stay then raise exception 'This submission is already linked to another stay.';end if;
   -- An exact retry only reads the saved result, never adds a second ID or edits the tenant.
   select o1.tenant_id,t1.id_photo_url into o.tenant_id,t.id_photo_url from public.occupancies o1 join public.tenants t1 on t1.id=o1.tenant_id where o1.id=p_stay;
   return jsonb_build_object('status','already_linked','stay_id',p_stay,'tenant_id',o.tenant_id,
    'id_linked',a.linked_id_attached and t.id_photo_url is not distinct from new_path,
    'id_path',case when a.linked_id_attached and t.id_photo_url is not distinct from new_path then new_path end);
 end if;
 -- Form-before-check-in already uses the form ID as the tenant ID; never reuse its paperwork.
 if exists(select from public.tenants t1 where t1.id=p_form) then raise exception 'This form has already been assigned. Review admission history.';end if;
 phone_key:=public.stay_phone_key(a.phone);
 if coalesce(phone_key,'') !~ '^[0-9]{7,15}$' then raise exception 'Admission phone needs review.';end if;
 -- Match the normal admission phone lock and re-check the exact active stay under row locks.
 perform pg_advisory_xact_lock(hashtextextended(org::text||phone_key,0));
 select o1.* into o from public.occupancies o1
 join public.tenants t1 on t1.id=o1.tenant_id and t1.status='active' and t1.organization_id=org and t1.property_id=o1.property_id
 join public.properties p on p.id=o1.property_id and p.organization_id=org and p.status='active' and not coalesce(p.is_demo,false)
 join public.rooms r on r.id=o1.room_id and r.property_id=p.id and r.status='active'
 join public.beds b on b.id=o1.bed_id and b.room_id=r.id and b.status='occupied'
 where o1.id=p_stay and o1.status='active' and o1.start_date<=today and (o1.end_date is null or o1.end_date>=today)
 for update of o1,t1;
 if not found then raise exception 'The chosen stay is no longer active. Refresh and review.';end if;
 select * into strict t from public.tenants where id=o.tenant_id;
 if public.stay_phone_key(t.phone) is distinct from phone_key
 or lower(regexp_replace(btrim(t.name),'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(btrim(a.full_name),'[[:space:]]+',' ','g'))
 then raise exception 'Name or phone no longer matches. Review the original records.';end if;
 if (select count(*) from public.occupancies o2 join public.tenants t2 on t2.id=o2.tenant_id
     join public.properties p2 on p2.id=o2.property_id and p2.organization_id=org
     where o2.status='active' and t2.status='active' and t2.organization_id=org and public.stay_phone_key(t2.phone)=phone_key)<>1
 then raise exception 'More than one active stay uses this phone. Resolve the identity first.';end if;
 if p_attach_id and nullif(btrim(coalesce(t.id_photo_url,'')),'') is null then
    -- Only a saved private Drive ID reference is eligible. No document is copied or exposed.
    if coalesce(a.file_id,'') !~ '^[A-Za-z0-9_-]{10,150}$' then raise exception 'No saved private Drive ID. Link paperwork without attaching an ID.';end if;
    update public.tenants set id_photo_url=new_path where id=t.id and nullif(btrim(coalesce(id_photo_url,'')),'') is null;
    if not found then raise exception 'Tenant ID changed. Refresh and review.';end if;
    did_attach:=true;
 end if;
 update public.stayb_monthly_admissions set linked_stay_id=o.id,linked_at=now(),linked_by=auth.uid(),linked_id_attached=did_attach where id=p_form;
 return jsonb_build_object('status','linked','stay_id',o.id,'tenant_id',t.id,'id_linked',did_attach,
  'id_preserved',nullif(btrim(coalesce(t.id_photo_url,'')),'') is not null,
  'id_path',case when did_attach then new_path end);
end $$;
revoke all on function public.stayb_monthly_attach_existing(uuid,uuid,boolean) from public,anon;
grant execute on function public.stayb_monthly_attach_existing(uuid,uuid,boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.admit_monthly_form(p_request uuid, p_input jsonb, p_receipt jsonb DEFAULT NULL::jsonb, p_previous uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare company uuid;
declare source_phone text;
declare prior_link uuid;
declare stay jsonb;
declare path text;
declare tenant_property uuid := (p_input->>'propertyId')::uuid;
declare stayb constant uuid := 'd58a3cb8-9b68-4947-b743-0da9f0e27a41';
begin
 select organization_id into company from public.properties where id=tenant_property;
 if auth.uid() is null or company is distinct from stayb or public.is_org_owner_or_manager(company) is not true
 then raise exception 'StayB manager access required.' using errcode='42501'; end if;
 -- Share the form's idempotency lock with the attach-existing path.
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select a.phone,a.linked_stay_id into source_phone,prior_link from public.stayb_monthly_admissions a where a.id=p_request and a.submitted_at is not null;
 if prior_link is not null then raise exception 'This form is already linked to an existing stay. Review admission history.';end if;
 if not found or public.stay_phone_key(source_phone) is distinct from public.stay_phone_key(p_input->>'phone')
 then raise exception 'The admission phone does not match this tenant. Review the submitted form.'; end if;
 if p_receipt is not null then
  stay:=public.admit_tenant_with_receipt(p_request,p_input,p_receipt,p_previous);
 elsif p_previous is not null then
  stay:=public.readmit_tenant(p_request,p_input,p_previous);
 else
  stay:=public.admit_tenant(p_request,p_input);
 end if;
 update public.tenants set id_photo_url=coalesce(id_photo_url,stayb::text||'/monthly-id/'||p_request::text)
  where id=p_request and organization_id=stayb and public.stay_phone_key(phone)=public.stay_phone_key(source_phone)
  returning id_photo_url into path;
 if not found then raise exception 'Could not link the admission. Review the tenant and retry.'; end if;
 return jsonb_set(stay,'{tenant,id_photo_url}',to_jsonb(path),true);
end $function$;

create or replace function public.stayb_monthly_inbox(p_history boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
with access as (
 select public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid) as allowed,
 exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and role::text='owner') as owner
), forms as (
 select a.id,a.full_name,a.phone,a.emergency_name,a.emergency_phone,a.submitted_at,a.intake,
   a.linked_stay_id,a.linked_at,a.linked_id_attached,
   (a.linked_stay_id is not null or exists(select from public.tenants t where t.id=a.id)) as assigned,access.owner
 from public.stayb_monthly_admissions a cross join access
 where a.submitted_at is not null and access.allowed is true
 and (a.linked_stay_id is not null or exists(select from public.tenants t where t.id=a.id))=coalesce(p_history,false)
 order by a.submitted_at desc limit 100
), matched as (
 select f.*,
 case when f.assigned then case when f.linked_stay_id is not null then 'linked' else 'assigned' end
      when coalesce(m.hits,0)=0 then 'new'
      when not f.owner then 'owner_required'
      when m.hits<>1 then 'ambiguous'
      when m.exact_hits<>1 then 'name_mismatch'
      when m.candidate is null then 'stay_changed'
      else 'owner_review' end as link_status,
 case when not f.assigned and f.owner and m.hits=1 and m.exact_hits=1 then m.candidate end as link_candidate
 from forms f
 left join lateral (
  select count(*) hits,count(*) filter(where exact) exact_hits,
    (jsonb_agg(jsonb_build_object('stay_id',id,'name',name,'property',property_name,'room',room_number,'bed',bed_number,'joined',start_date,'has_id',has_id,'has_paperwork',has_paperwork)) filter(where exact and eligible))->0 candidate
  from (
    select o.id,t.name,p.name property_name,r.room_number,b.bed_number,o.start_date,
      nullif(btrim(coalesce(t.id_photo_url,'')),'') is not null has_id,
      exists(select from public.stayb_monthly_admissions prev where prev.submitted_at is not null and (prev.linked_stay_id=o.id or prev.id=t.id)) has_paperwork,
      lower(regexp_replace(btrim(t.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(btrim(f.full_name),'[[:space:]]+',' ','g')) exact,
      (p.status='active' and not coalesce(p.is_demo,false) and r.status='active' and b.status='occupied'
        and t.property_id=o.property_id and o.start_date<=(now() at time zone 'Asia/Kolkata')::date
        and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)) eligible
    from public.occupancies o join public.tenants t on t.id=o.tenant_id and t.status='active'
    join public.properties p on p.id=o.property_id and p.organization_id=t.organization_id
    left join public.rooms r on r.id=o.room_id and r.property_id=p.id
    left join public.beds b on b.id=o.bed_id and b.room_id=r.id
    where o.status='active' and t.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
      and coalesce(public.stay_phone_key(f.phone),'') ~ '^[0-9]{7,15}$'
      and public.stay_phone_key(t.phone)=public.stay_phone_key(f.phone)
  ) c
 ) m on not f.assigned
)
select coalesce(jsonb_agg(to_jsonb(m)-'owner' order by m.submitted_at desc),'[]'::jsonb) from matched m;
$$;
revoke all on function public.stayb_monthly_inbox(boolean) from public,anon;
grant execute on function public.stayb_monthly_inbox(boolean) to authenticated;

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
 'monthly',(select count(m.id) from public.stayb_monthly_admissions m where m.submitted_at is not null and m.linked_stay_id is null and not exists(select from public.tenants t where t.id=m.id))
 ) where public.is_org_owner_or_manager('d58a3cb8-9b68-4947-b743-0da9f0e27a41') is true
$function$;

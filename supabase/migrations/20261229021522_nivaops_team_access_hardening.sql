-- Strengthen existing workspace capabilities; no existing accounts, grants or business rows are changed.
-- This is deliberately organization-wide access. Per-property grants are a separate feature.
DO $guard$ BEGIN
 if md5(pg_get_functiondef('public.current_stay_meals(uuid)'::regprocedure)) is distinct from 'b19329bec0ab00fbf873ed155562089d' then raise exception 'current_stay_meals changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.ensure_stayb_monthly_rent(uuid)'::regprocedure)) is distinct from '6213317775c2342b3edd9e8a35f4b939' then raise exception 'ensure_stayb_monthly_rent changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.finance_staff(uuid,uuid,text[],text)'::regprocedure)) is distinct from 'd46d0e440916939a040224842ea7e892' then raise exception 'finance_staff changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.is_org_owner_or_manager(uuid)'::regprocedure)) is distinct from '5b9b3855049276c07e9e24f28fc03049' then raise exception 'is_org_owner_or_manager changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.stayb_announcement_admin(text,jsonb)'::regprocedure)) is distinct from '0de471b5adfdf55ab52bf01594e502ec' then raise exception 'stayb_announcement_admin changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.stayb_meal_admin(text,text,jsonb)'::regprocedure)) is distinct from '3a18786b77ea54b916da05e6eac61686' then raise exception 'stayb_meal_admin changed; review access migration'; end if;
 if md5(pg_get_functiondef('public.stayb_resident_portal_admin(text,uuid)'::regprocedure)) is distinct from '30d23f093b57ef85e08504d807f4f9cc' then raise exception 'stayb_resident_portal_admin changed; review access migration'; end if;
END $guard$;

CREATE OR REPLACE FUNCTION public.current_stay_meals(p_stay uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select f.included from public.occupancies o
  join public.stayb_food f on f.stay=o.id
  join public.properties p on p.id=o.property_id
  where o.id=p_stay and o.status='active' and (public.is_org_owner_or_manager(p.organization_id) or (public.finance_allowed(p.organization_id,'meals') and exists(select from public.memberships m where m.organization_id=p.organization_id and m.user_id=auth.uid() and m.role='manager')));
$function$;

CREATE OR REPLACE FUNCTION public.ensure_stayb_monthly_rent(p_property uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if not exists(select 1 from public.properties p where p.id=p_property
    and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid
    and p.status='active' and not coalesce(p.is_demo,false)) then
    return jsonb_build_object('handled',false);
  end if;
  if not public.is_property_member(p_property) then raise exception 'Property access required'; end if;
  if not (public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','stays') or public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','collections')) then return jsonb_build_object('handled',true,'skipped',true); end if;
  return nivaops_review.generate_stayb_rent_for_day(p_property,(now() at time zone 'Asia/Kolkata')::date)
    ||jsonb_build_object('handled',true);
end $function$;

CREATE OR REPLACE FUNCTION public.finance_staff(company uuid, target uuid DEFAULT NULL::uuid, permissions text[] DEFAULT NULL::text[], explanation text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 me public.memberships%rowtype;
 options text[]:=array['collections','expenses','income','stays','reports','adjust','audit','bills','meals','resident_access','communications'];
 prior text[];
 target_role text;
begin
 select * into strict me from public.memberships where organization_id=company and user_id=auth.uid();
 if target is not null then
   if me.role<>'owner' or permissions is null or not permissions <@ options or cardinality(permissions)>cardinality(options) or array_position(permissions,null) is not null
      or nullif(trim(explanation),'') is null or length(trim(explanation))>500 then
     raise exception 'Only the owner can change permissions. Give a reason.';
   end if;
   select role::text into target_role from public.memberships where id=target and organization_id=company and role<>'owner' for update;
   if not found then raise exception 'Choose a staff member of this organization.';end if;
   if permissions && array['meals','resident_access','communications']::text[] and (target_role<>'manager' or not 'stays'=any(permissions)) then raise exception 'These permissions require a manager with stay access.';end if;
   permissions:=array(select distinct x from unnest(permissions) x order by x);
   select rights into prior from nivaops_review.finance_access where member=target;
   insert into nivaops_review.finance_access values(target,permissions) on conflict(member) do update set rights=excluded.rights;
   insert into nivaops_review.ledger(org,source,record_id,event,actor,actor_label,reason,previous,current_values)
     values(company,'permissions',target,'UPDATE',me.user_id,me.email,trim(explanation),
      jsonb_build_object('rights',coalesce(prior,'{}')),jsonb_build_object('rights',permissions));
 end if;
 return jsonb_build_object('owner',me.role='owner','rights',case when me.role='owner' then options
    else coalesce((select rights from nivaops_review.finance_access where member=me.id),'{}') end,
   'staff',(select jsonb_agg(jsonb_build_object('id',m.id,'email',m.email,'role',m.role,'rights',coalesce(a.rights,'{}')) order by m.id)
     from public.memberships m left join nivaops_review.finance_access a on a.member=m.id
     where me.role='owner' and m.organization_id=company and m.role<>'owner'));
end $function$;

CREATE OR REPLACE FUNCTION public.is_org_owner_or_manager(org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.memberships m
    where m.organization_id = org and m.user_id = auth.uid() and (m.role = 'owner' or (m.role = 'manager' and public.finance_allowed(org,'stays')))
  );
$function$;

CREATE OR REPLACE FUNCTION public.stayb_announcement_admin(op text, payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 actor uuid:=auth.uid();
 contact record;
 kind text;
 contact_source text;
 selected_group text;
 permission boolean;
 new_id uuid;
begin
 if not exists(select from public.memberships where user_id=actor and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
  or not public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','communications')
 then raise exception 'Manager access required'; end if;
 if op='consent' then
   kind:=payload->>'category';
   if kind is null or kind not in ('notice','marketing') or jsonb_typeof(payload->'allowed') not in ('boolean','null') or not payload ? 'allowed'
   then raise exception 'Invalid consent'; end if;
   permission:=(payload->>'allowed')::boolean;
   contact_source:=coalesce(payload->>'source','monthly');
   if contact_source not in ('monthly','booking','short') then raise exception 'Invalid contact source'; end if;
   select * into contact from nivaops_review.stayb_announcement_audience() where stay=(payload->>'stay')::uuid and source=contact_source;
   if not found or contact.phone is null or contact.duplicate or contact.phone is distinct from payload->>'phone'
   then raise exception 'Current contact must be checked first'; end if;
   if permission is true and payload->>'verified' is distinct from 'true' then raise exception 'Confirm resident permission first'; end if;
   if contact_source='monthly' then
   insert into nivaops_review.stayb_announcement_consent as current(stay,phone,notice,marketing,changed_by)
   values(contact.stay,contact.phone,case when kind='notice' then permission end,case when kind='marketing' then permission end,actor)
   on conflict(stay) do update set phone=excluded.phone,
     notice=case when kind='notice' then excluded.notice when current.phone=excluded.phone then current.notice end,
     marketing=case when kind='marketing' then excluded.marketing when current.phone=excluded.phone then current.marketing end,
     changed_by=actor,changed_at=now();
   else
    insert into nivaops_review.stayb_announcement_guest_consent as current(source,stay,phone,notice,marketing,changed_by)
    values(contact_source,contact.stay,contact.phone,case when kind='notice' then permission end,case when kind='marketing' then permission end,actor)
    on conflict(source,stay) do update set phone=excluded.phone,
      notice=case when kind='notice' then excluded.notice when current.phone=excluded.phone then current.notice end,
      marketing=case when kind='marketing' then excluded.marketing when current.phone=excluded.phone then current.marketing end,
      changed_by=actor,changed_at=now();
   end if;
 elsif op='save' then
   selected_group:=coalesce(payload->>'recipient_group','monthly');
   if selected_group not in ('all','monthly','booking','short') then raise exception 'Invalid audience'; end if;
   if payload->>'category' is null or payload->>'audience' is null or nullif(trim(payload->>'title'),'') is null or (nullif(trim(payload->>'body'),'') is null and not coalesce((payload->>'media')::boolean,false))
   then raise exception 'Enter draft details'; end if;
   if payload->>'id' is null then
     insert into nivaops_review.stayb_announcement_drafts(category,audience,recipient_group,title,body,media,created_by)
     values(payload->>'category',payload->>'audience',selected_group,trim(payload->>'title'),coalesce(trim(payload->>'body'),''),coalesce((payload->>'media')::boolean,false),actor) returning id into new_id;
   else
     update nivaops_review.stayb_announcement_drafts set category=payload->>'category',audience=payload->>'audience',recipient_group=selected_group,
       title=trim(payload->>'title'),body=coalesce(trim(payload->>'body'),''),media=coalesce((payload->>'media')::boolean,false),updated_at=now()
     where id=(payload->>'id')::uuid and archived_at is null returning id into new_id;
     if not found then raise exception 'Draft not found or archived'; end if;
   end if;
 elsif op='archive_poster' then
   if payload->>'confirmed' is distinct from 'true' then raise exception 'Confirm poster deletion first'; end if;
   update nivaops_review.stayb_announcement_drafts
     set archived_at=coalesce(archived_at,now()),updated_at=now()
     where id=(payload->>'id')::uuid and (media or archived_at is not null)
     returning id into new_id;
   if not found then raise exception 'Saved poster not found'; end if;
 elsif op='finish_poster_cleanup' then
   select id into new_id from nivaops_review.stayb_announcement_drafts
     where id=(payload->>'id')::uuid and archived_at is not null for update;
   if not found then raise exception 'Archive poster first'; end if;
   -- Storage API removes the binary; this records completion only when metadata is absent.
   if exists(select from storage.objects where bucket_id='stayb-announcement-posters' and name=new_id::text||'/poster.jpg')
   then raise exception 'Poster is still stored'; end if;
   update nivaops_review.stayb_announcement_drafts
     set media=false,poster_removed_at=coalesce(poster_removed_at,now()),updated_at=now() where id=new_id;
 elsif op is distinct from 'list' then raise exception 'Invalid action'; end if;
 return jsonb_build_object('saved',new_id,'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.building,r.name) from nivaops_review.stayb_announcement_audience() r),'[]'::jsonb),
 'drafts',coalesce((select jsonb_agg(to_jsonb(d) order by d.updated_at desc) from
   (select id,category,audience,recipient_group,title,body,media,archived_at,poster_removed_at,updated_at from nivaops_review.stayb_announcement_drafts order by updated_at desc limit 50)d),'[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_meal_admin(op text, target text DEFAULT NULL::text, changes jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secret text;
begin
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
  or not public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','meals')
 then raise exception 'Manager access required'; end if;
 if op='plans' then
   insert into public.stayb_food(stay,included)
   select r.stay,x.value::boolean from jsonb_each_text(changes) x join public.stayb_roster r on r.stay::text=x.key
   on conflict(stay) do update set included=excluded.included;
 elsif op='issue' then
   if target is distinct from 'kitchen' and not exists(select from public.stayb_roster where stay::text=target and included)
   then raise exception 'Enable meals for the active resident first'; end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into public.stayb_passes values(target,sha256(convert_to(secret,'UTF8')),now()+interval '30 days')
   on conflict(scope) do update set digest=excluded.digest,expires=excluded.expires;
 elsif op='revoke' then
   delete from public.stayb_passes where scope=target;
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 delete from public.stayb_passes p where p.expires<=now() or (scope<>'kitchen' and not exists(select from public.stayb_roster r where r.stay::text=p.scope and included));
 return jsonb_build_object('secret',secret,'kitchen',(select expires from public.stayb_passes where scope='kitchen'),
 'rows',coalesce((select jsonb_agg(jsonb_build_object('id',stay,'name',name,'room',room,'building',building,'food',included,'expires',expires) order by building,room,name)
 from public.stayb_roster left join public.stayb_passes on scope=stay::text),'[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.stayb_resident_portal_admin(op text, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secret text;
begin
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
  or not public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','resident_access')
 then raise exception 'Manager access required';end if;
 if op='issue' then
   perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id where o.id=target and r.start_date<=(now() at time zone 'Asia/Kolkata')::date for share of o;
   if not found then raise exception 'Assign the resident before issuing portal access';end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into stayb_admission_private.resident_portal_passes(stay,digest,expires,issued_at,revoked_at)
   values(target,sha256(convert_to(secret,'UTF8')),now()+interval '30 days',now(),null)
   on conflict(stay) do update set digest=excluded.digest,expires=excluded.expires,issued_at=excluded.issued_at,revoked_at=null;
 elsif op='revoke' then
   if target is null then raise exception 'Choose a resident';end if;
   update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=target and revoked_at is null;
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 return jsonb_build_object('secret',secret,'rows',coalesce((
   select jsonb_agg(jsonb_build_object('id',r.stay,'name',r.name,'building',r.building,'room',r.room,'expires',rp.expires) order by r.building,r.room,r.name)
   from public.stayb_roster r left join stayb_admission_private.resident_portal_passes rp
   on rp.stay=r.stay and rp.revoked_at is null and rp.expires>now()
   where r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ),'[]'::jsonb));
end $function$;

-- Owner-only physical setup. Operations staff may change bed status via stay workflows,
-- but may not change room identity or bed pricing/configuration.
create policy team_property_read on public.properties as restrictive for select to authenticated using (public.is_org_owner(organization_id) or exists(select 1 from unnest(array['stays','collections','expenses','income','bills','reports','audit','adjust','meals','resident_access','communications']::text[]) capability where public.finance_allowed(organization_id,capability)));
create policy team_property_create on public.properties as restrictive for insert to authenticated with check(public.is_org_owner(organization_id));
create policy team_property_edit on public.properties as restrictive for update to authenticated using(public.is_org_owner(organization_id)) with check(public.is_org_owner(organization_id));
create policy team_room_read on public.rooms as restrictive for select to authenticated using (
 exists(select 1 from public.properties p where p.id=property_id and (
   public.finance_allowed(p.organization_id,'stays') or public.finance_allowed(p.organization_id,'collections') or public.finance_allowed(p.organization_id,'expenses') or public.finance_allowed(p.organization_id,'income') or public.finance_allowed(p.organization_id,'reports'))));
create policy team_room_create on public.rooms as restrictive for insert to authenticated with check(exists(select 1 from public.properties p where p.id=property_id and public.is_org_owner(p.organization_id)));
create policy team_room_edit on public.rooms as restrictive for update to authenticated using(exists(select 1 from public.properties p where p.id=property_id and public.is_org_owner(p.organization_id))) with check(exists(select 1 from public.properties p where p.id=property_id and public.is_org_owner(p.organization_id)));
create policy team_room_delete on public.rooms as restrictive for delete to authenticated using(exists(select 1 from public.properties p where p.id=property_id and public.is_org_owner(p.organization_id)));
create policy team_bed_read on public.beds as restrictive for select to authenticated using (
 exists(select 1 from public.rooms r join public.properties p on p.id=r.property_id where r.id=room_id and (
   public.finance_allowed(p.organization_id,'stays') or public.finance_allowed(p.organization_id,'collections') or public.finance_allowed(p.organization_id,'expenses') or public.finance_allowed(p.organization_id,'income') or public.finance_allowed(p.organization_id,'reports'))));
create policy team_bed_create on public.beds as restrictive for insert to authenticated with check(exists(select 1 from public.rooms r join public.properties p on p.id=r.property_id where r.id=room_id and public.is_org_owner(p.organization_id)));
create policy team_bed_edit on public.beds as restrictive for update to authenticated using(exists(select 1 from public.rooms r join public.properties p on p.id=r.property_id where r.id=room_id and public.finance_allowed(p.organization_id,'stays'))) with check(exists(select 1 from public.rooms r join public.properties p on p.id=r.property_id where r.id=room_id and public.finance_allowed(p.organization_id,'stays')));
create policy team_bed_delete on public.beds as restrictive for delete to authenticated using(exists(select 1 from public.rooms r join public.properties p on p.id=r.property_id where r.id=room_id and public.is_org_owner(p.organization_id)));

create or replace function public.guard_team_bed_setup() returns trigger language plpgsql security definer set search_path='' as $fn$
declare company uuid;
begin
 if auth.uid() is null then return new; end if;
 select p.organization_id into company from public.rooms r join public.properties p on p.id=r.property_id where r.id=old.room_id;
 if company is null then raise exception 'Bed workspace unavailable';end if;
 if not public.is_org_owner(company) and
    (to_jsonb(old)-array['status','updated_at']) is distinct from (to_jsonb(new)-array['status','updated_at']) then
    raise exception 'Only the owner can change bed setup';
 end if;
 return new;
end $fn$;
revoke all on function public.guard_team_bed_setup() from public,anon,authenticated;
create trigger guard_team_bed_setup before update on public.beds for each row execute function public.guard_team_bed_setup();

-- Tenant directory is visible only when operational or financial duties require it.
create policy team_tenant_read on public.tenants as restrictive for select to authenticated using(public.finance_allowed(organization_id,'stays') or public.finance_allowed(organization_id,'collections') or public.finance_allowed(organization_id,'expenses'));
create policy team_tenant_create on public.tenants as restrictive for insert to authenticated with check(public.finance_allowed(organization_id,'stays'));
create policy team_tenant_edit on public.tenants as restrictive for update to authenticated using(public.finance_allowed(organization_id,'stays')) with check(public.finance_allowed(organization_id,'stays'));
create policy team_tenant_delete on public.tenants as restrictive for delete to authenticated using(public.is_org_owner(organization_id));

-- Staff see their own membership; only owners see the team list.
create policy team_membership_read on public.memberships as restrictive for select to authenticated using(user_id=auth.uid() or public.is_org_owner(organization_id));
-- Owner changes to staff membership remain explicit; owner rows cannot be removed by a direct member API.
create policy team_membership_remove on public.memberships as restrictive for delete to authenticated using(role::text<>'owner');
create policy team_membership_edit on public.memberships as restrictive for update to authenticated using(role::text<>'owner') with check(role::text in ('manager','staff'));

create policy team_membership_create on public.memberships as restrictive for insert to authenticated with check(role::text in ('manager','staff'));

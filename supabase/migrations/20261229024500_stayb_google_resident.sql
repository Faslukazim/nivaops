set local lock_timeout='4s';
-- Reject drift from the exact live admin, checkout, meal, welcome and extension contracts.
do $guard$ begin
 if md5(pg_get_functiondef('public.stayb_resident_portal_admin(text,uuid)'::regprocedure)) is distinct from 'f01fb122b7f0dafd0ed58259661b3b1a'
 or md5(pg_get_functiondef('stayb_admission_private.revoke_portal_on_checkout()'::regprocedure)) is distinct from '971ebc24f46b7b0a8b8f5d43c9d22de9'
 or md5(pg_get_functiondef('nivaops_review.early_extension_projection(uuid)'::regprocedure)) is distinct from '9b593e35d9363ac6c5525be3f1d3407a'
 or md5(pg_get_functiondef('public.stayb_meals(text,boolean,date,jsonb)'::regprocedure)) is distinct from '52e32cbc57056b4749a9e7dd2df63000'
 or md5(pg_get_functiondef('public.stayb_resident_welcome(text,boolean)'::regprocedure)) is distinct from '8d09cac31ad851df05b1af84a6d161c7'
 then raise exception 'Resident access dependency changed; review before release';end if;
end $guard$;
-- Resident Google sign-in pilot. Private access stays disabled until the owner enables it.
create table stayb_admission_private.resident_google_settings(
 singleton boolean primary key check(singleton), enabled boolean not null default false,
 changed_by uuid, changed_at timestamptz
);
insert into stayb_admission_private.resident_google_settings(singleton) values(true);
alter table stayb_admission_private.resident_google_settings enable row level security;
revoke all on stayb_admission_private.resident_google_settings from public,anon,authenticated,service_role;
create function public.stayb_resident_google_enabled()
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled from stayb_admission_private.resident_google_settings where singleton),false)
$$;
revoke all on function public.stayb_resident_google_enabled() from public,service_role;
grant execute on function public.stayb_resident_google_enabled() to anon,authenticated;
create function public.stayb_set_resident_google_enabled(enabled_value boolean, confirmed boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text='owner') then raise exception 'Owner access required'; end if;
 if confirmed is distinct from true or enabled_value is null then raise exception 'Confirm the change';end if;
 update stayb_admission_private.resident_google_settings set enabled=enabled_value,changed_by=auth.uid(),changed_at=clock_timestamp() where singleton;
 return enabled_value;
end $$;
revoke all on function public.stayb_set_resident_google_enabled(boolean,boolean) from public,anon,service_role;
grant execute on function public.stayb_set_resident_google_enabled(boolean,boolean) to authenticated;
create table stayb_admission_private.resident_google_accounts(
 stay uuid primary key references public.occupancies(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 email text not null,
 status text not null check(status in ('pending','approved','revoked')),
 requested_at timestamptz not null default now(),
 approved_at timestamptz,
 revoked_at timestamptz
);
create unique index stayb_google_one_active_stay on stayb_admission_private.resident_google_accounts(user_id) where status in ('pending','approved');
alter table stayb_admission_private.resident_google_accounts enable row level security;
revoke all on stayb_admission_private.resident_google_accounts from public,anon,authenticated,service_role;

create or replace function stayb_admission_private.verified_google_email(who uuid)
returns text language sql stable security invoker set search_path='' as $$
 select lower(btrim(u.email)) from auth.users u where u.id=who and u.email_confirmed_at is not null and u.deleted_at is null
 and coalesce(btrim(u.email),'')<>'' and exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google'
 and lower(btrim(i.identity_data->>'email'))=lower(btrim(u.email)) and i.identity_data->>'email_verified'='true')
$$;
revoke all on function stayb_admission_private.verified_google_email(uuid) from public,anon,authenticated,service_role;
-- Require an OAuth-authenticated session as well as a verified linked Google identity.
create function stayb_admission_private.google_session_verified()
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(auth.jwt()->'amr','[]'::jsonb) @> '[{"method":"oauth"}]'::jsonb
 and stayb_admission_private.verified_google_email(auth.uid()) is not null
$$;
revoke all on function stayb_admission_private.google_session_verified() from public,anon,authenticated,service_role;
create function public.stayb_resident_google_pilot()
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 return jsonb_build_object('status',case when stayb_admission_private.google_session_verified() then 'pilot' else 'unlinked' end);
end $$;
revoke all on function public.stayb_resident_google_pilot() from public,anon,service_role;
grant execute on function public.stayb_resident_google_pilot() to authenticated;


create or replace function public.stayb_resident_claim_google(pass text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); verified_email text; stay_id uuid; existing stayb_admission_private.resident_google_accounts%rowtype; admission_email text; next_status text; email_count integer;
begin
 if not public.stayb_resident_google_enabled() then raise exception 'Resident Google access is not enabled';end if;
 if who is null then raise exception 'Sign in with Google first';end if;
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 verified_email:=stayb_admission_private.verified_google_email(who);
 if verified_email is null or not stayb_admission_private.google_session_verified() then raise exception 'Use a verified Google account';end if;
 if coalesce(pass,'') !~ '^[a-f0-9]{64}$' then raise exception 'Open your private StayB invite first';end if;
 select rp.stay into stay_id from stayb_admission_private.resident_portal_passes rp
 where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now();
 if stay_id is null then raise exception 'Invite expired or invalid';end if;
 perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id
 where o.id=stay_id and r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)
 for share of o;
 if not found then raise exception 'Stay is not active';end if;
 perform 1 from stayb_admission_private.resident_portal_passes rp
 where rp.stay=stay_id and rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now() for update;
 if not found then raise exception 'Invite expired or invalid';end if;
 select * into existing from stayb_admission_private.resident_google_accounts where stay=stay_id for update;
 if found and existing.status<>'revoked' then
   if existing.user_id=who and existing.email=verified_email then return jsonb_build_object('status',existing.status);end if;
   raise exception 'This stay already has a Google connection. Contact StayB.';
 end if;
 if exists(select 1 from stayb_admission_private.resident_google_accounts where user_id=who and status in ('pending','approved') and stay<>stay_id)
 then raise exception 'This Google account is already linked to a different stay';end if;
 -- Serialize simultaneous claims for the same Google identity. The unique index is
 -- the final concurrency fence even for concurrent different-stay claims.
 perform pg_advisory_xact_lock(hashtextextended('stayb-google-user:'||who::text,0));
 if exists(select 1 from stayb_admission_private.resident_google_accounts where user_id=who and status in ('pending','approved') and stay<>stay_id)
 then raise exception 'This Google account is already linked to a different stay';end if;
 select count(distinct lower(btrim(coalesce(m.intake->>'email','')))),min(lower(btrim(coalesce(m.intake->>'email',''))))
 into email_count,admission_email
 from public.occupancies o join public.stayb_monthly_admissions m on m.submitted_at is not null
 and (m.linked_stay_id=o.id or (m.id=o.tenant_id and m.linked_stay_id is null))
 where o.id=stay_id and not coalesce((select archived from nivaops_review.monthly_archive_events where form=m.id order by id desc limit 1),false);
 next_status:=case when email_count=1 and verified_email=admission_email then 'approved' else 'pending' end;
 insert into stayb_admission_private.resident_google_accounts(stay,user_id,email,status,requested_at,approved_at,revoked_at)
 values(stay_id,who,verified_email,next_status,now(),case when next_status='approved' then now() end,null)
 on conflict(stay) do update set user_id=excluded.user_id,email=excluded.email,status=excluded.status,requested_at=now(),approved_at=excluded.approved_at,revoked_at=null;
 return jsonb_build_object('status',next_status);
end $$;
revoke all on function public.stayb_resident_claim_google(text) from public,anon,service_role;
grant execute on function public.stayb_resident_claim_google(text) to authenticated;

create or replace function stayb_admission_private.google_resident_stay()
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare who uuid:=auth.uid(); stay_id uuid; email_address text;
begin
 if not public.stayb_resident_google_enabled() then return null;end if;
 email_address:=stayb_admission_private.verified_google_email(who);
 if who is null or email_address is null or not stayb_admission_private.google_session_verified() then return null;end if;
 select ga.stay into stay_id from stayb_admission_private.resident_google_accounts ga
 where ga.user_id=who and ga.email=email_address and ga.status='approved';
 if stay_id is null then return null; end if;
 perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id
 join public.properties p on p.id=o.property_id
 join public.rooms rm on rm.id=o.room_id and rm.property_id=p.id
 join public.beds b on b.id=o.bed_id and b.room_id=rm.id
 where o.id=stay_id and r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)
 and p.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41'::uuid and p.status='active' and not coalesce(p.is_demo,false)
 and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c'::uuid,'d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'::uuid)
 and rm.status='active' for share of o;
 if not found then return null;end if;
 perform 1 from stayb_admission_private.resident_google_accounts ga
 where ga.stay=stay_id and ga.user_id=who and ga.status='approved' and ga.email=email_address for share;
 if not found then return null;end if;
 return stay_id;
end $$;
revoke all on function stayb_admission_private.google_resident_stay() from public,anon,authenticated,service_role;

create or replace function public.stayb_resident_google_home()
returns jsonb language plpgsql security definer set search_path='' as $$
declare stay_id uuid:=stayb_admission_private.google_resident_stay(); profile jsonb;
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 if auth.uid() is null then raise exception 'Sign in with Google first';end if;
 if not public.stayb_resident_google_enabled() then return public.stayb_resident_google_pilot(); end if;
 if not stayb_admission_private.google_session_verified() then return jsonb_build_object('status','unlinked');end if;
 if stay_id is null then
   return jsonb_build_object('status',case when exists(select 1 from stayb_admission_private.resident_google_accounts ga join public.stayb_roster r on r.stay=ga.stay where ga.user_id=auth.uid() and ga.email=stayb_admission_private.verified_google_email(auth.uid()) and ga.status='pending' and r.start_date<=(now() at time zone 'Asia/Kolkata')::date) then 'pending' else 'unlinked' end);
 end if;
 select jsonb_build_object('name',r.name,'building',r.building,'room',r.room,'bed',b.bed_number,'joined',r.start_date,'food',r.included)
 into profile from public.stayb_roster r join public.occupancies o on o.id=r.stay join public.beds b on b.id=o.bed_id and b.room_id=o.room_id where r.stay=stay_id;
 if profile is null then return jsonb_build_object('status','unlinked');end if;
 return jsonb_build_object('status','approved','profile',profile,'rentAvailable',true);
end $$;
revoke all on function public.stayb_resident_google_home() from public,anon,service_role;
grant execute on function public.stayb_resident_google_home() to authenticated;

-- Authenticated resident meals retain exactly the established meal restrictions.
create or replace function public.stayb_resident_google_meals(service_day date,change_data jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stay_id uuid:=stayb_admission_private.google_resident_stay(); resident public.stayb_roster%rowtype;
local_now timestamp:=clock_timestamp() at time zone 'Asia/Kolkata';
slot integer:=(change_data->>'meal')::integer;
deadline timestamp:=service_day-1+time '21:00';
holiday boolean:=service_day between date '2026-12-24' and date '2026-12-27';
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 if stay_id is null then raise exception 'Access expired or invalid';end if;
 if service_day is null or service_day not between local_now::date and local_now::date+6 then raise exception 'Choose a date in the current range';end if;
 if change_data is not null and (slot is null or slot not between 0 and 2 or coalesce(change_data->>'choice','') not in ('eat','skip','pack') or (change_data->>'choice'='pack' and slot<>1)) then raise exception 'Invalid meal';end if;
 select * into resident from public.stayb_roster where stay=stay_id and included and not exists(select from public.occupancies o where o.id=stay and o.extension_no_food and service_day between o.extension_from and o.notice_end_date);
 if not found then raise exception 'Inactive meal plan';end if;
 if service_day<resident.start_date or service_day>resident.until_day then raise exception 'Outside stay dates';end if;
 if change_data is not null then
  if holiday then raise exception 'Mess closed for Christmas';end if;
  if local_now>=deadline then raise exception 'Meal changes closed';end if;
  insert into public.stayb_choices values(resident.stay,service_day,slot,change_data->>'choice') on conflict(stay,day,meal) do update set choice=excluded.choice;
 end if;
 return jsonb_build_object('name',resident.name,'closed',holiday,'meals',(select jsonb_agg(jsonb_build_object('choice',coalesce(c.choice,'eat'),'open',not holiday and local_now<deadline) order by i)
 from generate_series(0,2) i left join public.stayb_choices c on c.day=service_day and c.stay=resident.stay and c.meal=i));
end $$;
revoke all on function public.stayb_resident_google_meals(date,jsonb) from public,anon,service_role;
grant execute on function public.stayb_resident_google_meals(date,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.stayb_resident_portal_admin(op text, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secret text; is_owner boolean;
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
  or public.finance_allowed('d58a3cb8-9b68-4947-b743-0da9f0e27a41','resident_access') is not true
 then raise exception 'Manager access required';end if;
 is_owner:=exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text='owner');
 if op='issue' then
   perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id where o.id=target and r.start_date<=(now() at time zone 'Asia/Kolkata')::date for share of o;
   if not found then raise exception 'Assign the resident before issuing portal access';end if;
   secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into stayb_admission_private.resident_portal_passes(stay,digest,expires,issued_at,revoked_at)
   values(target,sha256(convert_to(secret,'UTF8')),now()+interval '30 days',now(),null)
   on conflict(stay) do update set digest=excluded.digest,expires=excluded.expires,issued_at=excluded.issued_at,revoked_at=null;
 elsif op='approve_google' then
   raise exception 'Refresh and use the verified approval action';
 elsif op='revoke' then
   if target is null then raise exception 'Choose a resident';end if;
   perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id where o.id=target for update of o;
   if not found then raise exception 'Resident is no longer active';end if;
   update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=target and revoked_at is null;
   update stayb_admission_private.resident_google_accounts set status='revoked',revoked_at=now() where stay=target and status<>'revoked';
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 return jsonb_build_object('secret',secret,'canApproveGoogle',is_owner,'googleEnabled',public.stayb_resident_google_enabled(),'rows',coalesce((
   select jsonb_agg(jsonb_build_object('id',r.stay,'name',r.name,'building',r.building,'room',r.room,'expires',rp.expires,'googleStatus',ga.status,'googleEmail',case when is_owner and ga.status<>'revoked' then ga.email end,'googleRequestedAt',case when is_owner and ga.status='pending' then ga.requested_at end) order by r.building,r.room,r.name)
   from public.stayb_roster r left join stayb_admission_private.resident_portal_passes rp
   on rp.stay=r.stay and rp.revoked_at is null and rp.expires>now()
   left join stayb_admission_private.resident_google_accounts ga on ga.stay=r.stay
   where r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ),'[]'::jsonb));
end $function$;
revoke all on function public.stayb_resident_portal_admin(text,uuid) from public,anon;
grant execute on function public.stayb_resident_portal_admin(text,uuid) to authenticated;

create or replace function public.stayb_approve_resident_google(target uuid,expected_email text,expected_requested_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 if auth.uid() is null or not exists(select 1 from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text='owner')
 then raise exception 'Owner access required';end if;
 if not public.stayb_resident_google_enabled() then raise exception 'Resident Google access is not enabled';end if;
 perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id
 where o.id=target and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)
 and r.start_date<=(now() at time zone 'Asia/Kolkata')::date for share of o;
 if not found then raise exception 'Resident is no longer active';end if;
 update stayb_admission_private.resident_google_accounts ga set status='approved',approved_at=now()
 where ga.stay=target and ga.status='pending' and ga.email=lower(btrim(expected_email))
 and ga.requested_at=expected_requested_at and ga.email=stayb_admission_private.verified_google_email(ga.user_id);
 if not found then raise exception 'Google request changed. Refresh and verify the current request.';end if;
 return public.stayb_resident_portal_admin('list',null);
end $$;
revoke all on function public.stayb_approve_resident_google(uuid,text,timestamptz) from public,anon,service_role;
grant execute on function public.stayb_approve_resident_google(uuid,text,timestamptz) to authenticated;

CREATE OR REPLACE FUNCTION stayb_admission_private.revoke_portal_on_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=new.id and revoked_at is null;
 update stayb_admission_private.resident_google_accounts set status='revoked',revoked_at=now() where stay=new.id and status<>'revoked';
 delete from public.stayb_passes where scope=new.id::text;
 return new;
end $function$;

-- Exact verified Google stay only; same floor mapping/Vault checks as live pass.
create or replace function public.stayb_resident_google_welcome(reveal_wifi boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stay_id uuid:=stayb_admission_private.google_resident_stay(); r record; config stayb_admission_private.welcome_wifi_profiles%rowtype;
  scope_key text; available boolean:=false; wifi jsonb; due_day integer;
begin
  perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
  if stay_id is null then raise exception 'Access expired or invalid'; end if;
  select o.id as stay,o.property_id,o.rent_due_day,room.id as room_id,room.room_number,room.floor,room.status as room_status
    into r
    from public.occupancies o
    join public.rooms room on room.id=o.room_id and room.property_id=o.property_id
    where o.id=stay_id and o.status='active';
  if not found then raise exception 'Access expired or invalid'; end if;
  due_day:=case when r.rent_due_day between 1 and 30 then r.rent_due_day end;
  if r.room_status='active' then
    scope_key:=stayb_admission_private.welcome_wifi_scope(r.property_id,r.room_number,r.floor);
    if scope_key<>'stayb_all' and 1<>(select count(*) from public.rooms du where du.property_id=r.property_id and du.status='active' and upper(btrim(du.room_number))=upper(btrim(r.room_number))) then
      scope_key:=null;
    end if;
  end if;
  select * into config from stayb_admission_private.welcome_wifi_profiles w
    where w.scope=scope_key and w.enabled
      and (w.scope='stayb_all' or w.room_bindings @> jsonb_build_array(jsonb_build_object('id',r.room_id,'label',r.room_number,'floor',r.floor)))
      and exists(select 1 from vault.secrets s where s.id=w.secret_id) for share of w;
  available:=found;
  if available and reveal_wifi is true then
    begin
      select decrypted_secret::jsonb into wifi from vault.decrypted_secrets s where s.id=config.secret_id;
      if wifi is null or jsonb_typeof(wifi->'ssid') is distinct from 'string' or jsonb_typeof(wifi->'password') is distinct from 'string'
        or coalesce(wifi->>'ssid','')='' or coalesce(wifi->>'password','')='' then
        wifi:=null;available:=false;
      else
        wifi:=jsonb_build_object('ssid',wifi->>'ssid','password',wifi->>'password');
      end if;
    exception when others then
      -- Do not return internal/Vault error text or any partial credential.
      wifi:=null;available:=false;
    end;
  end if;
  return jsonb_build_object('wifi_available',available,'wifi_area',case scope_key when 'stayb_all' then 'StayB'
    when 'elite_ground' then 'Ground floor' when 'elite_first' then 'First floor' when 'elite_second' then 'Second floor' end,
    'rent_due_day',due_day,'wifi',wifi);
end $$;
revoke all on function public.stayb_resident_google_welcome(boolean) from public,anon,service_role;
grant execute on function public.stayb_resident_google_welcome(boolean) to authenticated;

revoke all on function stayb_admission_private.revoke_portal_on_checkout() from public,anon,authenticated,service_role;

-- Resident-specific rent bill history. No selectable stay, tenant, property or bill
-- argument; use the validated Google binding, current occupancy and organization.
-- Only canonical extension evidence and ordinary recorded rent bill receipts.
create function public.stayb_resident_google_rent()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 stay_id uuid:=stayb_admission_private.google_resident_stay();
 o public.occupancies%rowtype;
 b public.payment_records%rowtype;
 p jsonb; result jsonb:='[]'; receipts jsonb; piece jsonb;
 billed numeric; received numeric; outstanding numeric; adjusted numeric; refund_due numeric;
 bill_status text; due_date date; month_start date;
begin
 perform set_config('response.headers','[{"Cache-Control":"no-store"}]',true);
 if stay_id is null then raise exception 'Access expired or invalid'; end if;
 select * into strict o from public.occupancies where id=stay_id;
 for b in select r.* from public.payment_records r
   where r.occupancy_id=o.id and r.property_id=o.property_id and r.tenant_id=o.tenant_id
   and r.month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' order by r.month desc,r.id for share of r
 loop
   p:=nivaops_review.early_extension_projection(b.id);
   if p->>'holdReason'='linked_prior_extension' then continue; end if;
   receipts:='[]'; adjusted:=0; refund_due:=0;
   if p is not null then
     select coalesce(jsonb_agg(x.item order by x.received_on,x.id),'[]') into receipts from (
       select r.id,r.receipt_date as received_on,jsonb_build_object('amount',r.amount::numeric/100,'at',r.receipt_date,'method',r.method,'reference',nullif(r.reference,''),'kind','receipt') item
       from nivaops_review.extension_effective_receipts r where r.bill=b.id and r.org='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and r.amount>0
       union all
       select r.id,r.refund_date,jsonb_build_object('amount',r.amount::numeric/100,'at',r.refund_date,'method',r.method,'reference',nullif(r.reference,''),'kind','refund')
       from nivaops_review.extension_actual_refunds r where r.bill=b.id and r.org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
     ) x;
     received:=(p->>'received')::numeric/100;
     if (p->>'review')::boolean then
       billed:=null;outstanding:=null;bill_status:='review';refund_due:=null;
     else
       billed:=case p->>'state' when 'extension' then (p->>'extensionGross')::numeric/100 else ((p->>'renewalBalance')::numeric+(p->>'received')::numeric)/100 end;
       adjusted:=coalesce((p->>'approvedCredit')::numeric,0)/100;
       outstanding:=(p->>'due')::numeric/100;
       refund_due:=(p->>'refund')::numeric/100;
       bill_status:=case when not coalesce((p->>'posted')::boolean,false) then 'review' when outstanding=0 and refund_due=0 then 'paid' else 'unpaid' end;
     end if;
   else
     billed:=b.amount+coalesce(b.partial_total,0);
     received:=coalesce(b.partial_total,0)+case when b.status='paid' then coalesce(b.amount_collected,b.amount) else 0 end;
     outstanding:=case when b.status='paid' then 0 else b.amount end;
     adjusted:=case when b.status='paid' then greatest(0,b.amount-coalesce(b.amount_collected,b.amount)) else 0 end;
     bill_status:=case when b.status='paid' then 'paid' else 'unpaid' end;
     for piece in select value from jsonb_array_elements(coalesce(b.installments,'[]')) loop
       if jsonb_typeof(piece->'amount')='number' and (piece->>'amount')::numeric>0 then
         receipts:=receipts||jsonb_build_array(jsonb_build_object('amount',(piece->>'amount')::numeric,'at',piece->>'at','method',piece->>'method','reference',piece->>'reference','kind','receipt'));
       end if;
     end loop;
     if b.status='paid' and b.paid_at is not null and coalesce(b.amount_collected,b.amount)>0 then
       receipts:=receipts||jsonb_build_array(jsonb_build_object('amount',coalesce(b.amount_collected,b.amount),'at',b.paid_at,'method',b.receipt_method,'reference',b.receipt_reference,'kind','receipt'));
     end if;
   end if;
   month_start:=(b.month||'-01')::date;
   due_date:=month_start+(least(greatest(1,coalesce(b.due_day,1)),extract(day from (month_start+interval '1 month - 1 day'))::integer)-1);
   result:=result||jsonb_build_array(jsonb_build_object('month',b.month,'dueDate',due_date,'status',bill_status,'billed',billed,'received',received,'outstanding',outstanding,'deduction',adjusted,'refundDue',refund_due,'receipts',receipts));
 end loop;
 return jsonb_build_object('projectionVersion','stayb-resident-v1','month',to_char(now() at time zone 'Asia/Kolkata','YYYY-MM'),'bills',result);
end $$;
revoke all on function public.stayb_resident_google_rent() from public,anon,service_role;
grant execute on function public.stayb_resident_google_rent() to authenticated;

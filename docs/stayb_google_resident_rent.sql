-- Preview only: authenticated Google binding, current-stay rent ledger, and meals.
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
revoke all on stayb_admission_private.resident_google_accounts from public,anon,authenticated;

create or replace function public.stayb_resident_claim_google(pass text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); verified_email text; stay_id uuid; existing stayb_admission_private.resident_google_accounts%rowtype; admission_email text; next_status text;
begin
 if who is null then raise exception 'Sign in with Google first';end if;
 select lower(btrim(u.email)) into verified_email from auth.users u where u.id=who and u.email_confirmed_at is not null and u.deleted_at is null
 and exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google'
 and lower(btrim(i.identity_data->>'email'))=lower(btrim(u.email)) and i.identity_data->>'email_verified'='true');
 if verified_email is null then raise exception 'Use a verified Google account';end if;
 if coalesce(pass,'') !~ '^[a-f0-9]{64}$' then raise exception 'Open your private StayB invite first';end if;
 select rp.stay into stay_id from stayb_admission_private.resident_portal_passes rp
 where rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now();
 if stay_id is null then raise exception 'Invite expired or invalid';end if;
 perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id
 where o.id=stay_id and r.start_date<=(now() at time zone 'Asia/Kolkata')::date for share of o;
 if not found then raise exception 'Stay is not active';end if;
 perform 1 from stayb_admission_private.resident_portal_passes rp
 where rp.stay=stay_id and rp.digest=sha256(convert_to(pass,'UTF8')) and rp.revoked_at is null and rp.expires>now() for update;
 if not found then raise exception 'Invite expired or invalid';end if;
 select * into existing from stayb_admission_private.resident_google_accounts where stay=stay_id for update;
 if found and existing.status<>'revoked' then
   if existing.user_id=who then return jsonb_build_object('status',existing.status);end if;
   raise exception 'This stay already has a Google connection. Contact StayB.';
 end if;
 if exists(select 1 from stayb_admission_private.resident_google_accounts where user_id=who and status in ('pending','approved') and stay<>stay_id)
 then raise exception 'This Google account is already linked to a different stay';end if;
 select lower(btrim(m.intake->>'email')) into admission_email
 from public.occupancies o join public.stayb_monthly_admissions m on m.id=o.tenant_id and m.submitted_at is not null
 where o.id=stay_id;
 next_status:=case when verified_email=admission_email then 'approved' else 'pending' end;
 insert into stayb_admission_private.resident_google_accounts(stay,user_id,email,status,requested_at,approved_at,revoked_at)
 values(stay_id,who,verified_email,next_status,now(),case when next_status='approved' then now() end,null)
 on conflict(stay) do update set user_id=excluded.user_id,email=excluded.email,status=excluded.status,requested_at=now(),approved_at=excluded.approved_at,revoked_at=null;
 return jsonb_build_object('status',next_status);
end $$;
revoke all on function public.stayb_resident_claim_google(text) from public,anon;
grant execute on function public.stayb_resident_claim_google(text) to authenticated;

create or replace function stayb_admission_private.google_resident_stay()
returns uuid language sql stable security definer set search_path='' as $$
 select ga.stay from stayb_admission_private.resident_google_accounts ga
 join public.stayb_roster r on r.stay=ga.stay join public.occupancies o on o.id=r.stay
 where ga.user_id=auth.uid() and ga.status='approved' and r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 and exists(select 1 from auth.users u join auth.identities i on i.user_id=u.id and i.provider='google'
   where u.id=ga.user_id and u.email_confirmed_at is not null and u.deleted_at is null
   and lower(btrim(u.email))=ga.email and lower(btrim(i.identity_data->>'email'))=ga.email
   and i.identity_data->>'email_verified'='true')
 and o.status='active' and (o.end_date is null or o.end_date>=(now() at time zone 'Asia/Kolkata')::date)
 limit 1
$$;
revoke all on function stayb_admission_private.google_resident_stay() from public,anon,authenticated;

create or replace function public.stayb_resident_google_home()
returns jsonb language plpgsql security definer set search_path='' as $$
declare stay_id uuid:=stayb_admission_private.google_resident_stay(); profile jsonb; bills jsonb;
declare ym text:=to_char(now() at time zone 'Asia/Kolkata','YYYY-MM');
begin
 if auth.uid() is null then raise exception 'Sign in with Google first';end if;
 if stay_id is null then
   return jsonb_build_object('status',case when exists(select 1 from stayb_admission_private.resident_google_accounts ga join public.stayb_roster r on r.stay=ga.stay where ga.user_id=auth.uid() and ga.status='pending') then 'pending' else 'unlinked' end);
 end if;
 select jsonb_build_object('name',r.name,'building',r.building,'room',r.room,'bed',b.bed_number,'joined',r.start_date,'food',r.included)
 into profile from public.stayb_roster r join public.occupancies o on o.id=r.stay join public.beds b on b.id=o.bed_id and b.room_id=o.room_id where r.stay=stay_id;
 if profile is null then return jsonb_build_object('status','unlinked');end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'month',r.month,'dueDay',r.due_day,'status',r.status,
   'billed',r.amount+coalesce(r.partial_total,0),
   'received',coalesce(r.partial_total,0)+case when r.status='paid' then coalesce(r.amount_collected,r.amount) else 0 end,
   'outstanding',case when r.status='paid' then 0 else r.amount end,
   'deduction',case when r.status='paid' then greatest(0,r.amount-coalesce(r.amount_collected,r.amount)) else 0 end,
   'installments',coalesce((select jsonb_agg(jsonb_build_object('at',x->>'at','amount',x->'amount','method',x->>'method','reference',x->>'reference'))
     from jsonb_array_elements(coalesce(r.installments,'[]'::jsonb)) x),'[]'::jsonb),
   'finalReceipt',case when r.status='paid' and r.paid_at is not null then jsonb_build_object('at',r.paid_at,'amount',coalesce(r.amount_collected,r.amount),'method',r.receipt_method,'reference',r.receipt_reference) end
 ) order by r.month desc),'[]'::jsonb) into bills
 from public.payment_records r join public.occupancies o on o.id=r.occupancy_id and o.tenant_id=r.tenant_id
 where r.occupancy_id=stay_id and o.status='active' and r.month between '2026-12' and ym;
 return jsonb_build_object('status','approved','profile',profile,'month',ym,'bills',bills);
end $$;
revoke all on function public.stayb_resident_google_home() from public,anon;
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
 if stay_id is null then raise exception 'Access expired or invalid';end if;
 if service_day is null or service_day not between local_now::date and local_now::date+6 then raise exception 'Choose a date in the current range';end if;
 if change_data is not null and (slot is null or slot not between 0 and 2) then raise exception 'Invalid meal';end if;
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
revoke all on function public.stayb_resident_google_meals(date,jsonb) from public,anon;
grant execute on function public.stayb_resident_google_meals(date,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.stayb_resident_portal_admin(op text, target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secret text; is_owner boolean;
begin
 if not exists(select from public.memberships where user_id=auth.uid() and organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and role::text in ('owner','manager'))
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
   if not is_owner then raise exception 'Owner access required to approve Google rent access';end if;
   perform o.id from public.occupancies o join public.stayb_roster r on r.stay=o.id where o.id=target for share of o;
   if not found then raise exception 'Resident is no longer active';end if;
   update stayb_admission_private.resident_google_accounts set status='approved',approved_at=now()
   where stay=target and status='pending' and exists(select from auth.users u join auth.identities i on i.user_id=u.id and i.provider='google' where u.id=resident_google_accounts.user_id and u.email_confirmed_at is not null and u.deleted_at is null and lower(btrim(u.email))=resident_google_accounts.email and lower(btrim(i.identity_data->>'email'))=resident_google_accounts.email and i.identity_data->>'email_verified'='true');
   if not found then raise exception 'No pending Google connection';end if;
 elsif op='revoke' then
   if target is null then raise exception 'Choose a resident';end if;
   update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=target and revoked_at is null;
   if is_owner then
     update stayb_admission_private.resident_google_accounts set status='revoked',revoked_at=now() where stay=target and status<>'revoked';
   end if;
 elsif op is distinct from 'list' then raise exception 'Invalid action';
 end if;
 return jsonb_build_object('secret',secret,'canApproveGoogle',is_owner,'rows',coalesce((
   select jsonb_agg(jsonb_build_object('id',r.stay,'name',r.name,'building',r.building,'room',r.room,'expires',rp.expires,'googleStatus',case when is_owner then ga.status end,'googleEmail',case when is_owner and ga.status<>'revoked' then ga.email end) order by r.building,r.room,r.name)
   from public.stayb_roster r left join stayb_admission_private.resident_portal_passes rp
   on rp.stay=r.stay and rp.revoked_at is null and rp.expires>now()
   left join stayb_admission_private.resident_google_accounts ga on ga.stay=r.stay
   where r.start_date<=(now() at time zone 'Asia/Kolkata')::date
 ),'[]'::jsonb));
end $function$;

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

-- Rollback-only synthetic fixture for the legacy nivaops-staging schema.
-- NEVER run on production. Requires the old staging schema without the resident portal.
-- Run from psql connected to the isolated staging project; ON_ERROR_STOP terminates on any assertion.
-- The fixture simulates verified auth identities, not a real OAuth callback.
\set ON_ERROR_STOP on
begin;
create schema stayb_admission_private;
alter table public.occupancies add column extension_no_food boolean default false, add column extension_from date;
alter table public.payment_records add column partial_total numeric default 0, add column installments jsonb default '[]', add column receipt_method text, add column receipt_reference text;
create table public.stayb_food(stay uuid primary key references public.occupancies(id),included boolean not null);
create table public.stayb_choices(stay uuid,day date,meal int,choice text,primary key(stay,day,meal),check(choice in ('eat','skip','pack')),check(choice<>'pack' or meal=1));
create table public.stayb_passes(scope text primary key,digest bytea not null,expires timestamptz not null);
create table public.stayb_monthly_admissions(id uuid primary key,submitted_at timestamptz,intake jsonb);
create table stayb_admission_private.resident_portal_passes(stay uuid primary key references public.occupancies(id),digest bytea not null,expires timestamptz not null,issued_at timestamptz default now(),revoked_at timestamptz);
create view public.stayb_roster as select o.id stay,t.name,r.room_number room,p.name building,f.included,o.start_date,coalesce(o.end_date,o.notice_end_date) until_day
from public.occupancies o join public.tenants t on t.id=o.tenant_id join public.properties p on p.id=o.property_id join public.rooms r on r.id=o.room_id left join public.stayb_food f on f.stay=o.id
where o.status='active' and t.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and p.organization_id=t.organization_id and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4');
\ir ../docs/stayb_google_resident_rent.sql
revoke all on function public.stayb_resident_portal_admin(text,uuid) from public,anon; grant execute on function public.stayb_resident_portal_admin(text,uuid) to authenticated;
create trigger synthetic_checkout_155 after update of status on public.occupancies for each row when(old.status='active' and new.status<>'active') execute function stayb_admission_private.revoke_portal_on_checkout();
insert into public.organizations(id,name) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic test only') on conflict(id) do nothing;
insert into public.properties(id,organization_id,name) values('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d58a3cb8-9b68-4947-b743-0da9f0e27a41','Synthetic test only') on conflict(id) do nothing;
insert into auth.users(id,email,email_confirmed_at,aud,role) values ('f1550000-0000-4000-8000-000000000001','synthetic-pr155-1@example.invalid',now(),'authenticated','authenticated'),('f1550000-0000-4000-8000-000000000002','synthetic-pr155-2@example.invalid',now(),'authenticated','authenticated'),('f1550000-0000-4000-8000-000000000003','synthetic-pr155-3@example.invalid',now(),'authenticated','authenticated'),('f1550000-0000-4000-8000-000000000004','synthetic-pr155-4@example.invalid',now(),'authenticated','authenticated'),('f1550000-0000-4000-8000-000000000005','synthetic-pr155-5@example.invalid',now(),'authenticated','authenticated'),('f1550000-0000-4000-8000-000000000006','synthetic-pr155-6@example.invalid',now(),'authenticated','authenticated');
insert into auth.identities(provider_id,user_id,identity_data,provider) values ('synthetic-pr155-1','f1550000-0000-4000-8000-000000000001','{"sub":"synthetic-pr155-1","email":"synthetic-pr155-1@example.invalid","email_verified":true}','google'),('synthetic-pr155-2','f1550000-0000-4000-8000-000000000002','{"sub":"synthetic-pr155-2","email":"synthetic-pr155-2@example.invalid","email_verified":true}','google'),('synthetic-pr155-3','f1550000-0000-4000-8000-000000000003','{"sub":"synthetic-pr155-3","email":"synthetic-pr155-3@example.invalid","email_verified":false}','google');
insert into public.memberships(organization_id,user_id,role) values('d58a3cb8-9b68-4947-b743-0da9f0e27a41','f1550000-0000-4000-8000-000000000004','owner'),('d58a3cb8-9b68-4947-b743-0da9f0e27a41','f1550000-0000-4000-8000-000000000005','manager'),('d58a3cb8-9b68-4947-b743-0da9f0e27a41','f1550000-0000-4000-8000-000000000006','staff');
insert into public.rooms(id,property_id,room_number,capacity) values('f1550000-0000-4000-8000-000000000010','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','SYNTHETIC-PR155',2);
insert into public.beds(id,room_id,bed_number) values('f1550000-0000-4000-8000-000000000011','f1550000-0000-4000-8000-000000000010','155-1'),('f1550000-0000-4000-8000-000000000012','f1550000-0000-4000-8000-000000000010','155-2');
insert into public.tenants(id,organization_id,property_id,name,phone,join_date) values('f1550000-0000-4000-8000-000000000021','d58a3cb8-9b68-4947-b743-0da9f0e27a41','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','Synthetic A','00000001551',current_date-1),('f1550000-0000-4000-8000-000000000022','d58a3cb8-9b68-4947-b743-0da9f0e27a41','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','Synthetic B','00000001552',current_date-1);
insert into public.occupancies(id,tenant_id,property_id,room_id,bed_id,start_date,monthly_rent) values('f1550000-0000-4000-8000-000000000031','f1550000-0000-4000-8000-000000000021','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','f1550000-0000-4000-8000-000000000010','f1550000-0000-4000-8000-000000000011',current_date-1,7500),('f1550000-0000-4000-8000-000000000032','f1550000-0000-4000-8000-000000000022','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','f1550000-0000-4000-8000-000000000010','f1550000-0000-4000-8000-000000000012',current_date-1,7500);
insert into public.stayb_food values('f1550000-0000-4000-8000-000000000031',true),('f1550000-0000-4000-8000-000000000032',false);
insert into public.stayb_monthly_admissions values('f1550000-0000-4000-8000-000000000022',now(),'{"email":"SYNTHETIC-PR155-2@example.invalid"}');
insert into stayb_admission_private.resident_portal_passes(stay,digest,expires) values('f1550000-0000-4000-8000-000000000031',sha256(convert_to(repeat('a',64),'UTF8')),now()+interval '1 day'),('f1550000-0000-4000-8000-000000000032',sha256(convert_to(repeat('b',64),'UTF8')),now()+interval '1 day');
insert into public.stayb_passes values('f1550000-0000-4000-8000-000000000031'::text,sha256(convert_to(repeat('c',64),'UTF8')),now()+interval '1 day');
insert into public.payment_records(property_id,tenant_id,occupancy_id,month,amount,partial_total,installments,status,amount_collected,paid_at,receipt_method,receipt_reference)
values('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','f1550000-0000-4000-8000-000000000021','f1550000-0000-4000-8000-000000000031',to_char(now() at time zone 'Asia/Kolkata','YYYY-MM'),5000,2500,'[{"amount":2500,"at":"2026-12-01","method":"cash","reference":"test partial"}]','paid',4000,now(),'UPI','test final'),
('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','f1550000-0000-4000-8000-000000000022','f1550000-0000-4000-8000-000000000032',to_char(now() at time zone 'Asia/Kolkata','YYYY-MM'),6000,1500,'[{"amount":1500,"method":"cash"}]','unpaid',null,null,null,null)
 on conflict(occupancy_id,month) do update set amount=excluded.amount,partial_total=excluded.partial_total,installments=excluded.installments,status=excluded.status,amount_collected=excluded.amount_collected,paid_at=excluded.paid_at,receipt_method=excluded.receipt_method,receipt_reference=excluded.receipt_reference;
set local role authenticated;
do $test$
declare h jsonb; d date:=(now() at time zone 'Asia/Kolkata')::date;
begin
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000003'::text,true);
begin perform public.stayb_resident_claim_google(repeat('b',64));raise exception 'ASSERT unverified identity allowed';exception when others then if sqlerrm not like '%verified Google%' then raise;end if;end;
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000001'::text,true);
begin perform public.stayb_resident_claim_google(repeat('c',64));raise exception 'ASSERT legacy meal token allowed';exception when others then if sqlerrm not like '%Invite expired or invalid%' then raise;end if;end;
if public.stayb_resident_claim_google(repeat('a',64))->>'status'<>'pending' then raise exception 'ASSERT legacy should be pending';end if;
h:=public.stayb_resident_google_home();if h->>'status'<>'pending' or h?'bills' then raise exception 'ASSERT pending leaked data';end if;
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000005'::text,true);
h:=public.stayb_resident_portal_admin('list',null);if h->>'canApproveGoogle'<>'false' or exists(select from jsonb_array_elements(h->'rows') x where x->>'googleEmail' is not null) then raise exception 'ASSERT manager approval/email';end if;
begin perform public.stayb_resident_portal_admin('approve_google','f1550000-0000-4000-8000-000000000031');raise exception 'ASSERT manager permitted';exception when others then if sqlerrm not like '%Owner access required%' then raise;end if;end;
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000006'::text,true);
begin perform public.stayb_resident_portal_admin('approve_google','f1550000-0000-4000-8000-000000000031');raise exception 'ASSERT staff permitted';exception when others then if sqlerrm not like '%Manager access required%' then raise;end if;end;
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000004'::text,true);
perform public.stayb_resident_portal_admin('approve_google','f1550000-0000-4000-8000-000000000031');
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000001'::text,true);
h:=public.stayb_resident_google_home();if h->>'status'<>'approved' or h#>>'{profile,name}'<>'Synthetic A' or jsonb_array_length(h->'bills')<>1 or (h#>>'{bills,0,billed}')::numeric<>7500 or (h#>>'{bills,0,received}')::numeric<>6500 or (h#>>'{bills,0,deduction}')::numeric<>1000 or (h#>>'{bills,0,outstanding}')::numeric<>0 then raise exception 'ASSERT paid discount/calculation %',h;end if;
h:=public.stayb_resident_google_meals(d,null);if jsonb_array_length(h->'meals')<>3 then raise exception 'ASSERT with food';end if;
begin perform public.stayb_resident_claim_google(repeat('b',64));raise exception 'ASSERT duplicate stay';exception when others then if sqlerrm not like '%already linked%' then raise;end if;end;
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000002'::text,true);
if public.stayb_resident_claim_google(repeat('b',64))->>'status'<>'approved' then raise exception 'ASSERT verified exact email';end if;
h:=public.stayb_resident_google_home();if h->>'status'<>'approved' or h#>>'{profile,name}'<>'Synthetic B' or jsonb_array_length(h->'bills')<>1 or (h#>>'{bills,0,billed}')::numeric<>7500 or (h#>>'{bills,0,received}')::numeric<>1500 or (h#>>'{bills,0,outstanding}')::numeric<>6000 then raise exception 'ASSERT partial isolation %',h;end if;
begin perform public.stayb_resident_google_meals(d,null);raise exception 'ASSERT no food allowed';exception when others then if sqlerrm not like '%Inactive meal plan%' then raise;end if;end;
begin perform public.stayb_resident_claim_google(repeat('a',64));raise exception 'ASSERT stealing allowed';exception when others then if sqlerrm not like '%already has a Google connection%' then raise;end if;end;
end $test$;
reset role;
update public.occupancies set status='ended',end_date=current_date where id='f1550000-0000-4000-8000-000000000031';
set local role authenticated;
do $test$
begin
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000001'::text,true);
if public.stayb_resident_google_home()->>'status'<>'unlinked' then raise exception 'ASSERT checkout revocation';end if;
begin perform public.stayb_resident_google_meals(current_date,null);raise exception 'ASSERT checkout meal access';exception when others then if sqlerrm not like '%Access expired or invalid%' then raise;end if;end;
end $test$;
reset role;
do $test$ begin if not exists(select from stayb_admission_private.resident_google_accounts where stay='f1550000-0000-4000-8000-000000000031' and status='revoked') then raise exception 'ASSERT checkout persisted';end if;end $test$;
delete from auth.identities where provider_id='synthetic-pr155-2' and user_id='f1550000-0000-4000-8000-000000000002';
set local role authenticated;
do $test$ begin
perform set_config('request.jwt.claim.sub','f1550000-0000-4000-8000-000000000002',true);
if public.stayb_resident_google_home()->>'status'<>'unlinked' then raise exception 'ASSERT Google identity unlink';end if;
end $test$;
reset role;
set local role anon;
do $test$ begin
begin perform public.stayb_resident_google_home();raise exception 'ASSERT anonymous finance';exception when insufficient_privilege then null;end;
end $test$;
reset role;
rollback;
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
const db=new PGlite()
await db.exec("set timezone='Asia/Kolkata'")
const exec=s=>db.exec(s)
const Q=async s=>(await db.query(s)).rows[0]?.result
const id=n=>'15000000-0000-4000-8000-'+String(n).padStart(12,'0')
const core='ab8a2c26-c6fd-436d-8c10-6fa3a826743c',elite='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4',company='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const fixture=String.raw`
create role anon;create role authenticated;create role service_role;
create schema auth;create schema stayb_admission_private;create schema vault;create schema nivaops_review;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
grant usage on schema auth to anon,authenticated,service_role;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
create table auth.identities(user_id uuid references auth.users,provider text,identity_data jsonb);
create table public.properties(id uuid primary key,organization_id uuid,name text,status text default 'active',is_demo bool default false);
create table public.rooms(id uuid primary key,property_id uuid references public.properties,room_number text,floor text,status text default 'active');
create table public.beds(id uuid primary key,room_id uuid references public.rooms,bed_number text);
create table public.tenants(id uuid primary key,organization_id uuid,name text);
create table public.occupancies(id uuid primary key,tenant_id uuid references public.tenants,property_id uuid references public.properties,room_id uuid references public.rooms,bed_id uuid references public.beds,start_date date,status text default 'active',end_date date,notice_end_date date,extension_no_food bool default false,extension_from date,rent_due_day int default 1);
create table public.memberships(user_id uuid,organization_id uuid,role text);
create function public.finance_allowed(company uuid, capability text) returns boolean language sql security definer as $$select exists(select 1 from public.memberships where user_id=auth.uid() and organization_id=company and role in ('owner','manager'))$$;
alter table public.occupancies add column monthly_rent numeric default 7500,add column extension_daily_rate int,add column deposit_status text default 'held',add column deposit_amount numeric default 500;
create table public.payment_records(id uuid primary key,occupancy_id uuid,tenant_id uuid,property_id uuid,month text,status text,amount numeric,amount_collected numeric,partial_total numeric default 0,installments jsonb default '[]',due_day int,paid_at timestamptz,receipt_method text,receipt_reference text,payment_link text,payment_link_id uuid);
create table nivaops_review.monthly_archive_events(id bigint generated always as identity,form uuid,archived boolean);

create table public.stayb_monthly_admissions(id uuid primary key,submitted_at timestamptz,intake jsonb,linked_stay_id uuid);
create table public.stayb_passes(scope text primary key,digest bytea not null,expires timestamptz not null);
create table stayb_admission_private.resident_portal_passes(stay uuid primary key references public.occupancies,digest bytea not null,expires timestamptz not null,issued_at timestamptz not null default now(),revoked_at timestamptz);
create table public.stayb_food(stay uuid primary key,included boolean);
create table public.stayb_choices(stay uuid,day date,meal integer,choice text,primary key(stay,day,meal),check(choice in ('eat','skip','pack')),check(choice<>'pack' or meal=1));
create view public.stayb_roster as select o.id stay,t.name,r.room_number room,p.name building,f.included,o.start_date,coalesce(o.end_date,o.notice_end_date) until_day
from public.occupancies o join public.tenants t on t.id=o.tenant_id join public.properties p on p.id=o.property_id join public.rooms r on r.id=o.room_id left join public.stayb_food f on f.stay=o.id
where o.status='active' and t.organization_id='d58a3cb8-9b68-4947-b743-0da9f0e27a41' and p.organization_id=t.organization_id and p.id in ('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4');
-- Local fake Vault only. These are synthetic strings, not any real network.
create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
create view vault.decrypted_secrets as select id,secret decrypted_secret from vault.secrets;
create function vault.create_secret(packed text,unused text,description text) returns uuid language sql as $$insert into vault.secrets(secret) values(packed) returning id$$;
create function vault.update_secret(secret_ref uuid,packed text) returns void language sql as $$update vault.secrets set secret=packed where id=secret_ref$$;
`
try{
await exec(fixture)
await exec(fs.readFileSync(new URL('../supabase/migrations/20261223073501_stayb_private_welcome_wifi.sql',import.meta.url),'utf8'))
const extension=fs.readFileSync(new URL('../supabase/migrations/20261228180242_stayb_extension_receipts.sql',import.meta.url),'utf8')
await exec(extension.slice(0,extension.indexOf('revoke all on function nivaops_review.early_extension_projection')))
const residentMigration=fs.readFileSync(new URL('../supabase/migrations/20261229024500_stayb_google_resident.sql',import.meta.url),'utf8')
// Production dependency fingerprints are separately verified against live catalog.
await exec(residentMigration.slice(residentMigration.indexOf('-- Resident Google sign-in pilot.')))
await exec(`create trigger synthetic_checkout after update of status on public.occupancies for each row when(old.status='active' and new.status<>'active') execute function stayb_admission_private.revoke_portal_on_checkout();`)
await exec(`insert into public.properties(id,organization_id,name) values('${core}','${company}','Synthetic Core'),('${elite}','${company}','Synthetic Elite');`)
for(let i=1;i<=7;i++) {
 const verified=i!==7;
 await exec(`insert into auth.users(id,email,email_confirmed_at) values('${id(i)}','synthetic-${i}@example.invalid',now());insert into auth.identities values('${id(i)}','google','{"email":"synthetic-${i}@example.invalid","email_verified":${verified}}');`)
}
await exec(`insert into public.memberships values('${id(10)}','${company}','owner'),('${id(11)}','${company}','manager'),('${id(12)}','${company}','staff');`)
for(let i=1;i<=6;i++){
 const prop=i===1?core:elite, room=['10','G1','F2','S3','G4','F5'][i-1];
 await exec(`insert into public.rooms values('${id(20+i)}','${prop}','${room}',null,'active');
 insert into public.beds values('${id(30+i)}','${id(20+i)}','1');
 insert into public.tenants values('${id(40+i)}','${company}','Synthetic ${i}');
 insert into public.occupancies(id,tenant_id,property_id,room_id,bed_id,start_date) values('${id(50+i)}','${id(40+i)}','${prop}','${id(20+i)}','${id(30+i)}',current_date-1);
 insert into public.stayb_food values ('${id(50+i)}',${i!==3});
 insert into stayb_admission_private.resident_portal_passes(stay,digest,expires) values ('${id(50+i)}',sha256(convert_to(repeat('${i}',64),'UTF8')),now()+interval '1 day');`)
 if(i<=4)await exec(`insert into public.stayb_monthly_admissions values('${id(40+i)}',now(),'{"email":"synthetic-${i}@example.invalid"}',null);`)
}
await exec(`insert into public.stayb_monthly_admissions values('${id(96)}',now(),'{"email":"synthetic-6@example.invalid"}','${id(56)}');`)
const auth=async (n,role='authenticated')=>{await exec(`reset role;set role ${role};select set_config('request.jwt.claim.sub','${id(n)}',false);select set_config('request.jwt.claims','{"amr":[{"method":"oauth"}]}',false);`)}
const owner=()=>auth(10)
await auth(1)
assert.equal(await Q('select public.stayb_resident_google_enabled() result'),false)
assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'pilot')
await assert.rejects(Q("select public.stayb_resident_claim_google(repeat('1',64)) result"),/not enabled/)
await assert.rejects(Q('select public.stayb_resident_google_rent() result'),/Access expired/)
await assert.rejects(Q('select public.stayb_set_resident_google_enabled(true,true) result'),/Owner access/)
await owner()
assert.equal(await Q('select public.stayb_set_resident_google_enabled(true,true) result'),true)
let list=await Q("select public.stayb_welcome_admin('list') result")
for(const scope of list.scopes){
 const result=await Q(`select public.stayb_welcome_admin('save','${scope.scope}','synthetic-${scope.scope}','SYNTHETIC_TEST_VALUE','${JSON.stringify(scope.rooms)}'::jsonb,true) result`)
 assert(!JSON.stringify(result).includes('SYNTHETIC_TEST_VALUE'))
}
const scopeNames=['stayb_all','elite_ground','elite_first','elite_second'];
for(let i=1;i<=4;i++){
 await auth(i);
 assert.equal((await Q(`select public.stayb_resident_claim_google(repeat('${i}',64)) result`)).status,'approved')
 let h=await Q('select public.stayb_resident_google_home() result')
 assert.equal(h.profile.name,'Synthetic '+i); assert.equal(h.rentAvailable,true);assert(!('bills' in h));
 let meta=await Q('select public.stayb_resident_google_welcome(false) result')
 assert.equal(meta.wifi,null);assert.equal(meta.wifi_available,true)
 let data=await Q('select public.stayb_resident_google_welcome(true) result')
 assert.equal(data.wifi.ssid,'synthetic-'+scopeNames[i-1])
 const tok=await Q(`select public.stayb_resident_welcome(repeat('${i}',64),true) result`)
 assert.deepEqual(tok.wifi,data.wifi)
 if(i===3)await assert.rejects(Q('select public.stayb_resident_google_meals(current_date,null) result'),/Inactive meal plan/)
 else assert.equal((await Q('select public.stayb_resident_google_meals(current_date,null) result')).meals.length,3)
}
await exec('reset role')
await exec(`insert into public.payment_records(id,occupancy_id,tenant_id,property_id,month,status,amount,amount_collected,partial_total,installments,due_day,paid_at,receipt_method) values
 ('${id(101)}','${id(51)}','${id(41)}','${core}','2026-12','paid',3500,3500,4000,'[{"amount":4000,"at":"2026-12-01","method":"UPI"}]',30,now(),'UPI'),
 ('${id(102)}','${id(52)}','${id(42)}','${elite}','2026-12','unpaid',7500,null,0,'[]',25,null,null),
 ('${id(103)}','${id(52)}','${id(42)}','${elite}','2027-01','unpaid',7500,null,0,'[]',25,null,null);
 insert into nivaops_review.extension_early_agreements(bill,stay,org,property,tenant,bill_month,starts,ends,ordinary_gross,extension_gross,held_deposit,actor)
 values('${id(102)}','${id(52)}','${company}','${elite}','${id(42)}','2026-12','2026-12-25','2027-01-12',750000,450000,50000,'${id(10)}');
 insert into nivaops_review.extension_early_receipts(id,bill,org,amount,receipt_date,method,reference,reference_key,reason,actor,reviewed_request)
 values('${id(200)}','${id(102)}','${company}',400000,'2026-12-26','upi','','','synthetic','${id(10)}','{}');`)
await auth(1)
let own=await Q('select public.stayb_resident_google_rent() result')
assert.equal(own.bills.length,1);assert.equal(own.bills[0].received,7500);assert.equal(own.bills[0].billed,7500);assert.equal(own.bills[0].receipts.length,2)
await auth(2)
own=await Q('select public.stayb_resident_google_rent() result')
assert.equal(own.bills.length,1);assert.equal(own.bills[0].received,4000);assert.equal(own.bills[0].outstanding,null);assert.equal(own.bills[0].status,'review');assert.equal(own.bills[0].receipts.length,1)
await exec('reset role')
await exec(`insert into nivaops_review.extension_decisions(bill,actor,posted_at,outcome,credit,reviewed) values('${id(102)}','${id(10)}',now(),'extension',50000,'{}')`)
await auth(2)
own=await Q('select public.stayb_resident_google_rent() result');const extensionBill=own.bills.find(b=>b.month==='2026-12')
assert.equal(extensionBill.billed,4500);assert.equal(extensionBill.received,4000);assert.equal(extensionBill.deduction,500);assert.equal(extensionBill.outstanding,0);assert.equal(extensionBill.receipts.length,1)
await auth(1)
await assert.rejects(Q("select public.stayb_resident_claim_google(repeat('2',64)) result"),/already has a Google connection/)
await auth(5)
assert.equal((await Q("select public.stayb_resident_claim_google(repeat('5',64)) result")).status,'pending')
assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'pending')
await assert.rejects(Q('select public.stayb_resident_google_welcome(true) result'),/Access expired or invalid/)
await auth(7)
await assert.rejects(Q("select public.stayb_resident_claim_google(repeat('6',64)) result"),/verified Google/)
await auth(6);assert.equal((await Q("select public.stayb_resident_claim_google(repeat('6',64)) result")).status,'approved')
await auth(11)
list=await Q("select public.stayb_resident_portal_admin('list') result")
assert(!list.rows.some(r=>r.googleEmail!==null))
await assert.rejects(Q(`select public.stayb_approve_resident_google('${id(55)}','synthetic-5@example.invalid',now()) result`),/Owner access/)
await owner()
list=await Q("select public.stayb_resident_portal_admin('list') result")
const pending=list.rows.find(r=>r.id===id(55));
await assert.rejects(Q(`select public.stayb_approve_resident_google('${id(55)}','synthetic-5@example.invalid',now()-interval '1 day') result`),/request changed/)
await Q(`select public.stayb_approve_resident_google('${id(55)}','synthetic-5@example.invalid','${pending.googleRequestedAt}'::timestamptz) result`)
await auth(5);assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'approved')
await exec('reset role')
await exec(`update public.rooms set floor='first' where id='${id(25)}';`)
await auth(5);assert.equal((await Q('select public.stayb_resident_google_welcome(true) result')).wifi,null)
await exec('reset role')
await exec(`update public.occupancies set status='ended',end_date=current_date where id='${id(55)}';`)
await auth(5);assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'unlinked')
await assert.rejects(Q('select public.stayb_resident_google_welcome(true) result'),/Access expired or invalid/)
await assert.rejects(Q('select public.stayb_resident_google_rent() result'),/Access expired or invalid/)
await exec('reset role')
await exec(`delete from auth.identities where user_id='${id(6)}';`)
await auth(6);assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'unlinked')
await auth(1)
await exec(`select set_config('request.jwt.claims','{"amr":[{"method":"password"}]}',false)`)
assert.equal((await Q('select public.stayb_resident_google_home() result')).status,'unlinked')
await assert.rejects(Q('select public.stayb_resident_google_rent() result'),/Access expired/)
await auth(1)
await assert.rejects(Q('select count(*) result from stayb_admission_private.resident_google_accounts'),/permission denied/)
await assert.rejects(Q('select count(*) result from public.payment_records'),/permission denied/)
await auth(1,'anon');await assert.rejects(Q('select public.stayb_resident_google_home() result'),/permission denied/)
await assert.rejects(Q('select public.stayb_resident_google_welcome(true) result'),/permission denied/)
console.log('PASS: exact candidate SQL in synthetic PGlite: verified admission and linked paperwork, mismatch approval/manager denial/stale approval, account and pass own Wi-Fi scopes, metadata no credentials, contradictory floor fail-closed, own ordinary and canonical extension receipts, review hold and deposit credit, meals scope, checkout and identity revoke, anonymous denied.')
} finally {await db.close()}

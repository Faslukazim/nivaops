import assert from 'node:assert/strict';
import fs from 'node:fs';
import {periodTotals} from '../src/utils/periodTotals.js';
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite');
const db=new PGlite();
const id=n=>'fe100000-0000-4000-8000-'+String(n).padStart(12,'0');
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',foreign=id(99),owner=id(1),manager=id(2),stranger=id(3),prop=id(5),otherProp=id(6),foreignProp=id(7),stay=id(10),tenant=id(11),bill=id(12),partialBill=id(13),moveInBill=id(14),unknownBill=id(15),unpaidBill=id(16),foreignStay=id(17),foreignTenant=id(18),account=id(19),partialStay=id(30),partialTenant=id(31),moveStay=id(32),moveTenant=id(33),unknownStay=id(34),unknownTenant=id(35),unpaidStay=id(36),unpaidTenant=id(37);
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const chunk=(s,start,end)=>{const a=s.indexOf(start),b=end?s.indexOf(end,a+start.length):s.length;if(a<0||b<0)throw new Error('Fixture source not found');return s.slice(a,b);};
const num=n=>Number(n);
try{
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema nivaops_review;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
create table public.organizations(id uuid primary key);
create table public.properties(id uuid primary key,organization_id uuid,name text,status text,is_demo boolean);
create table public.memberships(organization_id uuid,user_id uuid,role text,email text);
create table public.tenants(id uuid primary key,organization_id uuid,name text);
create table public.occupancies(id uuid primary key,tenant_id uuid,property_id uuid,status text,start_date date,end_date date,monthly_rent numeric,deposit_amount numeric,admission_fee numeric,deposit_pre_accounted boolean,deposit_status text,deposit_settled_at timestamptz,notice_deposit_action text,booking_advance numeric,extension_no_food boolean,extension_from date,notice_end_date date,checkout_summary jsonb,correction_reason varchar(500));
create table public.payment_records(id uuid primary key,tenant_id uuid,property_id uuid,occupancy_id uuid,month text,due_day integer,amount numeric,status text,paid_at timestamptz,amount_collected numeric,partial_total numeric not null default 0,installments jsonb not null default '[]',receipt_method text,receipt_reference varchar(100),correction_reason varchar(500),unique(occupancy_id,month));
create table public.expenses(id uuid primary key,organization_id uuid,property_id uuid,category text not null constraint expenses_category_check check(category in ('building_rent','food','deposit_refund','misc')),amount numeric not null check(amount>=0),description text,expense_date date,is_shared boolean not null default false,is_scheduled_payment boolean not null default false,refund_stay uuid,payment_method text,payment_reference varchar(100),reversed_at timestamptz,reversal_reason text,reversed_by uuid,correction_reason varchar(500));
create unique index one_active_stay_refund on expenses(refund_stay) where refund_stay is not null and reversed_at is null;
create table public.stayb_food(stay uuid,included boolean);
create table public.income_records(id uuid,organization_id uuid,property_id uuid,date date,amount numeric,name text,category text,reversed_at timestamptz,short_stay_receipt_method text,short_stay_receipt_reference varchar(100));
create table public.bookings(id uuid,property_id uuid,organization_id uuid,name text,advance_history jsonb,refund_expense_id uuid,status text,advance_amount numeric,refund_due numeric,cancelled_on date);
create table nivaops_review.reconciliation(source_id uuid,action text);
create table nivaops_review.period_events(seq bigserial primary key,org uuid,ym text,closed boolean,actor uuid,reason text,snapshot jsonb,event_at timestamptz default now());
create table nivaops_review.reopened_changes(event_seq bigint,actor uuid,source_table text,action text,before_values jsonb,after_values jsonb);
create table nivaops_review.ledger(org uuid,source text,record_id uuid,event text,actor uuid,actor_label text,reason text,previous jsonb,current_values jsonb);
create table nivaops_review.opening_costs(id uuid,organization_id uuid,service_period text);
create table nivaops_review.money_accounts(id uuid,company uuid,opening_balance numeric,opened_on date);
create table nivaops_review.money_allocations(company uuid,account uuid,source_key text);
create table nivaops_review.money_movements(company uuid,from_account uuid,to_account uuid,kind text,amount numeric,day date,reversed_at timestamptz,principal numeric,interest numeric,reference text);
create function nivaops_review.service_costs(company uuid,first_day date) returns jsonb language sql stable as $$select '[]'::jsonb$$;
create function public.finance_allowed(company uuid,right_name text) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.memberships m where m.organization_id=company and m.user_id=auth.uid() and m.role in ('owner','manager'))$$;
create function public.is_org_owner_or_manager(company uuid) returns boolean language sql stable set search_path='' as $$select public.finance_allowed(company,'reports')$$;
insert into organizations values('${org}'),('${foreign}');
insert into properties values('${prop}','${org}','Elite','active',false),('${otherProp}','${org}','StayB','active',false),('${foreignProp}','${foreign}','Foreign','active',false);
insert into memberships values('${org}','${owner}','owner','owner@example.invalid'),('${org}','${manager}','manager','manager@example.invalid'),('${foreign}','${stranger}','owner','foreign@example.invalid');
insert into tenants values('${tenant}','${org}','Synthetic tenant'),('${foreignTenant}','${foreign}','Foreign synthetic'),('${partialTenant}','${org}','Partial'),('${moveTenant}','${org}','Move-in'),('${unknownTenant}','${org}','Unknown'),('${unpaidTenant}','${org}','Unpaid');
grant select on public.tenants,public.properties to authenticated;grant select,insert,update,delete on public.expenses,public.payment_records,public.occupancies to authenticated;
`);
const money=read('supabase/migrations/20261223032218_owner_money_movement_reconciliation.sql');
await db.exec(chunk(money,'create or replace function nivaops_review.money_sources(', 'create or replace function nivaops_review.check_money_loan('));
await db.exec(chunk(money,'CREATE OR REPLACE FUNCTION public.finance_period('));
const dep=chunk(read('supabase/migrations/20261216000800_checkout_and_refunds.sql'),'create function public.link_deposit_refund()', 'create function public.checkout_stay(')
 .replace("if new.reversed_at is not null then","if new.reversed_at is not null and new.category='deposit_refund' and new.refund_stay is not null then")
 .replace('not public.is_org_owner_or_manager(old.organization_id)',"not public.finance_allowed(old.organization_id,'adjust')");
await db.exec(dep);
const audit=chunk(read('supabase/migrations/20261217000200_financial_controls.sql'),'create function public.audit_money()', '-- Restrictive policies');
await db.exec(audit);
await db.exec(`create trigger zz_audit_update before update or delete on public.expenses for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.expenses for each row execute function public.audit_money();
create trigger zz_audit_update before update or delete on public.payment_records for each row execute function public.audit_money();
create trigger zz_audit_insert after insert on public.payment_records for each row execute function public.audit_money();
create trigger zz_audit_update before update or delete on public.occupancies for each row execute function public.audit_money();`);
await db.exec(chunk(read('supabase/migrations/20261217000100_finance_periods.sql'),'create function public.guard_finance_period()',null));
await db.exec(read('docs/stayb_goodwill_rent_refund.sql'));
const {today,previous,month,previousmonth,first}= (await db.query("select to_char(now() at time zone 'Asia/Kolkata','YYYY-MM-DD') today,to_char((now() at time zone 'Asia/Kolkata')::date-1,'YYYY-MM-DD') previous,to_char(now() at time zone 'Asia/Kolkata','YYYY-MM') as month,to_char(date_trunc('month',now() at time zone 'Asia/Kolkata')-interval '1 month','YYYY-MM') previousmonth,to_char(date_trunc('month',now() at time zone 'Asia/Kolkata'),'YYYY-MM-DD') as first")).rows[0];
for(const [st,person,pid,days] of [[stay,tenant,prop,40],[foreignStay,foreignTenant,foreignProp,40],[partialStay,partialTenant,prop,90],[moveStay,moveTenant,prop,40],[unknownStay,unknownTenant,prop,40],[unpaidStay,unpaidTenant,prop,40]]){
 await db.query("insert into occupancies(id,tenant_id,property_id,status,start_date,end_date,monthly_rent,deposit_amount,admission_fee,deposit_pre_accounted,deposit_status,booking_advance,extension_no_food) values($1,$2,$3,'ended',$4::date-$5::int,$4::date-1,7500,500,500,true,'held',0,false)",[st,person,pid,today,days]);
}
// One normal paid December receipt; a prior move-in mixed receipt; a fully paid
// cycle with installments; an unpaid and a legacy unverified record.
const insertReceipt=async (bid,person,st,ym,amount,status,paidDate,collected,partial,installments,method,reference)=>{
 await db.query("insert into payment_records(id,tenant_id,property_id,occupancy_id,month,due_day,amount,status,paid_at,amount_collected,partial_total,installments,receipt_method,receipt_reference) values($1,$2,$3,$4,$5,7,$6,$7,$8::timestamptz,$9,$10,$11::jsonb,$12,$13)",[bid,person,prop,st,ym,amount,status,paidDate,collected,partial,JSON.stringify(installments),method,reference]);
};
await insertReceipt(bill,tenant,stay,month,7500,'paid',previous,7500,0,[],'UPI','incoming-normal');
const priorDay=(await db.query("select to_char($1::date-1,'YYYY-MM-DD') d",[first])).rows[0].d;
await insertReceipt(partialBill,partialTenant,partialStay,previousmonth,5500,'paid',priorDay,5000,2000,[{id:'partial-x',at:priorDay,amount:2000,method:'UPI',reference:'partial-in'}],'UPI','incoming-partial');
await insertReceipt(moveInBill,moveTenant,moveStay,previousmonth,8500,'paid',priorDay,8500,0,[],'UPI','incoming-move-in');
await insertReceipt(unknownBill,unknownTenant,unknownStay,month,7500,'paid',previous,null,0,[],null,'legacy');
const legacyBill=id(90);await insertReceipt(legacyBill,tenant,stay,previousmonth,7500,'paid',priorDay,7500,0,[],null,null);
await insertReceipt(unpaidBill,unpaidTenant,unpaidStay,month,7500,'unpaid',null,null,0,[],null,null);
// Ensure exact move-in vs monthly fixture: previous month is join month; mixed
// cap subtracts ₹500 fee and ₹500 deposit, partial cap subtracts them too.
const args=(request=id(20),amt=1500,remaining=7500,ref='refund-actual-1',source=bill,sourceStay=stay,day=today)=>[request,sourceStay,source,amt,remaining,day,'UPI',ref,'Owner-approved early departure exception'];
const call=values=>db.query('select public.stayb_record_goodwill_refund($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result',values.length===9?[...values,false,null]:values);
const options=(st=stay)=>db.query('select public.stayb_goodwill_refund_options($1) result',[st]).then(r=>r.rows[0].result);
const voidCall=values=>db.query('select public.stayb_void_goodwill_refund($1,$2,$3) result',values);
const role=async user=>db.exec(`reset role;set test.user_id='${user}';set role authenticated`);
const reset=()=>db.exec('reset role');
const snapshot=()=>db.query('select * from payment_records order by id').then(r=>r.rows);
const report=()=>db.query('select public.finance_period($1,$2) result',[org,month]).then(r=>r.rows[0].result);
const before=await snapshot();
const initial=periodTotals(await db.query('select set_config(\'test.user_id\',$1,false)',[owner]).then(()=>report()),[],true);
// Auth boundary: no anonymous execution or cross-organization access.
await db.exec('set role anon');await assert.rejects(()=>call(args()),/permission denied/);await reset();
for(const user of [manager,stranger,'']) {await role(user);await assert.rejects(()=>call(args()),/owner access required/i);await reset();}
await role(owner);
await assert.rejects(()=>call(args(id(20),1500,7500,'fake-ref',bill,foreignStay)),/actual checkout/);
let list=await options();assert.equal(list.bills.find(b=>b.id===bill).cap,7500);assert.equal((await options(moveStay)).bills.find(b=>b.id===moveInBill).cap,7500);assert.equal((await options(partialStay)).bills.find(b=>b.id===partialBill).cap,7000);
assert.equal((await options(unknownStay)).bills.length,0);assert.equal((await options(unpaidStay)).bills.length,0);
await assert.rejects(()=>call(args(id(20),7501)),/Available paid rent changed/);
await assert.rejects(()=>call(args(id(20),1500,7500,'incoming-normal')),/already uses this payment reference/);
await assert.rejects(()=>call(args(id(20),1500,7500,'future-ref',bill,stay,'2099-01-01')),/actual paid amount/);
await reset();
// Record the actual refundable deposit separately, as part of one synthetic
// bank transfer of ₹2k. Original deposit-specific trigger handles only ₹500.
await role(owner);
const deposit=id(21);
await db.query("insert into public.expenses(id,property_id,organization_id,category,amount,expense_date,is_shared,refund_stay,payment_method,payment_reference) values($1,$2,$3,'deposit_refund',500,$4,false,$5,'UPI','refund-actual-1')",[deposit,prop,org,today,stay]);
const paid=(await call(args())).rows[0].result;assert.equal(paid.ok,true);
assert.equal((await call(args())).rows[0].result.repeat,true);
await assert.rejects(()=>call(args(id(20),1400,7500)),/already used/);
await assert.rejects(()=>call(args(id(22),100,7500,'different-ref')),/Available paid rent changed/);
await assert.rejects(()=>call(args(id(22),100,6000,'refund-actual-1')),/already uses this payment reference/);
list=await options();assert.equal(list.bills.find(b=>b.id===bill).remaining,6000);assert.equal(list.history.length,1);
await assert.rejects(()=>db.query("insert into public.expenses(id,property_id,organization_id,category,amount,expense_date) values($1,$2,$3,'goodwill_rent_refund',50,$4)",[id(23),prop,org,today]),/owner goodwill/);
await assert.rejects(()=>db.query("update public.expenses set amount=100 where id=$1",[id(20)]),/audited goodwill/);
await assert.rejects(()=>db.query("update public.expenses set reversed_at=now(),reversal_reason='fake generic reversal' where id=$1",[id(20)]),/audited goodwill/);
await assert.rejects(()=>db.query("update public.payment_records set status='unpaid' where id=$1",[bill]),/active goodwill refund/);
await assert.rejects(()=>db.query("update public.occupancies set status='active' where id=$1",[stay]),/active goodwill rent refund/);
await reset();assert.deepEqual(await snapshot(),before);
assert.equal((await db.query('select deposit_status from occupancies where id=$1',[stay])).rows[0].deposit_status,'returned');
// Reconciliation consumes each separate cash source once and finance period
// treats the goodwill category as contra-income, not running cost.
const sources=(await db.query("select * from nivaops_review.money_sources($1) where source_key in ($2,$3)",[org,'expense:'+id(20),'expense:'+deposit])).rows;
assert.deepEqual(sources.map(s=>num(s.value)).sort((a,b)=>a-b),[-1500,-500]);
await db.query("insert into nivaops_review.money_accounts values($1,$2,10000,$3)",[account,org,first]);
await db.query("insert into nivaops_review.money_allocations values($1,$2,$3),($1,$2,$4)",[org,account,'expense:'+id(20),'expense:'+deposit]);
assert.equal(num((await db.query('select nivaops_review.money_balance($1,$2,$3) balance',[org,account,today])).rows[0].balance),8000);
let t=periodTotals(await report(),[],true);
assert.equal(t.rentRefunds,1500);assert.equal(t.earned,initial.earned-1500);assert.equal(t.running,initial.running);assert.equal(t.net,initial.net-2000);
assert.equal(periodTotals(await report(),[otherProp],false).rentRefunds,0);
// A closed cash month cannot be edited. Inject a synthetic closure; no real
// month normal operations touched.
await db.query("insert into nivaops_review.period_events(org,ym,closed,actor,reason) values($1,$2,true,$3,'synthetic close')",[org,month,owner]);
await role(owner);await assert.rejects(()=>call(args(id(24),100,6000,'closed-test')),/month is closed/);
await assert.rejects(()=>voidCall([id(25),id(20),'Incorrect recording only']),/month is closed/);await reset();
await db.query("delete from nivaops_review.period_events where org=$1",[org]);
// Atomic rollback if posting the cash row fails after metadata insert.
await db.exec("alter table public.expenses add constraint synthetic_failure check(amount<>123.45)");
await role(owner);await assert.rejects(()=>call(args(id(26),123.45,6000,'rollback-ref')),/synthetic_failure/);await reset();
assert.equal((await db.query('select count(*) n from nivaops_review.goodwill_rent_refunds where id=$1',[id(26)])).rows[0].n,0);
assert.equal((await db.query('select count(*) n from public.expenses where id=$1',[id(26)])).rows[0].n,0);
// Later refund of earlier paid cycle appears only on actual refund day.
await role(owner);assert.equal((await call(args(id(27),100,7000,'earlier-bill-ref',partialBill,partialStay))).rows[0].result.ok,true);await reset();
t=periodTotals(await report(),[],true);assert.equal(t.rentRefunds,1600);assert.equal(t.earned,initial.earned-1600);assert.equal(t.net,initial.net-2100);
assert.deepEqual(await snapshot(),before);
// An audited void is for an erroneous record only. Keep original receipt,
// deposit refund and historical rows unchanged, release its cap, no duplicate
// correction. This test uses only synthetic transactions.
await role(owner);assert.equal((await voidCall([id(28),id(20),'Wrong recording confirmed in fixture'])).rows[0].result.ok,true);
assert.equal((await voidCall([id(28),id(20),'Wrong recording confirmed in fixture'])).rows[0].result.repeat,true);
await assert.rejects(()=>voidCall([id(29),id(20),'Second incorrect void']),/already voided/);
list=await options();assert.equal(list.bills.find(b=>b.id===bill).remaining,7500);assert.ok(list.history.find(r=>r.id===id(20)).voided_at);
await reset();assert.deepEqual(await snapshot(),before);
assert.equal((await db.query('select deposit_status from occupancies where id=$1',[stay])).rows[0].deposit_status,'returned');
assert.equal(num((await db.query('select nivaops_review.money_balance($1,$2,$3) balance',[org,account,today])).rows[0].balance),9500);
t=periodTotals(await report(),[],true);assert.equal(t.rentRefunds,100);assert.equal(t.earned,initial.earned-100);assert.equal(t.net,initial.net-600);
await role(owner);
const legacy=(await options()).bills.find(x=>x.id===legacyBill);
assert.equal(legacy.requires_source_confirmation,true);assert.equal(legacy.cap,6500);
const legacyArgs=args(id(91),100,6500,'refund-legacy',legacyBill);
await assert.rejects(()=>call(legacyArgs),/Legacy receipt requires owner confirmation/);
await assert.rejects(()=>call([...legacyArgs,true,'short']),/Legacy receipt requires owner confirmation/);
await assert.rejects(()=>call([...legacyArgs,false,'Verified original receipt from cash register']),/Legacy receipt requires owner confirmation/);
const evidence='Original entry verified against historical cash register';
await assert.rejects(()=>call([...args(id(92),100,7500,'unknown-ref',unknownBill,unknownStay),true,evidence]),/Available paid rent changed/);
assert.equal((await call([...legacyArgs,true,evidence])).rows[0].result.ok,true);
assert.equal((await call([...legacyArgs,true,evidence])).rows[0].result.repeat,true);
await assert.rejects(()=>call([...legacyArgs,true,'Different historical evidence']),/already used/);
assert.equal((await options()).history.find(r=>r.id===id(91)).source_verification,evidence);
await reset();assert.deepEqual(await snapshot(),before);
t=periodTotals(await report(),[],true);assert.equal(t.rentRefunds,200);assert.equal(t.earned,initial.earned-200);assert.equal(t.net,initial.net-700);
console.log('PASS: legacy missing receipt method requires explicit owner evidence; recorded incoming payment untouched.');
console.log('PASS: actual-source cap, owner permissions, partial/move-in/unverified guards, separate linked deposit, no receipt edits, generic edit/reverse blocked, idempotency, atomic rollback, closed month, current/later-period contra-income, exact money sources/account balance, audited void.');
}finally{await db.close();}

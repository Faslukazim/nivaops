import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extensionQuote,latestRenewal} from '../src/utils/extension.js';
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite');
const db=new PGlite();
const one=async q=>(await db.query(q)).rows[0];
const renewal='2026-12-10',end='2026-12-23';
assert.equal(extensionQuote(9000,renewal,end,true,500).due,2533);
assert.equal(extensionQuote(9000,renewal,end,false,500).due,3400);
assert.equal(extensionQuote(7500,'2026-12-20','2026-12-23',true,0,350).due,1050);
assert.equal(extensionQuote(7500,'2026-12-20','2026-12-23',false,0,450).due,1350);
assert.equal(extensionQuote(7500,'2026-12-20','2026-12-23',false,500,450).due,850);
assert.equal(latestRenewal('2027-03-02',31),'2027-02-28');
assert.equal(extensionQuote(7500,renewal,'2026-12-11',false,500).valid,false);
try {
await db.exec(`
create role anon; create role authenticated; create schema auth;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function is_org_owner_or_manager(uuid) returns boolean language sql as 'select true';
create function is_property_member(uuid) returns boolean language sql as 'select true';
create table stayb_roster(stay uuid);
create table properties(id uuid primary key,organization_id uuid);
create table tenants(id uuid primary key,status text,organization_id uuid,name text);
create table beds(id uuid primary key,status text);
create table occupancies(id uuid primary key,property_id uuid,tenant_id uuid,bed_id uuid,status text,
 start_date date,end_date date,notice_end_date date,notice_deposit_action text,deposit_amount numeric,
 deposit_status text constraint occupancies_deposit_status_check check(deposit_status in ('held','returned')),
 deposit_settled_at timestamptz,monthly_rent numeric,rent_due_day int);
create table payment_records(id uuid default gen_random_uuid(),occupancy_id uuid,tenant_id uuid,property_id uuid,
 month text,amount numeric,due_day int,status text,paid_at timestamptz,amount_collected numeric,deduction_reason text,
 receipt_method text,receipt_reference text,partial_total numeric default 0,payment_link text,payment_link_id text,unique(occupancy_id,month));
create table expenses(id uuid default gen_random_uuid(),property_id uuid,organization_id uuid,category text,
 amount numeric,expense_date date,is_shared boolean,description text);
`);
const sql=readFileSync('supabase/migrations/20261216000800_checkout_and_refunds.sql','utf8');
await db.exec(sql.replaceAll("(now() at time zone 'Asia/Kolkata')::date","date '2026-12-23'"));
await db.exec(`alter table payment_records add column installments jsonb not null default '[]';
 create function finance_allowed(uuid,text) returns boolean language sql as 'select true';`);
await db.exec(readFileSync('supabase/migrations/20261217001000_checkout_renewal_guard.sql','utf8'));
const dailySql=readFileSync('supabase/migrations/20261220123000_vacate_daily_extension_rates.sql','utf8');
await db.exec(dailySql.replaceAll("(now() at time zone 'Asia/Kolkata')::date","date '2026-12-23'"));
const fixture=async()=>{
 const id=crypto.randomUUID();
 await db.exec(`
 insert into properties values('${id}','${id}');
 insert into tenants values('${id}','active','${id}','Sample');
 insert into beds values('${id}','occupied');
 insert into occupancies(id,property_id,tenant_id,bed_id,status,start_date,deposit_amount,deposit_status,monthly_rent,rent_due_day)
 values('${id}','${id}','${id}','${id}','active','2026-10-10',500,'held',9000,10);
 insert into payment_records(occupancy_id,month,amount,due_day,status) values('${id}','2026-12',9000,10,'unpaid');`);
 return id;
};
const checkout=(id,action,extra=false)=>one(`select checkout_stay('${id}','${id}',${extra?"'2026-12-23'":"'2026-12-10'"},'${action}',${extra?"'2026-12-10',true,2533":"null,false,0"},'UPI',null,'Cash',null,9000,500)`);
const a=await fixture();
await checkout(a,'returned');
assert.equal((await one('select amount from payment_records')).amount,'0');
assert.equal((await one('select payment_method from expenses')).payment_method,'Cash');
const refund=()=>db.exec(`insert into expenses(property_id,category,amount,expense_date,is_shared,refund_stay,payment_method)
 values('${a}','deposit_refund',500,'2026-12-23',false,'${a}','Cash')`);
await assert.rejects(refund(),/refund status/);
await assert.rejects(db.exec('delete from expenses'),/Reverse/);
await db.exec("update expenses set reversal_reason='correction'");
assert.equal((await one('select deposit_status from occupancies')).deposit_status,'held');
await refund();
assert.equal((await one('select count(*) n from expenses where reversed_at is null')).n,1);
const b=await fixture();
await checkout(b,'adjusted',true);
assert.equal(+(await one(`select amount from payment_records where occupancy_id='${b}'`)).amount,2533);
assert.equal((await one(`select deposit_status from occupancies where id='${b}'`)).deposit_status,'adjusted');
const c=await fixture();
await db.exec(`update payment_records set partial_total=100 where occupancy_id='${c}'`);
await assert.rejects(checkout(c,'adjusted',true),/Renewal/);
assert.equal((await one(`select status from beds where id='${c}'`)).status,'occupied');
for (const rate of [350,450]) {
 const stay=await fixture();
 await assert.rejects(db.exec(`update occupancies set extension_daily_rate=400 where id='${stay}'`),/check constraint/);
 await db.exec(`update occupancies set notice_end_date='2026-12-23',extension_from='2026-12-10',
   extension_no_food=${rate===350},extension_daily_rate=${rate} where id='${stay}'`);
 assert.equal((await one(`select status from beds where id='${stay}'`)).status,'occupied');
 assert.equal(Number((await one(`select amount from payment_records where occupancy_id='${stay}'`)).amount),9000);
 await assert.rejects(checkout(stay,'adjusted',true),/Confirm the actual extension payment/);
 const total=13*rate;
 await one(`select checkout_stay('${stay}','${stay}','2026-12-23','later','2026-12-10',
   ${rate===450},${total},'UPI',null,'Cash',null,9000,500)`);
 assert.equal(Number((await one(`select amount_collected from payment_records where occupancy_id='${stay}'`)).amount_collected),total);
 assert.equal((await one(`select extension_no_food from occupancies where id='${stay}'`)).extension_no_food,rate===350);
 assert.equal((await one(`select status from beds where id='${stay}'`)).status,'available');
}
const bill=async id=>one(`select * from payment_records where occupancy_id='${id}' and month='2026-12'`);
for(const day of [9,10,11]){
 const stay=await fixture();
 await db.exec(`update payment_records set tenant_id='${stay}',property_id='${stay}' where occupancy_id='${stay}';
 update occupancies set status='ended',end_date='2026-12-${String(day).padStart(2,'0')}' where id='${stay}'`);
 assert.equal(Number((await bill(stay)).amount),day<=10?0:9000);
 if(day<=10){
   assert.equal((await one(`select checkout_summary from occupancies where id='${stay}'`)).checkout_summary.previous_bills[0].amount,9000);
   await db.exec(`insert into payment_records(occupancy_id,tenant_id,property_id,month,amount,due_day,status)
     values('${stay}','${stay}','${stay}','2027-01',9000,10,'unpaid')`);
   assert.equal((await one(`select count(*) n from payment_records where occupancy_id='${stay}'`)).n,1);
 }
}
for(const scenario of ['paid','partial','admission']){
 const stay=await fixture();
 await db.exec(`update payment_records set tenant_id='${stay}',property_id='${stay}' where occupancy_id='${stay}'`);
 if(scenario==='paid') await db.exec(`update payment_records set status='paid',paid_at=now(),amount_collected=9000 where occupancy_id='${stay}'`);
 if(scenario==='partial') await db.exec(`update payment_records set partial_total=3000,amount=6000 where occupancy_id='${stay}'`);
 if(scenario==='admission') await db.exec(`update occupancies set start_date='2026-12-01' where id='${stay}'`);
 const before=await bill(stay);
 await db.exec(`update occupancies set status='ended',end_date='2026-12-10' where id='${stay}'`);
 assert.deepEqual(await bill(stay),before);
}
const early=await fixture();
await db.exec(`select checkout_stay('${early}','${early}','2026-12-09','later',null,false,0,'UPI',null,'Cash',null,9000,500)`);
assert.equal(Number((await bill(early)).amount),0);
// Exercise the same checkout RPC/trigger chain used by Today and Rooms.
await db.exec(`
  alter table properties add column total_beds integer default 0;
  alter table beds add column room_id uuid;
  create table rooms(id uuid primary key, property_id uuid, status text);
  create table bookings(bed_id uuid, status text);
`);
const controls=readFileSync('supabase/migrations/20261217000200_financial_controls.sql','utf8');
await db.exec(controls.slice(controls.indexOf('create function public.checkout_with_reason('), controls.indexOf('-- Include scheduled commitments')));
const notices=readFileSync('supabase/migrations/20261218000300_notice_reservations.sql','utf8');
await db.exec(notices.slice(notices.indexOf('create function public.reserve_on_departure()'), notices.indexOf(' execute function public.reserve_on_departure();')+' execute function public.reserve_on_departure();'.length));
const booked=await fixture();
await db.exec(`insert into rooms values('${booked}','${booked}','active');
  update beds set room_id='${booked}' where id='${booked}';
  insert into bookings values('${booked}','pending');
  update occupancies set notice_end_date='2026-12-20' where id='${booked}';`);
await db.exec(readFileSync('supabase/migrations/20261220181430_fix_checkout_bed_count_search_path.sql','utf8'));
await db.exec('create trigger trg_sync_total_beds after insert or update or delete on public.beds for each row execute function public.sync_property_total_beds()');
const settle=()=>one(`select checkout_with_reason('${booked}','${booked}','2026-12-20','later',null,false,0,'UPI',null,'UPI',null,9000,500,null)`);
await settle();
const ended=await one(`select status,deposit_status,end_date::text from occupancies where id='${booked}'`);
assert.deepEqual(ended,{status:'ended',deposit_status:'held',end_date:'2026-12-20'});
assert.equal((await one(`select status from beds where id='${booked}'`)).status,'reserved');
assert.equal((await one(`select total_beds from properties where id='${booked}'`)).total_beds,1);
assert.equal((await one(`select count(*) n from expenses where refund_stay='${booked}'`)).n,0);
assert.equal(Number((await bill(booked)).amount),9000);
await assert.rejects(settle(),/no rows/);
assert.equal((await one("select renewal_excluded('2026-12-31','2027-02-28','2027-02',31) ok")).ok,true);
console.log('PASS checkout, extension, adjustment, refund, duplicate, reversal, rollback');
} catch(e){console.error(e.message,e.where);process.exitCode=1;}finally{await db.close();}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {extensionQuote,latestRenewal} from '../src/utils/extension.js';
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite');
const db=new PGlite();
const one=async q=>(await db.query(q)).rows[0];
const renewal='2026-12-10',end='2026-12-23';
assert.equal(extensionQuote(9000,renewal,end,true,500).due,2533);
assert.equal(extensionQuote(9000,renewal,end,false,500).due,3400);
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
console.log('PASS checkout, extension, adjustment, refund, duplicate, reversal, rollback');
} catch(e){console.error(e.message,e.where);process.exitCode=1;}finally{await db.close();}

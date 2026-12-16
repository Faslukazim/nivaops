import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {periodTotals} from '../src/utils/periodTotals.js';
const sample={properties:[{id:'a',beds:3,meals:1},{id:'b',beds:1,meals:2}],cash:[],
 expenses:[{shared:true,category:'salary',description:'Kitchen salary',amount:100},
 {shared:true,category:'cleaning',amount:100},{shared:false,propertyId:'b',category:'loan_emi',amount:500},
 {shared:false,propertyId:'b',category:'deposit_refund',amount:500}]};
const [a,b]=['a','b'].map(id=>periodTotals(sample,[id],false));
assert.equal(a.shared,108.33);
assert.equal(b.shared,91.67);
assert.equal(a.running+b.running,200);
assert.equal(a.outflow+b.outflow,1200);
const db=new PGlite();
const id=crypto.randomUUID();
const run=async sql=>(await db.query(sql)).rows[0]?.v;
const report=(action='view',version='')=>run(`select finance_period('${id}','2026-12','${action}','reviewed','${version}') v`);
try {
await db.exec(`
create role service_role;create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as 'select gen_random_uuid()';
create function is_org_member(uuid) returns boolean language sql as 'select true';
create function is_org_owner_or_manager(uuid) returns boolean language sql as 'select true';
create schema nivaops_review;
create table nivaops_review.reconciliation(source_id uuid,action text);
create table properties(id uuid,name text,organization_id uuid,is_demo boolean);
create table occupancies(id uuid,property_id uuid,status text,start_date date,end_date date,deposit_pre_accounted boolean,deposit_status text,deposit_amount numeric,admission_fee numeric,deposit_settled_at timestamptz,booking_advance numeric,extension_no_food boolean,extension_from date,notice_end_date date,checkout_summary jsonb);
create table stayb_food(stay uuid,included boolean);
create table payment_records(property_id uuid,occupancy_id uuid,month text,amount numeric,status text,amount_collected numeric,paid_at timestamptz,installments jsonb,partial_total numeric,tenant_id uuid,due_day int);
create table expenses(id uuid,organization_id uuid,property_id uuid,category text,description text,expense_date date,reversed_at timestamptz,amount numeric,is_shared boolean);
create table income_records(organization_id uuid,property_id uuid,date date,amount numeric);
create table bookings(id uuid,property_id uuid,organization_id uuid,advance_history jsonb);
insert into properties values('${id}','Stay','${id}',false);
insert into occupancies values('${id}','${id}','active','2026-11-10',null,false,'held',500,500,null,0,false);
insert into payment_records values('${id}','${id}','2026-12',7500,'unpaid',null,null,'[]',0,'${id}',10);
`);
await db.exec(readFileSync('supabase/migrations/20261217000100_finance_periods.sql','utf8').replace("(now() at time zone 'Asia/Kolkata')::date","date '2027-01-10'"));
const first=await report();
assert.equal(first.properties[0].beds,31);
assert.equal(first.properties[0].outstanding,7500);
await db.exec(`insert into expenses values('${id}','${id}','${id}','food','Test','2026-12-03',null,500,true)`);
await assert.rejects(report('close',first.version),/changed/);
await report('close',(await report()).version);
await assert.rejects(db.exec('delete from expenses'),/closed/);
await assert.rejects(db.exec('update payment_records set amount=9000'),/closed/);
await assert.rejects(db.exec("update payment_records set status='paid',paid_at='2026-12-20',amount_collected=7500"),/closed/);
await db.exec("update payment_records set status='paid',paid_at='2027-01-02',amount_collected=7500");
const closed=await report();
assert.equal(closed.properties[0].outstanding,7500);
assert.equal(closed.closed,true);
await assert.rejects(report('reopen','stale'),/changed/);
await report('reopen',closed.version);
await db.exec('delete from expenses');
assert.equal((await report()).closed,false);
assert.equal((await report()).history[0].changes,1);
console.log('PASS reporting, stale review, close, locked writes, later collections, reopen');
} catch(e){console.error(e.message,e.where,e.position);process.exitCode=1}finally{await db.close()}

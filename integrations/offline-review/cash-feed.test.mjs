import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const db=new PGlite();const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const [org,prop,stay,tenant,original,paid,part,otherOrg,otherProp,otherStay,otherTenant,otherBill,ext,otherExt]=Array.from({length:14},(_,i)=>id(i+1));
await db.exec(`
create role anon;create role authenticated;
create schema nivaops_review;
create table properties(id uuid,organization_id uuid,name text,is_demo bool default false);
create table tenants(id uuid,name text);
create table occupancies(id uuid,property_id uuid,tenant_id uuid,admission_fee numeric,deposit_amount numeric,start_date date);
create table payment_records(id uuid,property_id uuid,tenant_id uuid,occupancy_id uuid,month text,status text,paid_at timestamptz,amount_collected numeric,amount numeric,receipt_method text,receipt_reference text,installments jsonb default '[]');
create table bookings(id uuid,property_id uuid,name text,advance_history jsonb,refund_expense_id uuid);
create table income_records(id uuid,date date,amount numeric,name text,category text,short_stay_receipt_method text,short_stay_receipt_reference text,property_id uuid,organization_id uuid,reversed_at timestamptz);
create table expenses(id uuid,expense_date date,amount numeric,category text,description text,payment_method text,payment_reference text,property_id uuid,organization_id uuid,reversed_at timestamp,is_shared bool);
create table nivaops_review.reconciliation(source_id uuid,action text);
create table nivaops_review.extension_early_agreements(bill uuid,stay uuid,org uuid,property uuid,tenant uuid);
create table nivaops_review.extension_early_receipts(id uuid,bill uuid,org uuid,amount bigint,receipt_date date,method text,reference text);
create table nivaops_review.extension_receipt_corrections(receipt uuid,amount bigint,receipt_date date,method text,reference text);
create view nivaops_review.extension_effective_receipts as select r.id,r.bill,r.org,coalesce(c.amount,r.amount) amount,coalesce(c.receipt_date,r.receipt_date) receipt_date,coalesce(c.method,r.method) method,coalesce(c.reference,r.reference) reference from nivaops_review.extension_early_receipts r left join nivaops_review.extension_receipt_corrections c on c.receipt=r.id;
create table nivaops_review.extension_actual_refunds(id uuid,bill uuid,org uuid,amount bigint,refund_date date,method text,reference text);
insert into properties values ('${prop}','${org}','Synthetic building',false),('${otherProp}','${otherOrg}','Other synthetic',false);
insert into tenants values ('${tenant}','Dummy tenant'),('${otherTenant}','Other dummy');
insert into occupancies values ('${stay}','${prop}','${tenant}',500,500,'2026-10-25'),('${otherStay}','${otherProp}','${otherTenant}',500,500,'2026-10-25');
insert into payment_records(id,property_id,tenant_id,occupancy_id,month,status,paid_at,amount_collected,amount,receipt_method,receipt_reference,installments) values
 ('${original}','${prop}','${tenant}','${stay}','2026-12','unpaid',null,null,7500,null,null,'[]'),
 ('${paid}','${prop}','${tenant}','${stay}','2026-10','paid','2026-12-26T04:30:00+00',7000,7500,'UPI','SYNTH_ORIG','[]'),
 ('${part}','${prop}','${tenant}','${stay}','2026-11','unpaid',null,null,4500,null,null,'[{"id":"synthetic-install","amount":3000,"at":"2026-12-25T04:30:00+00","method":"Cash","reference":""}]'),
 ('${otherBill}','${otherProp}','${otherTenant}','${otherStay}','2026-12','unpaid',null,null,7500,null,null,'[]');
insert into nivaops_review.extension_early_agreements values ('${original}','${stay}','${org}','${prop}','${tenant}'),('${otherBill}','${otherStay}','${otherOrg}','${otherProp}','${otherTenant}');
insert into nivaops_review.extension_early_receipts values ('${ext}','${original}','${org}',400000,'2026-12-26','upi','SYNTH_EXT'),('${otherExt}','${otherBill}','${otherOrg}',76500,'2026-12-26','cash','SYNTH_OTHER');
`);
const from=async(org)=>(await db.query('select * from nivaops_review.money_sources($1) order by source_key',[org])).rows;
await db.exec(readFileSync(new URL('money-sources-base.sql',import.meta.url),'utf8'));const before=await from(org);assert.equal(before.length,2);
await db.exec(readFileSync(new URL('money-sources-candidate.sql',import.meta.url),'utf8'));const after=await from(org);assert.equal(after.length,3);
assert.deepEqual(after.filter(r=>!r.source_key.startsWith('extension:')),before);
const receipt=after.find(r=>r.source_key==='extension:'+ext);assert.equal(Number(receipt.value),4000);assert.equal(receipt.kind,'rent');assert.equal(receipt.method,'UPI');assert.equal(receipt.reference,'SYNTH_EXT');assert.ok(receipt.day.toISOString().startsWith('2026-12-26'));
assert.equal(after.reduce((a,r)=>a+Number(r.value),0),14000);
assert.equal((await from(otherOrg)).length,1);assert.equal((await from(otherOrg))[0].source_key,'extension:'+otherExt);
assert.equal((await db.query('select status,amount,amount_collected from payment_records where id=$1',[original])).rows[0].status,'unpaid');
await db.query('insert into nivaops_review.extension_receipt_corrections values($1,390000,$2,$3,$4)',[ext,'2026-12-26','upi','SYNTH_EXT']);
const corrected=await from(org);assert.equal(corrected.length,3);
assert.equal(Number(corrected.find(r=>r.source_key==='extension:'+ext).value),3900);
assert.deepEqual(corrected.filter(r=>!r.source_key.startsWith('extension:')),before);
await db.query('update nivaops_review.extension_receipt_corrections set amount=0 where receipt=$1',[ext]);
assert.deepEqual(await from(org),before);
await db.query('delete from nivaops_review.extension_receipt_corrections where receipt=$1',[ext]);
await db.query('insert into nivaops_review.extension_actual_refunds values($1,$2,$3,50000,$4,$5,$6)',[id(50),original,org,'2026-12-28','upi','SYNTH_REFUND']);
const withRefund=await from(org);assert.equal(withRefund.length,4);
assert.equal(Number(withRefund.find(r=>r.source_key==='extension-refund:'+id(50)).value),-500);
assert.equal(withRefund.reduce((a,r)=>a+Number(r.value),0),13500);
assert.deepEqual(withRefund.filter(r=>!r.source_key.startsWith('extension-refund:')),after);
assert.equal((await from(otherOrg)).length,1);
console.log('PASS exact old vs candidate money_sources: ordinary rent and partial keys unchanged; one extension receipt by historical date, no double-count, cross-org isolated.');await db.close();

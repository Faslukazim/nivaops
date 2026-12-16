import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite')
const db=new PGlite()
const org=crypto.randomUUID(), owner=crypto.randomUUID(), staff=crypto.randomUUID(), other=crypto.randomUUID()
const one=async sql=>(await db.query(sql)).rows[0]?.v
const user=id=>db.exec("set role authenticated;set app.actor='"+id+"'")
try{
await db.exec(`
create schema auth; create schema nivaops_review;
create role anon;create role authenticated;create role service_role;
create function auth.uid() returns uuid language sql as $$select current_setting('app.actor')::uuid$$;
create table memberships(id uuid primary key,organization_id uuid,user_id uuid,role text,email text);
insert into memberships values ('${owner}','${org}','${owner}','owner','owner'),('${staff}','${org}','${staff}','staff','staff');
create table properties(id uuid primary key,organization_id uuid);
insert into properties values('${org}','${org}');
create table beds(id uuid,status text);
create table bookings(id uuid,organization_id uuid,bed_id uuid,status text);
create table occupancies(id uuid,property_id uuid,monthly_rent numeric);
create table expenses(id uuid,organization_id uuid,amount numeric,is_scheduled_payment boolean default false,reversed_at timestamptz,reversed_by uuid,reversal_reason text);
create table income_records(id uuid,organization_id uuid,amount numeric);
create table payment_records(id uuid,property_id uuid,status text,amount numeric,amount_collected numeric,partial_total numeric default 0);
create table cash_flow_items(organization_id uuid);
create table upcoming_bills(organization_id uuid);
create table activity_log(organization_id uuid);
alter table expenses enable row level security;
create policy member on expenses for all using(true) with check(true);
grant usage on schema auth to authenticated;
grant select,insert,update,delete on all tables in schema public to authenticated;
`)
const migration=readFileSync('supabase/migrations/20261217000200_financial_controls.sql','utf8')
// Legacy financial routines and the data-dependent review query are tested separately.
await db.exec(migration.split('-- The original refund trigger')[0]+migration.slice(migration.indexOf('create function public.audit_money'),migration.indexOf('-- Preserve the original routines'))+migration.slice(migration.indexOf('create function public.cancel_stay_booking'),migration.indexOf('create function public.finance_health')))
await user(owner)
await db.exec(`insert into expenses(id,organization_id,amount)values('${org}','${org}',500)`)
await user(staff)
assert.equal(await one('select count(*) v from expenses'),0)
await assert.rejects(one(`select finance_staff('${org}','${staff}',array['audit'],'self') v`),/owner/)
await assert.rejects(one(`select finance_history('${org}') v`),/access/)
const grant=async rights=>{await user(owner);await one(`select finance_staff('${org}','${staff}','{${rights}}','test') v`);await user(staff)}
await grant('expenses')
assert.equal(await one('select count(*) v from expenses'),1)
assert.equal(await one(`select finance_allowed('${other}','expenses') v`),false)
await assert.rejects(db.exec("update expenses set amount=100,correction_reason='test'"),/permission/)
await grant('expenses,adjust')
await assert.rejects(db.exec("update expenses set amount=100"),/reason/)
await db.exec("update expenses set amount=100,correction_reason='correct amount'")
await db.exec(`select reverse_entry('${org}','expenses','${org}','incorrect receipt')`)
await assert.rejects(db.exec(`select reverse_entry('${org}','expenses','${org}','repeat')`),/already/)
await assert.rejects(db.exec('delete from expenses'),/Reverse/)
await grant('')
assert.equal(await one('select count(*) v from expenses'),0)
await user(owner)
const history=await one(`select finance_history('${org}') v`)
assert.equal(history.find(x=>x.event==='REVERSE').actor,staff)
assert.equal(history.find(x=>x.reason==='correct amount').previous.amount,500)
assert.equal(history.find(x=>x.reason==='correct amount').current_values.amount,100)
console.log('PASS owner, restricted staff, grant, correction, reversal, audit, revocation, isolation')
}catch(e){console.error(e.message,e.where,e.position);process.exitCode=1}finally{await db.close()}

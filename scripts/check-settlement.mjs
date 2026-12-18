// Run with PGlite installed, or point PGLITE_MODULE at its ESM entry.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db=new PGlite();
const sql=readFileSync(new URL('../supabase/migrations/20261216000700_receipt_settlement.sql',import.meta.url),'utf8');
const first=async q=>(await db.query(q)).rows[0];
try {
await db.exec(`
create role authenticated; create role anon;
create schema auth;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function public.is_property_member(uuid) returns boolean language sql as 'select true';
create table bookings(id uuid,advance_amount numeric,advance_history jsonb,status text);
create table stayb_payment_passes(id uuid);
create table occupancies(id uuid primary key default gen_random_uuid(),property_id uuid default gen_random_uuid(),tenant_id uuid default gen_random_uuid(),
status text default 'active',payment_status text default 'Unpaid',payment_date date,monthly_rent numeric default 7500,
start_date date default (now() at time zone 'Asia/Kolkata')::date,admission_fee numeric default 500,
deposit_amount numeric default 500,deposit_pre_accounted boolean default false,booking_advance numeric,rent_due_day int);
create table payment_records(id uuid primary key default gen_random_uuid(), occupancy_id uuid, property_id uuid,tenant_id uuid,
month text,amount numeric,status text,due_day int,paid_at timestamptz,amount_collected numeric,deduction_reason text,
payment_link text,payment_link_id text,unique(occupancy_id,month));
`);
await db.exec(sql);
await db.exec(readFileSync(new URL('../supabase/migrations/20261218000100_receipt_date_sync.sql',import.meta.url),'utf8'));
await db.exec(`
create trigger admit after insert on occupancies for each row execute function create_payment_record_on_occupancy();
create trigger booking before insert or update on bookings for each row execute function track_booking_advance();
insert into occupancies(booking_advance) values (4000),(0),(8500);
insert into bookings(advance_amount,advance_receipt) values(4000,'{"method":"Cash"}');
`);
assert.equal((await first("select advance_history->0->>'method' method from bookings")).method,'Cash');
assert.equal((await first('select count(*) n from payment_records where amount=8500')).n,1);
assert.equal((await first("select count(*) n from payment_records where amount=0 and status='paid'")).n,1);
const {id}=await first("select id from payment_records where amount=4500");
const pay=(due,amount,partial,reason='null')=>first(`select collect_rent_payment('${id}',${due},${amount},now(),'UPI','123',${partial},${reason}) result`);
await assert.rejects(pay(4500,3000,false),/deduction/);
await assert.rejects(pay(4500,5000,false),/amount/);
assert.equal((await pay(4500,3000,true)).result.amount,1500);
await assert.rejects(pay(4500,3000,true),/changed/);
assert.equal((await pay(1500,500,true)).result.amount,1000);
assert.equal((await first(`select payment_date from occupancies where id=(select occupancy_id from payment_records where id='${id}')`)).payment_date,null);
await first(`select collect_rent_payment('${id}',1000,800,'2026-11-30T18:30:00Z','UPI','123',false,'Food not taken')`);
const sync=await first(`select o.payment_date::text as receipt,o.paid_bill_month,p.month,
  (p.paid_at at time zone 'Asia/Kolkata')::date::text as ledger
  from occupancies o join payment_records p on p.occupancy_id=o.id where p.id='${id}'`);
assert.equal(sync.receipt,'2026-12-01');
assert.equal(sync.receipt,sync.ledger);
assert.equal(sync.paid_bill_month,sync.month);
await assert.rejects(pay(1000,1000,false),/changed/);
const row=await first(`select p.*,o.payment_status from payment_records p join occupancies o on o.id=p.occupancy_id where p.id='${id}'`);
assert.equal(row.payment_status,'Paid');
assert.equal(row.installments.length,2);
assert.equal(+row.partial_total + +row.amount_collected,4300);
assert.equal(+row.amount - +row.amount_collected,200);
assert.equal(row.receipt_method,'UPI');
await db.exec(`create table properties(id uuid primary key,organization_id uuid);
 insert into properties select distinct property_id,'00000000-0000-0000-0000-000000000001'::uuid from occupancies;`);
await db.exec(readFileSync(new URL('../supabase/migrations/20261218000200_rent_receipt_warnings.sql',import.meta.url),'utf8'));
const next=(await first("select id from payment_records where amount=8500")).id;
const checked=(bill,due,ref,allow=false)=>db.query(
  "select checked_rent_payment($1,$2,100,now(),'UPI',$3,true,null,$4)",[bill,due,ref,allow]);
await assert.rejects(checked(id,1000,'123',true),{code:'P4101'});
await assert.rejects(checked(next,8500,' 1 23 '),{code:'P4102'});
await checked(next,8500,'123',true);
await checked(next,8400,'tx-42');
await assert.rejects(checked(next,8300,'TX-42'),{code:'P4102'});
await checked(next,8300,'  ');
await checked(next,8200,null);
assert.equal(+(await first(`select amount from payment_records where id='${next}'`)).amount,8100);
console.log('Admission, booking method, installment, stale write and deduction checks passed');
} catch(e) {console.error(e.message,e.where);process.exitCode=1;} finally {await db.close();}

import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
const id='00000000-0000-4000-8000-000000000001'
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
await db.exec(`set time zone 'Asia/Kolkata';create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as $$select '${id}'::uuid$$;
create table memberships(user_id uuid,organization_id uuid);
create table properties(id uuid,organization_id uuid,name text,upi_id text);
create table bookings(id uuid,organization_id uuid,property_id uuid,name text,phone text,expected_join_date date,status text,move_in_terms jsonb,advance_amount numeric);
create table tenants(id uuid,organization_id uuid,name text,phone text);
create table occupancies(id uuid,tenant_id uuid,property_id uuid,start_date date,monthly_rent numeric,admission_fee numeric,deposit_amount numeric,booking_advance numeric,status text,payment_status text);
create table payment_records(occupancy_id uuid,month text,status text,amount_collected numeric,deduction_reason text);
insert into properties values('${id}','${org}','StayB','test@upi');
insert into bookings values('${id}','${org}','${id}','Test','9000000000',current_date+1,'pending','{"monthlyRent":9000,"admissionFee":500,"depositAmount":500}',0);
insert into tenants values('${id}','${org}','Sample','9000000000');
insert into occupancies values('${id}','${id}','${id}',current_date,7500,500,500,0,'active','Unpaid');`)
await db.exec(fs.readFileSync('supabase/migrations/20261216000400_booking_whatsapp.sql','utf8'))
await db.exec(`
  alter table bookings add column advance_history jsonb default '[]', add column room_id uuid, add column bed_id uuid;
  alter table properties add column status text default 'active';
  alter table occupancies add column bed_id uuid;
  create table rooms(id uuid,property_id uuid,status text);
  create table beds(id uuid,room_id uuid,status text);
  insert into rooms values('${id}','${id}','active');
  insert into beds values('${id}','${id}','available');
`)
const legacy=fs.readFileSync('supabase/migrations/20261214084512_booking_advance_history.sql','utf8')
await db.exec(legacy.slice(legacy.indexOf('create function public.save_booking_with_advance(')))
await db.exec(fs.readFileSync('supabase/migrations/20261216000700_receipt_settlement.sql','utf8'))
await db.exec('create trigger track before insert or update of advance_amount on bookings for each row execute function track_booking_advance()')
const read=async (admit=false,pass=null)=>(await db.query('select stayb_payment_message($1,$2,$3) v',[id,admit,pass])).rows[0].v
await assert.rejects(read(),/Staff access/)
await db.exec(`insert into memberships values('${id}','${org}')`)
let b=await read()
assert.equal(b.due,5500)
assert.deepEqual(await read(true,b.pass),{due:5500,upi:'test@upi',building:'StayB'})
await db.exec('update bookings set advance_amount=2000')
assert.equal(await read(false,b.pass),null)
assert.equal((await read()).due,3500)
const booking=crypto.randomUUID()
await db.query("select save_booking_receipt($1,null,$2,$2,current_date+1,'Test','9000000000',7500,500,500,1,0,4000,'UPI','example',true)",[booking,id])
const accepted=(await db.query("select stayb_payment_message($1,false,null) v",[booking])).rows[0].v
assert.equal(accepted.due,0)
assert.equal(accepted.remaining,4500)
assert.equal((await db.query("select advance_history->0->>'reference' ref from bookings where id=$1",[booking])).rows[0].ref,'example')
await db.exec('update bookings set advance_amount=5500')
assert.equal((await read()).due,0)
assert.equal((await read()).remaining,4500)
await db.exec('update bookings set expected_join_date=current_date')
assert.equal((await read()).due,4500)
await db.exec("update bookings set status='cancelled';update properties set upi_id=null")
assert.equal(await read(),null)
assert.equal((await read(true)).due,8500)
assert.equal((await read(true)).pass,null)
await db.exec("insert into payment_records(occupancy_id,month,status,partial_total) select id,to_char(current_date,'YYYY-MM'),'unpaid',3000 from occupancies")
assert.equal((await read(true)).due,5500)
await db.exec("update occupancies set payment_status='Paid'")
assert.equal(await read(true),null)
console.log('PASS booking, admission, partial credit, expired QR, access and payment checks')
await db.close()

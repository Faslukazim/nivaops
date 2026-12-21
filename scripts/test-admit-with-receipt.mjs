import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const { PGlite } = await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db = new PGlite()
const prop = randomUUID(), org = randomUUID(), room = randomUUID()
const migration = name=>fs.readFileSync('supabase/migrations/'+name,'utf8')
const definition = (file,name)=>{
  const sql=migration(file)
  const start=sql.search(new RegExp('create (?:or replace )?function public\\.'+name+'\\(', 'i'))
  assert.ok(start>=0)
  const out=sql.slice(start)
  const delimiter=out.match(/\bas\s+(\$\w*\$)/i)[1]
  return out.slice(0,out.indexOf(delimiter,out.indexOf(delimiter)+delimiter.length)+delimiter.length)+';'
}
await db.exec(`
create schema auth;
create role anon;
create role authenticated;
create function auth.uid() returns uuid language sql stable as
  $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;
create table properties (id uuid primary key, organization_id uuid);
create table rooms (id uuid primary key,property_id uuid,room_number text);
create table beds (id uuid primary key,room_id uuid,bed_number text,status text);
create table tenants (id uuid primary key,organization_id uuid,property_id uuid,name text,phone text,join_date date,status text);
create table bookings (id uuid primary key,property_id uuid,room_id uuid,bed_id uuid,status text,advance_amount numeric);
create table occupancies (id uuid primary key default gen_random_uuid(),booking_id uuid,booking_advance numeric,
 tenant_id uuid,property_id uuid,room_id uuid,bed_id uuid,monthly_rent numeric,payment_status text,payment_date date,
 start_date date,rent_due_day integer,status text,deposit_amount numeric,deposit_status text,admission_fee numeric,
 move_in_collection numeric,previous_stay_id uuid,deposit_pre_accounted boolean default false,paid_bill_month text);
create table payment_records(id uuid primary key default gen_random_uuid(),property_id uuid,tenant_id uuid,occupancy_id uuid,
 month text,amount numeric,due_day int,status text,paid_at timestamptz,amount_collected numeric,
 partial_total numeric default 0,installments jsonb default '[]',payment_link text,payment_link_id text,
 deduction_reason text,receipt_method text,receipt_reference text,unique(occupancy_id,month));
insert into properties values('${prop}','${org}');
insert into rooms values('${room}','${prop}','A1');
create function finance_allowed(company uuid,capability text) returns boolean language sql as
 $$select company='${org}'::uuid and auth.uid() is not null and
     (capability='stays' or current_setting('fixture.collections',true)='yes')$$;
create function is_property_member(property uuid) returns boolean language sql as
 $$select property='${prop}'::uuid and auth.uid() is not null$$;
create function find_stays_by_phone(p uuid,phone text)
returns table(stay_id uuid,current_stay boolean,left_on date) language sql as
 $$select o.id,o.status='active',o.start_date from public.occupancies o join public.tenants t on t.id=o.tenant_id
   where o.property_id=p and t.phone=find_stays_by_phone.phone$$;
`)
for (const [file,name] of [
  ['20261215000100_link_booking_to_stay.sql','admit_tenant'],
  ['20261219000100_returning_tenants.sql','readmit_tenant'],
  ['20261216000700_receipt_settlement.sql','create_payment_record_on_occupancy'],
  ['20261216000700_receipt_settlement.sql','collect_rent_payment'],
  ['20261218000200_rent_receipt_warnings.sql','checked_rent_payment'],
]) await db.exec(definition(file,name))
await db.exec(`
create trigger initial_bill after insert on occupancies for each row execute function create_payment_record_on_occupancy();
`)
await db.exec(migration('20261221100043_admit_with_receipt.sql'))
const sql = async (statement,args)=>(await db.query(statement,args)).rows
const day = (await sql("select ((now() at time zone 'Asia/Kolkata')::date)::text as d"))[0].d
const make = async (phone='9000000000')=>{
  const id=randomUUID(), bed=randomUUID()
  await sql("insert into beds values ($1,$2,'1','available')",[bed,room])
  return [id,{name:'Fixture',phone,propertyId:prop,roomId:room,bedId:bed,joinDate:day,rentDueDay:21,
    monthlyRent:7500,admissionFee:500,depositAmount:500,moveInCollection:8500}]
}
const submit = ([id,input],receipt,previous=null)=>sql(
  'select admit_tenant_with_receipt($1,$2,$3,$4) as stay',[id,input,receipt,previous])
const bill = async ([id])=>(await sql('select * from payment_records where tenant_id=$1',[id]))[0]
const available = async ([,input])=>(await sql('select status from beds where id=$1',[input.bedId]))[0].status
const full={amount:8500,date:day,method:'UPI',reference:'CHECK001'}
const first=await make()
assert.equal((await sql("select has_function_privilege('anon','public.admit_tenant_with_receipt(uuid,jsonb,jsonb,uuid)','execute') as yes"))[0].yes,false)
assert.equal((await sql("select has_function_privilege('authenticated','public.admit_tenant_with_receipt(uuid,jsonb,jsonb,uuid)','execute') as yes"))[0].yes,true)
await assert.rejects(submit(first,full),/access required/)
await sql("select set_config('fixture.uid',$1,false)",[randomUUID()])
await assert.rejects(submit(first,full),/access required/)
await sql("select set_config('fixture.collections','yes',false)")
const [{stay}] = await submit(first,full)
assert.equal(stay.payment_status,'Paid')
assert.equal(stay.amount_collected,8500)
assert.equal(stay.move_in_receipt_saved,true)
assert.equal(await available(first),'occupied')
assert.equal((await bill(first)).receipt_reference,'CHECK001')
await submit(first,full)
await assert.rejects(submit(first,{...full,reference:'CHECK002'}),/already assigned/)
assert.equal((await bill(first)).amount_collected,'8500')
const duplicate=await make()
await assert.rejects(submit(duplicate,full),/already on a rent receipt/)
assert.equal(await available(duplicate),'available')
assert.equal(await bill(duplicate),undefined)
assert.equal((await sql('select id from tenants where id=$1',[duplicate[0]])).length,0)

const partial=await make()
const cash={amount:3000,date:day,method:'Cash',reference:''}
const [{stay:part}] = await submit(partial,cash)
assert.equal(part.payment_status,'Unpaid')
assert.equal(part.amount_collected,3000)
assert.equal((await bill(partial)).amount,'5500')
await submit(partial,cash)
assert.equal((await bill(partial)).installments.length,1)
assert.equal((await bill(partial)).partial_total,'3000')
const invalid=await make()
await assert.rejects(submit(invalid,{...cash,amount:8500.01}),/Check the direct/)
await assert.rejects(submit(invalid,{...cash,method:''}),/Check the direct/)
await assert.rejects(submit(invalid,{...cash,date:'2999-01-01'}),/Check the direct/)
await assert.rejects(submit([invalid[0],{...invalid[1],moveInCollection:8600}],cash),/charges changed/)
assert.equal(await available(invalid),'available')
assert.equal(await bill(invalid),undefined)
await sql('select admit_tenant($1,$2)',invalid)
assert.equal((await bill(invalid)).status,'unpaid')
assert.equal((await bill(invalid)).amount,'8500')
await assert.rejects(submit(invalid,cash),/already assigned/)
const original=await make('9000000001')
await sql('select admit_tenant($1,$2)',original)
await sql("update occupancies set status='ended' where tenant_id=$1",[original[0]])
const previous=(await bill(original)).occupancy_id, returning=await make('9000000001')
const [{stay:readmitted}]=await submit(returning,cash,previous)
assert.equal(readmitted.previous_stay_id,previous)
await submit(returning,cash,previous)
assert.equal((await bill(returning)).installments.length,1)
assert.equal((await bill(original)).status,'unpaid')
await db.close()
console.log('PASS atomic full and partial receipts, duplicate reference rollback, retries, authorization, unpaid admission and readmission')

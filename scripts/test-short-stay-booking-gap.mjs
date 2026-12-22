import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;
create schema auth; create function auth.uid() returns uuid language sql as $$ select '11111111-1111-1111-1111-111111111111'::uuid $$;
create function public.is_org_member(uuid) returns boolean language sql as $$select true$$;
create function public.is_org_owner_or_manager(uuid) returns boolean language sql as $$select coalesce(current_setting('test.manager',true),'yes')='yes'$$;
create function public.finance_allowed(uuid,text) returns boolean language sql as $$select true$$;
create function public.stay_phone_key(text) returns text language sql as $$select $1$$;
create table organizations(id uuid primary key);
create table properties(id uuid primary key,organization_id uuid references organizations,status text);
create table rooms(id uuid primary key,property_id uuid references properties,status text);
create table beds(id uuid primary key,room_id uuid references rooms,status text);
create table occupancies(id uuid primary key default gen_random_uuid(),bed_id uuid,status text);
create table bookings(id uuid primary key default gen_random_uuid(),bed_id uuid,status text,expected_join_date date);
create table stayb_requests(id uuid primary key,property_id uuid,arrival date,details jsonb,closed boolean default false,full_name text,phone text,short_stay_resolution text,short_stay_resolved_at timestamptz);
create table income_records(id uuid primary key,organization_id uuid,property_id uuid,type text,amount numeric,date date,days integer,daily_rate numeric,name text,phone text,note text,reversed_at timestamptz);
insert into organizations values('d58a3cb8-9b68-4947-b743-0da9f0e27a41');
insert into properties values('ab8a2c26-c6fd-436d-8c10-6fa3a826743c','d58a3cb8-9b68-4947-b743-0da9f0e27a41','active');
insert into rooms values('22222222-2222-2222-2222-222222222222','ab8a2c26-c6fd-436d-8c10-6fa3a826743c','active');
`)
const migration=name=>fs.readFileSync('supabase/migrations/'+name,'utf8')
await db.exec(migration('20261222034709_stayb_short_stay_grid.sql'))
await db.exec(migration('20261222035512_stayb_confirm_short_stay.sql'))
const old=migration('20261218000300_notice_reservations.sql')
await db.exec(old.slice(old.indexOf('create function public.reserve_on_departure()'),old.indexOf('-- Also validate direct writes')))
await db.exec(migration('20261222042929_stayb_short_stay_booking_gap.sql'))
const q=(sql,args=[])=>db.query(sql,args)
const rows=async(sql,args=[]) => (await q(sql,args)).rows
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [{today,checkout,join,conflict}]=await rows("select (now() at time zone 'Asia/Kolkata')::date::text today, (((now() at time zone 'Asia/Kolkata')::date+1)::timestamp+interval '11 hours')::text checkout, ((now() at time zone 'Asia/Kolkata')::date+3)::text join, ((now() at time zone 'Asia/Kolkata')::date+1)::text conflict")
for(let n=1;n<=5;n++){
 await q("insert into beds values($1,'22222222-2222-2222-2222-222222222222',$2)",[id(n),n===5?'available':'reserved'])
 if(n<5) await q("insert into bookings(id,bed_id,status,expected_join_date) values($1,$2,'pending',$3)",[id(n+10),id(n),n===2?conflict:join])
}
await q("insert into occupancies(bed_id,status) values($1,'active')",[id(3)])
const check=(n,stay)=>q("select public.stayb_grid_short_checkin($1,$2,'Synthetic guest',$3)",[id(stay),id(n),checkout])
await assert.rejects(check(2,20),/before the monthly joining date/)
await assert.rejects(check(3,21),/already occupied/)
await check(1,22)
assert.equal((await rows("select status from beds where id=$1",[id(1)]))[0].status,'occupied')
assert.equal((await rows("select status from bookings where bed_id=$1",[id(1)]))[0].status,'pending')
await assert.rejects(q("update bookings set expected_join_date=$2 where id=$1",[id(11),conflict]),/after the short-stay checkout/)
await assert.rejects(q("insert into occupancies(bed_id,status) values($1,'active')",[id(1)]),/still checked in/)
await assert.rejects(check(1,23),/already occupied/)
await q('select public.stayb_grid_short_checkout($1)',[id(22)])
assert.equal((await rows('select status from beds where id=$1',[id(1)]))[0].status,'reserved')
await check(4,24)
await q("update bookings set status='cancelled' where id=$1",[id(14)])
await q('select public.stayb_grid_short_checkout($1)',[id(24)])
assert.equal((await rows('select status from beds where id=$1',[id(4)]))[0].status,'available')
await check(5,25)
await q('select public.stayb_grid_short_checkout($1)',[id(25)])
assert.equal((await rows('select status from beds where id=$1',[id(5)]))[0].status,'available')
await q("insert into stayb_requests (id,property_id,arrival,details,full_name,phone) values($1,'ab8a2c26-c6fd-436d-8c10-6fa3a826743c',$2,'{\"flow\":\"short_stay_request_v5\"}','Synthetic guest','9000000000')",[id(30),today])
await q("select public.stayb_confirm_short_stay($1,$2,$3,700,'UPI','fixture',$4)",[id(30),id(1),checkout,today])
await q("select public.stayb_confirm_short_stay($1,$2,$3,700,'UPI','fixture',$4)",[id(30),id(1),checkout,today])
assert.equal((await rows('select count(*)::int as count from income_records'))[0].count,1)
assert.equal((await rows('select status from bookings where bed_id=$1',[id(1)]))[0].status,'pending')
await q('select public.stayb_grid_short_checkout($1)',[id(30)])
assert.equal((await rows('select status from beds where id=$1',[id(1)]))[0].status,'reserved')
assert.equal((await rows('select count(*)::int as count from income_records'))[0].count,1)
await db.exec("set test.manager='no'")
await assert.rejects(check(1,40),/manager access required/)
await db.close()
console.log('PASS: gap check-in, overlap prevention, monthly conversion blocked, restore reserved, cancelled booking releases, normal vacant bed, atomic receipt and retry, role guard')

const {shortStayBedEligibility:eligible}=await import('../src/utils/shortStayAvailability.js')
const b={status:'reserved',booking:{expected_join_date:'2027-01-02'}}
assert.equal(eligible(b,'2026-12-23T11:00').eligible,true)
assert.equal(eligible(b,'2027-01-02T11:00').eligible,false)
assert.equal(eligible({...b,occupancy:{}},'2026-12-23T11:00'),null)
assert.equal(eligible({...b,shortStay:{}},'2026-12-23T11:00'),null)
assert.equal(eligible({status:'available'},'2026-12-23T11:00').eligible,true)
assert.equal(eligible({status:'reserved'},'2026-12-23T11:00'),null)
console.log('PASS bed selector date and occupancy cases')

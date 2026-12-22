import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
await db.exec(`
create role anon;create role authenticated;create role service_role;
create schema auth;create function auth.uid() returns uuid language sql as $$select '11111111-1111-1111-1111-111111111111'::uuid$$;
create function public.is_org_member(uuid) returns boolean language sql as $$select true$$;
create function public.is_org_owner_or_manager(uuid) returns boolean language sql as $$select coalesce(current_setting('test.manager',true),'yes')='yes'$$;
create function public.finance_allowed(uuid,text) returns boolean language sql as $$select true$$;
create function public.stay_phone_key(text) returns text language sql as $$select right(regexp_replace($1,'[^0-9]','','g'),10)$$;
create table organizations(id uuid primary key);
create table properties(id uuid primary key,organization_id uuid references organizations,status text,is_demo bool,name text);
create table rooms(id uuid primary key,property_id uuid references properties,status text,room_number text,capacity int);
create table beds(id uuid primary key,room_id uuid references rooms,status text,bed_number text);
create table occupancies(id uuid primary key default gen_random_uuid(),bed_id uuid,room_id uuid,status text,notice_end_date date,property_id uuid);
create table bookings(id uuid primary key default gen_random_uuid(),organization_id uuid,property_id uuid,room_id uuid,bed_id uuid,status text,expected_join_date date,phone text,name text,advance_amount numeric default 0,move_in_terms jsonb);
create table stayb_requests(id uuid primary key,property_id uuid,arrival date,details jsonb,closed boolean default false,full_name text,phone text,short_stay_resolution text,short_stay_resolved_at timestamptz);
create table income_records(id uuid primary key,organization_id uuid,property_id uuid,type text,amount numeric,date date,days integer,daily_rate numeric,name text,phone text,note text,reversed_at timestamptz);
create table stayb_followups(id uuid primary key,organization_id uuid,contact_name text,kind text,room_type text,beds int,split_rooms bool,target_date date,status text,property_id uuid,occupancy_id uuid,created_at timestamptz default now(),phone text,source_request_id uuid);
create table stayb_monthly_admissions(id uuid primary key,full_name text,phone text,emergency_name text,emergency_phone text,submitted_at timestamptz,intake jsonb);
create table tenants(id uuid primary key);
`)
const migration=name=>fs.readFileSync('supabase/migrations/'+name,'utf8')
await db.exec(migration('20261222034709_stayb_short_stay_grid.sql'))
await db.exec(migration('20261222035512_stayb_confirm_short_stay.sql'))
const n=migration('20261218000300_notice_reservations.sql')
await db.exec(n.slice(0,n.indexOf('CREATE OR REPLACE FUNCTION public.cancel_stay_booking')))
await db.exec(n.slice(n.indexOf('create function public.reserve_on_departure()'),n.indexOf('-- Also validate direct writes')))
await db.exec(migration('20261222042929_stayb_short_stay_booking_gap.sql'))
await db.exec(migration('20261222044510_stayb_enquiry_workflow.sql'))
await db.exec(migration('20261222045540_stayb_monthly_priority_short_moves.sql'))
const q=(sql,args=[])=>db.query(sql,args),rows=async(sql,args=[]) => (await q(sql,args)).rows
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',prop='ab8a2c26-c6fd-436d-8c10-6fa3a826743c',r=id(100)
await q("insert into organizations values($1)",[org])
await q("insert into properties values($1,$2,'active',false,'StayB')",[prop,org])
await q("insert into rooms values($1,$2,'active','F1',8)",[r,prop])
for(let i=1;i<=6;i++)await q("insert into beds values($1,$2,$3,$4)",[id(i),r,i===3||i===4?'reserved':i===5?'occupied':'available',String(i)])
const [{today,checkout,far}]=await rows("select (now() at time zone 'Asia/Kolkata')::date::text today, (((now() at time zone 'Asia/Kolkata')::date+2)::timestamp+interval '11 hours')::text checkout, ((now() at time zone 'Asia/Kolkata')::date+5)::text far")
await q("insert into bookings(id,organization_id,property_id,room_id,bed_id,status,expected_join_date,phone) values($1,$2,$3,$4,$5,'pending',$6,'919000000001'),($7,$2,$3,$4,$8,'pending',$9,'919000000002')",[id(30),org,prop,r,id(3),far,id(31),id(4),today])
await q("insert into occupancies(bed_id,room_id,status,property_id) values($1,$2,'active',$3)",[id(5),r,prop])
await q("insert into stayb_requests(id,property_id,arrival,details,full_name,phone) values($1,$2,$3,'{\"flow\":\"short_stay_request_v5\"}','Fixture Guest','9000000003')",[id(40),prop,today])
await q("select public.stayb_confirm_short_stay($1,$2,$3,700,'UPI','fixture',$4)",[id(40),id(1),checkout,today])
await q("insert into stayb_followups(id,organization_id,contact_name,kind,room_type,beds,split_rooms,target_date,status,property_id,phone) values($1,$2,'Monthly fixture','enquiry','nonac',3,false,$3,'waiting',$4,'919000000004')",[id(41),org,today,prop])
let matches=(await rows("select public.stayb_vacancy_followups() as result"))[0].result
assert.equal(matches[0].match_kind,'relocate') // 2 free beds + 1 short stay
const booking=(n,bed,date)=>q("select public.save_booking_with_advance($1,null,$2,$3,$4,'Monthly fixture','919000000004',7500,500,500,1,0,0)",[id(n),r,id(bed),date])
await booking(50,1,today)
const state=async n=>(await rows("select status from beds where id=$1",[id(n)]))[0].status
assert.equal(await state(1),'occupied')
assert.equal((await rows("select status from bookings where id=$1",[id(50)]))[0].status,'pending')
await assert.rejects(q("insert into occupancies(bed_id,room_id,status,property_id) values($1,$2,'active',$3)",[id(1),r,prop]),/Relocate/)
const move=(stay,from,to,confirm=true)=>q("select public.stayb_move_short_stay($1,$2,$3,$4)",[id(stay),from===null?null:id(from),to===null?null:id(to),confirm])
await assert.rejects(move(40,1,2,false),/confirm alternate/)
await assert.rejects(move(40,1,4),/conflicts/)
await assert.rejects(move(40,1,5),/occupied/)
await db.exec("set test.manager='no'")
await assert.rejects(move(40,1,2),/manager access/)
await db.exec("set test.manager='yes'")
await move(40,1,2)
assert.equal(await state(1),'reserved');assert.equal(await state(2),'occupied')
await assert.rejects(move(40,1,null),/changed/)
await q("insert into occupancies(bed_id,room_id,status,property_id) values($1,$2,'active',$3)",[id(1),r,prop])
await booking(51,2,today)
await move(40,2,null)
assert.equal(await state(2),'reserved')
let job=(await rows("select bed_id,checked_out_at,expected_checkout::text from stayb_short_stays where id=$1",[id(40)]))[0]
assert.equal(job.bed_id,null);assert.equal(job.checked_out_at,null);assert.equal(job.expected_checkout,checkout)
await move(40,null,3)
assert.equal(await state(3),'occupied')
await q("select public.stayb_grid_short_checkout($1)",[id(40)])
assert.equal(await state(3),'reserved')
assert.equal((await rows("select count(*)::int c from income_records"))[0].c,1)
assert.equal((await rows("select count(*)::int c from stayb_short_stay_moves"))[0].c,3)
await q("select public.stayb_grid_short_checkin($1,$2,'Other fixture',$3)",[id(60),id(6),checkout])
await move(60,6,null)
assert.equal(await state(6),'available')
await q("select public.stayb_grid_short_checkout($1)",[id(60)])
assert.equal((await rows("select count(*)::int c from stayb_short_stays where id=$1 and checked_out_at is not null",[id(60)]))[0].c,1)
assert.equal((await rows("select has_function_privilege('anon','public.stayb_move_short_stay(uuid,uuid,uuid,boolean)','execute') as a"))[0].a,false)
console.log('PASS: overlapping monthly reservation, relocation match, no double occupancy, alternate-bed move, unassigned release, reassign, reserved status restoration, checkout without bed, stale/invalid/unauthorized denial, single original payment and move audit.')
await db.close()

import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
const stay='00000000-0000-4000-8000-000000000001'
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41'
const prop='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'
await db.exec(`create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql as $$select '${stay}'::uuid$$;
create table memberships(user_id uuid,organization_id uuid,role text);
create table tenants(id uuid,organization_id uuid,name text);
create table properties(id uuid,organization_id uuid,name text);
create table rooms(id uuid,room_number text);
create table occupancies(id uuid primary key,tenant_id uuid,property_id uuid,room_id uuid,start_date date,end_date date,notice_end_date date,status text);
insert into tenants values('${stay}','${org}','Test');
insert into properties values('${prop}','${org}','StayB');
insert into rooms values('${stay}','1');
insert into occupancies values('${stay}','${stay}','${prop}','${stay}',current_date-1,null,null,'active');`)
await db.exec(fs.readFileSync('supabase/migrations/20261216000200_shared_meals.sql','utf8'))
await db.exec('alter table occupancies add column extension_from date, add column extension_no_food boolean default false')
const migration=fs.readFileSync('supabase/migrations/20261216000800_checkout_and_refunds.sql','utf8')
await db.exec(migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.stayb_meals')))
const call=async s=>(await db.query('select '+s+' as v')).rows[0].v
await assert.rejects(call("stayb_meal_admin('list')"),/Manager/)
await db.exec(`insert into memberships values('${stay}','${org}','owner')`)
const issue=async id=>(await call(`stayb_meal_admin('issue','${id}')`)).secret
await assert.rejects(issue(stay),/Enable meals/)
await call(`stayb_meal_admin('plans',null,'{"${stay}":true}')`)
const a=await issue(stay),k=await issue('kitchen')
const meals=(pass,isKitchen,offset,data=null)=>call(`stayb_meals('${pass}',${isKitchen},(now() at time zone 'Asia/Kolkata')::date+${offset},${data?"'"+JSON.stringify(data)+"'":"null"})`)
await assert.rejects(meals(a,true,2),/invalid/)
await assert.rejects(meals(k,false,2),/invalid/)
await assert.rejects(meals(a,false,0,{meal:0,choice:'skip'}),/closed/)
await meals(a,false,2,{meal:1,choice:'pack'})
await meals(a,false,2,{meal:2,choice:'skip'})
const counts=(await meals(k,true,2)).meals
assert.equal(counts[0].counts.eat,1)
await db.exec("update occupancies set extension_from=(now() at time zone 'Asia/Kolkata')::date+2, notice_end_date=current_date+5, extension_no_food=true")
assert.equal((await meals(k,true,2)).meals[0].counts.eat,0)
assert.equal((await meals(k,true,2)).meals[1].counts.pack,0)
assert.equal((await meals(k,true,1)).meals[0].counts.eat,1)
await assert.rejects(meals(a,false,2))
await db.exec('update occupancies set extension_from=null, notice_end_date=null,extension_no_food=false')
assert.equal(counts[1].counts.pack,1)
assert.equal(counts[1].counts.eat,0)
assert.equal(counts[2].counts.skip,1)
const log={meal:1,prepared:5,served:3,packed:1,discarded:1,shortage:0}
assert.equal((await meals(k,true,0,log)).meals[1].log.served,3)
await assert.rejects(meals(k,true,0,{...log,served:6}))
await issue(stay)
await assert.rejects(meals(a,false,2),/invalid/)
// Test the holiday only after the preexisting flow succeeds. Keep original choices intact.
const holidayFile=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_christmas_meal_closure.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+holidayFile,'utf8'))
const renewed=await issue(stay)
const holiday=(pass,kitchen,change=null)=>call(`stayb_meals('${pass}',${kitchen},'2026-12-24',${change?"'"+JSON.stringify(change)+"'":"null"})`)
const today=(await db.query("select (now() at time zone 'Asia/Kolkata')::date::text d")).rows[0].d
if(today>='2026-12-18'&&today<='2026-12-24'){
  const closed=await holiday(k,true)
  assert.equal(closed.closed,true)
  assert.equal(closed.meals[0].counts.eat,0)
  assert.equal((await holiday(renewed,false)).meals[0].open,false)
  await assert.rejects(holiday(renewed,false,{meal:0,choice:'skip'}),/Mess closed/)
  await assert.rejects(holiday(k,true,log),/Mess closed/)
}
// Short-stay fixtures: no production data, no payment rows.
await db.exec(`
create table stayb_requests(id uuid primary key, details jsonb not null);
create table stayb_short_stays(id uuid primary key, organization_id uuid, property_id uuid, bed_id uuid, guest_name text,
  checked_in_at timestamptz, expected_checkout timestamp, checked_out_at timestamptz, source_request_id uuid);
create function public.is_org_owner_or_manager(company uuid) returns boolean language sql stable as
$$select exists(select 1 from public.memberships where user_id=auth.uid() and organization_id=company and role in ('owner','manager'))$$;
-- The real grid RPC is covered by separate booking-gap/relocation fixtures.
create function public.stayb_grid_short_checkin(p_id uuid,p_bed uuid,p_name text,p_checkout timestamp)
returns uuid language plpgsql as $$begin insert into public.stayb_short_stays(id,organization_id,property_id,bed_id,guest_name,checked_in_at,expected_checkout)
 values(p_id,'${org}','${prop}',p_bed,p_name,now(),p_checkout);return p_id;end$$;
`)
const shortFile=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_short_stay_meals.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+shortFile,'utf8'))
const short=crypto.randomUUID(),without=crypto.randomUUID(),manual=crypto.randomUUID(),other=crypto.randomUUID(),finished=crypto.randomUUID()
const req=crypto.randomUUID(),noReq=crypto.randomUUID()
const next=(await db.query("select ((now() at time zone 'Asia/Kolkata')::date+1)::text d")).rows[0].d
await db.exec(`insert into stayb_requests values('${req}','{"food":"with"}'),('${noReq}','{"food":"without"}');
insert into stayb_short_stays(id,organization_id,guest_name,checked_in_at,expected_checkout,source_request_id) values
('${short}','${org}','With food','${today} 09:00+05:30','${next} 11:00','${req}'),
('${without}','${org}','Without food','${today} 05:00+05:30','${next} 11:00','${noReq}'),
('${manual}','${org}','Manual unknown','${today} 05:00+05:30','${next} 11:00',null),
('${finished}','${org}','Already left','${today} 05:00+05:30','${next} 11:00',null),
('${other}','00000000-0000-4000-8000-000000000099','Other org','${today} 05:00+05:30','${next} 11:00',null);
update stayb_short_stays set meal_included=true where id in ('${other}','${finished}');
update stayb_short_stays set checked_out_at='${today} 07:00+05:30' where id='${finished}';`)
const closedDay=d=>d>='2026-12-24'&&d<='2026-12-27'
if(!closedDay(today)){
  const c=(await meals(k,true,0)).meals.map(m=>m.counts)
  assert.deepEqual(c.map(x=>x.short),[0,1,1])
  assert.deepEqual(c.map(x=>x.short_unknown),[1,1,1])
  assert.deepEqual(c.map(x=>x.eat),[1,2,2])
  await assert.rejects(call(`stayb_set_short_meal_plan('${short}',false)`),/active manual/)
  await assert.rejects(call(`stayb_set_short_meal_plan('${other}',true)`),/manager access/)
  await call(`stayb_set_short_meal_plan('${manual}',true)`)
  const changed=(await meals(k,true,0)).meals.map(m=>m.counts)
  assert.deepEqual(changed.map(x=>x.short),[1,2,2])
  assert.deepEqual(changed.map(x=>x.short_unknown),[0,0,0])
  await call(`stayb_set_short_meal_plan('${manual}',false)`)
  assert.deepEqual((await meals(k,true,0)).meals.map(m=>m.counts.short),[0,1,1])
}
if(!closedDay(next))assert.deepEqual((await meals(k,true,1)).meals.map(m=>m.counts.short),[1,0,0])
await db.exec(`update stayb_short_stays set checked_out_at='${today} 10:00+05:30' where id='${short}'`)
if(!closedDay(today))assert.deepEqual((await meals(k,true,0)).meals.map(m=>m.counts.short),[0,0,0])
if(today>='2026-12-18'&&today<='2026-12-24'){
  assert.deepEqual((await holiday(k,true)).meals.map(m=>m.counts.short),[0,0,0]);
  assert.equal((await holiday(renewed,false)).closed,true)
}
const newId=crypto.randomUUID()
assert.equal(await call(`stayb_grid_short_checkin_with_meals('${newId}','${stay}','Fixture','${next} 11:00',true)`),newId)
assert.equal((await db.query(`select meal_included from stayb_short_stays where id='${newId}'`)).rows[0].meal_included,true)
await db.exec('set role anon')
await assert.rejects(call(`stayb_set_short_meal_plan('${manual}',true)`),/permission denied/)
await assert.rejects(call(`stayb_grid_short_checkin_with_meals('${newId}','${stay}','Fixture','${next} 11:00',false)`),/permission denied/)
await assert.rejects(db.query('select * from stayb_passes'),/permission denied/)
console.log('Meal permissions, counts, cutoff and service log passed')
await db.close()

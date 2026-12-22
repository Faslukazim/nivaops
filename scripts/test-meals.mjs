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
await db.exec('set role anon')
await assert.rejects(db.query('select * from stayb_passes'),/permission denied/)
console.log('Meal permissions, counts, cutoff and service log passed')
await db.close()

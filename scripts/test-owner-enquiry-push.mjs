import fs from 'node:fs'
import assert from 'node:assert/strict'
import {makePayload,normalizeSubscription,testPayload} from '../supabase/functions/stayb-owner-push/push.js'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',prop='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'
const owner='00000000-0000-4000-8000-000000000001',staff='00000000-0000-4000-8000-000000000002'
const lead='00000000-0000-4000-8000-000000000003',lead2='00000000-0000-4000-8000-000000000004',room1='00000000-0000-4000-8000-000000000005',room2='00000000-0000-4000-8000-000000000006'
await db.exec(`create role anon;create role authenticated;create role service_role;create schema nivaops_review;create schema vault;create schema extensions;create schema net;
create table vault.secrets(name text primary key,secret text);
create view vault.decrypted_secrets as select name,secret decrypted_secret from vault.secrets;
create function vault.create_secret(s text,n text) returns uuid language sql as $$insert into vault.secrets values(n,s) returning gen_random_uuid()$$;
create function extensions.gen_random_bytes(n integer) returns bytea language sql as $$select decode(repeat('ab',n),'hex')$$;
create table net.calls(id serial);
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$insert into net.calls default values returning id::bigint$$;
create table public.memberships(user_id uuid,organization_id uuid,role text);
create table public.properties(id uuid primary key,organization_id uuid,name text,status text,is_demo boolean);
create table public.rooms(id uuid primary key,property_id uuid,room_number text,status text,capacity integer);
create table public.beds(id uuid primary key,room_id uuid,bed_number text,status text);
create table public.occupancies(bed_id uuid,status text,notice_end_date date);
create table public.bookings(bed_id uuid,status text);
create table public.stayb_short_stays(id uuid,bed_id uuid,expected_checkout timestamp,checked_out_at timestamptz);
create table public.stayb_followups(id uuid primary key,organization_id uuid,kind text,status text,beds integer,split_rooms boolean,room_type text,target_date date,property_id uuid);
create table public.fixture_matches(id uuid primary key, row jsonb);
create function public.stayb_vacancy_followups() returns jsonb language sql stable as $$select coalesce(jsonb_agg(row),'[]'::jsonb) from public.fixture_matches$$;
insert into memberships values('${owner}','${org}','owner'),('${staff}','${org}','staff');
insert into properties values('${prop}','${org}','StayB','active',false);
insert into rooms values('${room1}','${prop}','R1','active',4),('${room2}','${prop}','R2','active',4);
insert into stayb_followups values('${lead}','${org}','enquiry','waiting',2,false,'nonac',current_date+5,null);
insert into fixture_matches values('${lead}',jsonb_build_object('id','${lead}','kind','enquiry','beds',2,'room_type','nonac','target_date',(current_date+5)::text));`)
const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_owner_enquiry_push.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'))
const call=async(op,payload={})=>(await db.query('select public.stayb_owner_push_internal($1,$2::jsonb) v',[op,JSON.stringify(payload)])).rows[0].v
const sub=normalizeSubscription({endpoint:'https://web.push.apple.com/example',keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}})
for(const endpoint of ['https://evil.test','http://web.push.apple.com/x','https://web.push.apple.com.evil.test/x','https://user@web.push.apple.com/x','https://web.push.apple.com:444/x'])assert.throws(()=>normalizeSubscription({...sub,endpoint}))
assert.throws(()=>normalizeSubscription({...sub,keys:{p256dh:'x',auth:'y'}}))
assert.equal((await call('config')).keys,null)
const keys={publicKey:'A'.repeat(87),privateKey:'B'.repeat(43)}
assert.deepEqual((await call('init',keys)).keys,keys)
assert.deepEqual((await call('init',{publicKey:'C'.repeat(87),privateKey:'D'.repeat(43)})).keys,keys)
assert.equal((await call('cron_auth',{token:'wrong'})).ok,false)
assert.equal((await call('cron_auth',{token:'ab'.repeat(32)})).ok,true)
await assert.rejects(call('register',{user_id:staff,subscription:sub}),/Owner required/)
await call('register',{user_id:owner,subscription:sub})
assert.equal((await call('status',{user_id:owner,endpoint:sub.endpoint})).enabled,true)
assert.deepEqual(await call('scan'),[])
await db.exec('select nivaops_review.stayb_owner_push_tick()')
assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,0)
await db.exec(`insert into beds values(gen_random_uuid(),'${room1}','1','available'),(gen_random_uuid(),'${room2}','1','available')`)
await db.exec('select nivaops_review.stayb_owner_push_tick()')
assert.equal((await db.query('select count(*)::int n from net.calls')).rows[0].n,1)
let jobs=await call('scan')
assert.equal(jobs.length,1);assert.equal(jobs[0].changes[0].kind,'alternative');assert.equal(jobs[0].changes[0].event,'match')
assert.ok(makePayload(jobs[0].changes).body.includes('Separate-room alternative'))
assert.deepEqual(await call('scan'),[])
await db.exec(`insert into fixture_matches values('${lead2}',jsonb_build_object('id','${lead2}','kind','enquiry','beds',1,'room_type','ac','target_date',(current_date+2)::text))`)
jobs=await call('scan')
assert.equal(jobs[0].changes[0].kind,'none');assert.equal(jobs[0].changes[0].event,'new')
assert.ok(makePayload(jobs[0].changes).title.includes('New'))
assert.ok(!JSON.stringify(makePayload(jobs[0].changes)).includes(sub.endpoint))
assert.equal(testPayload.tag,'stayb-test')
let test=await call('test',{user_id:owner,endpoint:sub.endpoint});assert.equal(test.subscription.endpoint,sub.endpoint)
await assert.rejects(call('test',{user_id:owner,endpoint:sub.endpoint}),/wait 30 seconds/)
await call('delivery',{id:test.id,status:'410'})
assert.equal((await call('status',{user_id:owner,endpoint:sub.endpoint})).enabled,false)
await call('register',{user_id:owner,subscription:sub})
await call('remove',{user_id:owner,endpoint:sub.endpoint})
assert.equal((await call('status',{user_id:owner,endpoint:sub.endpoint})).enabled,false)
await db.exec('set role anon');await assert.rejects(call('config'),/permission denied/);await db.exec('reset role')
await db.exec('set role authenticated');await assert.rejects(call('config'),/permission denied/);await db.close()
console.log('PASS owner-only subscriptions; silent baseline, separate-room opportunity, unmatched new enquiry, dedupe, cron dispatch, rate-limited test, expired subscription and endpoint validation')

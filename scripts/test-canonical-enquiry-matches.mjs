import fs from 'node:fs'
import assert from 'node:assert/strict'
import {makePayload,normalizeSubscription} from '../supabase/functions/stayb-owner-push/push.js'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
const {isVacancyMatch,fallbackMatchLabel,fallbackEnquiryReply,exactEnquiryReply}=await import('../src/utils/enquiryMatches.js')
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
create table public.occupancies(id uuid,bed_id uuid,room_id uuid,status text,notice_end_date date);
create table public.bookings(bed_id uuid,status text);
create table public.stayb_short_stays(id uuid,bed_id uuid,expected_checkout timestamp,checked_out_at timestamptz);
create table public.stayb_followups(id uuid primary key,organization_id uuid,kind text,status text,beds integer,split_rooms boolean,room_type text,target_date date,property_id uuid,contact_name text default 'Fixture',occupancy_id uuid,created_at timestamptz default now(),follow_on date default current_date);
create table public.fixture_matches(id uuid primary key, row jsonb);
create function public.stayb_vacancy_followups() returns jsonb language sql stable as $$select coalesce(jsonb_agg(row),'[]'::jsonb) from public.fixture_matches$$;
insert into memberships values('${owner}','${org}','owner'),('${staff}','${org}','staff');
insert into properties values('${prop}','${org}','StayB','active',false);
insert into rooms values('${room1}','${prop}','R1','active',4),('${room2}','${prop}','R2','active',4);
insert into stayb_followups(id,organization_id,kind,status,beds,split_rooms,room_type,target_date,property_id) values('${lead}','${org}','enquiry','waiting',2,false,'nonac',current_date+5,null);
insert into fixture_matches values('${lead}',jsonb_build_object('id','${lead}','kind','enquiry','beds',2,'room_type','nonac','target_date',(current_date+5)::text));`)
const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_owner_enquiry_push.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'))

const latest=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_canonical_enquiry_matches.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+latest,'utf8'))
const rows=async()=> (await db.query('select public.stayb_vacancy_followups() v')).rows[0].v
const row=async()=> (await rows()).find(r=>r.id===lead)
const snap=async()=> (await db.query('select nivaops_review.stayb_owner_push_snapshot() v')).rows[0].v
const call=async(op,payload={})=>(await db.query('select public.stayb_owner_push_internal($1,$2::jsonb) v',[op,JSON.stringify(payload)])).rows[0].v
const p2='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4', room3='00000000-0000-4000-8000-000000000007'
const b1='00000000-0000-4000-8000-000000000010',b2='00000000-0000-4000-8000-000000000011',b3='00000000-0000-4000-8000-000000000012',b4='00000000-0000-4000-8000-000000000013'
const [{target,later,today}]=(await db.query("select target_date::text target,(target_date+6)::text later,(now() at time zone 'Asia/Kolkata')::date::text today from stayb_followups")).rows
const makeLead=async(id,beds=2,kind='enquiry',type='nonac',propId=null,status='waiting',date=target)=>{
 await db.query("insert into stayb_followups(id,organization_id,kind,status,beds,split_rooms,room_type,target_date,property_id) values($1,$2,$3,$4,$5,false,$6,$7,$8)",[id,org,kind,status,beds,type,date,propId])
}
assert.equal((await row()).match_kind,null)
const sub=normalizeSubscription({endpoint:'https://web.push.apple.com/example',keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}})
await call('register',{user_id:owner,subscription:sub});assert.deepEqual(await call('scan'),[])
await db.query("insert into beds values($1,$2,'1','available'),($3,$2,'99','available')",[b1,room1,b4])
let r=await row();assert.equal(r.match_kind,'partial');assert.equal(r.match_count,1);assert.equal(r.match_free_count,1);assert.equal(r.match_total_count,1)
let jobs=await call('scan');assert.equal(jobs[0].changes[0].kind,'partial');assert.equal(jobs[0].changes[0].event,'match')
assert.ok(makePayload(jobs[0].changes).body.includes('1 of 2'));assert.deepEqual(await call('scan'),[])
assert.ok(isVacancyMatch(r));assert.ok(!isVacancyMatch({match_kind:null}))
assert.match(fallbackEnquiryReply(r,'Fixture',d=>d), /remaining 1 non-AC bed/)
assert.match(fallbackMatchLabel(r,d=>d), /1 of 2/)
await db.query("insert into beds values($1,$2,'2','occupied')",[b2,room1])
await db.query("insert into occupancies values(gen_random_uuid(),$1,$2,'active',$3::date-1)",[b2,room1,later])
r=await row();assert.equal(r.match_kind,'staged');assert.equal(r.match_count,1);assert.equal(r.match_total_count,2);assert.equal(r.match_later_on,later);assert.equal(r.match_split,false);assert.equal(r.match_room,'R1')
assert.match(fallbackEnquiryReply(r,'Fixture',d=>d), new RegExp(later+'.*subject to checkout'))
jobs=await call('scan');assert.equal(jobs[0].changes[0].kind,'staged');assert.deepEqual(await call('scan'),[])
await db.query("insert into beds values($1,$2,'1','occupied')",[b3,room2])
await db.query("insert into occupancies values(gen_random_uuid(),$1,$2,'active',$3::date-1)",[b3,room2,target])
r=await row();assert.equal(r.match_kind,'alternative');assert.equal(r.match_count,2);assert.equal(r.match_free_count,1);assert.equal(r.match_split,true)
assert.match(fallbackEnquiryReply(r,'Fixture',d=>d), /separate rooms.*not guaranteed/i)
assert.match(fallbackMatchLabel(r,d=>d), /1 bed expected/)
assert.equal((await snap())[lead].kind,r.match_kind)
jobs=await call('scan');assert.equal(jobs[0].changes[0].kind,'alternative');assert.equal(makePayload(jobs[0].changes).url,'/?enquiries=1')
await db.query("insert into bookings values($1,'pending')",[b3])
r=await row();assert.equal(r.match_kind,'staged');assert.deepEqual(await call('scan'),[]) // deterioration
await db.query("update occupancies set notice_end_date=$2::date+8 where bed_id=$1",[b2,target])
assert.equal((await row()).match_kind,'partial');assert.deepEqual(await call('scan'),[])
await db.query("insert into properties values($1,$2,'StayB Elite','active',false)",[p2,org])
await db.query("insert into rooms values($1,$2,'R3','active',4)",[room3,p2])
await db.query("insert into beds values(gen_random_uuid(),$1,'1','available')",[room3])
assert.equal((await row()).match_kind,'partial') // never combine buildings
await makeLead(lead2,2,'enquiry','nonac',p2)
assert.equal((await rows()).find(r=>r.id===lead2).match_count,1)
jobs=await call('scan');assert.equal(jobs.length,1);assert.equal(jobs[0].changes[0].event,'new')
// Explicit late-only opportunity, including a single-bed request.
await db.query("update beds set status='occupied' where room_id=$1",[room3])
await db.query("insert into occupancies select gen_random_uuid(),id,room_id,'active',$2::date+2 from beds where room_id=$1",[room3,target])
await db.query("update stayb_followups set beds=1 where id=$1",[lead2])
let late=(await rows()).find(r=>r.id===lead2)
assert.equal(late.match_kind,'staged');assert.equal(late.match_count,0);assert.equal(late.match_total_count,1);assert.equal(late.match_split,false)
assert.match(fallbackEnquiryReply(late,'Fixture',d=>d),/don’t currently have availability.*requested move-in/)
assert.match(fallbackEnquiryReply(late,'Fixture',d=>d),/expect 1 non-AC bed.*subject to checkout/)
assert.match(fallbackMatchLabel(late,d=>d),/No beds for/)
assert.match(makePayload([{kind:'staged',event:'match',beds:1,count:0,total:1,later}]).body,/none by move-in.*expected by/)
await db.query("update occupancies set notice_end_date=$2::date-1 where bed_id=$1",[b2,target])
r=await row();assert.equal(r.match_kind,'notice');assert.equal(r.match_room,'R1');assert.equal(r.match_count,2);assert.equal(r.match_free_count,1)
assert.match(exactEnquiryReply(r,'Fixture',d=>d),/available now and expect.*subject to checkout/)
await db.query("delete from occupancies where bed_id=$1",[b2]);await db.query("update beds set status='available' where id=$1",[b2])
r=await row();assert.equal(r.match_kind,'free');assert.equal(r.match_free_count,2)
await db.query("insert into stayb_short_stays values(gen_random_uuid(),$1,now()+interval '10 days',null)",[b2])
await db.query("update beds set status='occupied' where id=$1",[b2])
r=await row();assert.equal(r.match_kind,'relocate') // preserve existing exact short-stay guard
await db.query("update stayb_followups set beds=3 where id=$1",[lead])
r=await row();assert.equal(r.match_kind,'partial');assert.equal(r.match_count,1) // short overlap not a fallback vacancy
await db.query("update stayb_followups set kind='shift' where id=$1",[lead])
assert.equal((await row()).match_kind,null) // no fallback for shift
await db.query("update stayb_followups set kind='enquiry',target_date=$2::date-1 where id=$1",[lead,today])
assert.equal((await row()).match_kind,null)
await db.query("update stayb_followups set status='closed' where id=$1",[lead])
assert.equal(await row(),undefined)
await db.close()
console.log('PASS canonical exact, split, staged, partial and none; reserved/invalid beds, property boundaries, short overlap and stale/closed/shift guards; drafts and owner push dedupe/improvement')

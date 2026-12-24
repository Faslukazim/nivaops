import fs from 'node:fs'
import assert from 'node:assert/strict'
import {makePayload,normalizeSubscription} from '../supabase/functions/stayb-owner-push/push.js'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
const {isVacancyMatch,fallbackMatchLabel,fallbackEnquiryReply,exactEnquiryReply,canBookEnquiry}=await import('../src/utils/enquiryMatches.js')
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
// Install additive candidate on the same isolated fixture after original matching regressions.
await db.exec(`create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create function public.is_org_owner_or_manager(uuid) returns boolean language sql stable as $$select exists(select 1 from public.memberships m where m.user_id=auth.uid() and m.organization_id=$1 and m.role in ('owner','manager'))$$;
create function public.stay_phone_key(text) returns text language sql immutable as $$select regexp_replace($1,'[^0-9]','','g')$$;
alter table public.stayb_followups alter column id set default gen_random_uuid(), alter column status set default 'waiting';
alter table public.stayb_followups add column phone text default '919876540001', add column source text default 'website', add column source_request_id uuid, add column room_label text, add column linked_booking_id uuid;
create unique index stayb_followups_open_enquiry on public.stayb_followups(organization_id,phone,target_date) where kind='enquiry' and status in ('waiting','offered');
create unique index stayb_followups_open_shift on public.stayb_followups(organization_id,occupancy_id) where kind='shift' and status in ('waiting','offered');
create table nivaops_review.stayb_website_enquiry_limits(bucket timestamptz,client_digest text,hits integer,primary key(bucket,client_digest));
alter table public.bookings add column id uuid,add column organization_id uuid,add column room_id uuid,add column property_id uuid,add column phone text,add column expired_at timestamptz;
create table public.stayb_requests(id uuid,property_id uuid,closed boolean,details jsonb);
create table public.tenants(id uuid primary key,organization_id uuid,name text,phone text,status text);
alter table public.occupancies add column tenant_id uuid, add column property_id uuid, add column start_date date;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
`);
await db.exec(fs.readFileSync('supabase/migrations/20261223055829_stayb_website_enquiry_revisions.sql','utf8'));
await db.exec(fs.readFileSync('docs/stayb_enquiry_stay_type_and_nonac_alternative.sql','utf8'));
await db.exec("create trigger check_followup_booking before insert on public.bookings for each row execute function public.stayb_link_enquiry_booking()");
const shortPhone='919876540044',acPhone='919876540045',monthPhone='919876540046';
const q=async(text,params=[])=> (await db.query(text,params)).rows[0];
const intake=async(phone,checkout,stay='short',name='Synthetic Guest')=>(await q("select public.stayb_record_website_enquiry_v2($1,$2,$3,1,'ac',false,$4,$5,$6) v",[name,phone,today,'1'.repeat(64),stay,checkout])).v;
const checkout=new Date(Date.parse(today+'T00:00Z')+14*86400000).toISOString().slice(0,10);
const changed=new Date(Date.parse(today+'T00:00Z')+16*86400000).toISOString().slice(0,10);
assert.equal(await intake(shortPhone,today),'invalid');assert.equal(await intake(shortPhone,null),'invalid');
assert.equal(await intake(shortPhone,checkout),'accepted');assert.equal(await intake(shortPhone,checkout),'accepted');
const leadS=await q("select * from public.stayb_followups where phone=$1",[shortPhone]);
assert.equal(leadS.stay_type,'short');assert.equal((await q('select checkout_date::text v from public.stayb_followups where id=$1',[leadS.id])).v,checkout);
assert.equal(await intake(shortPhone,changed),'accepted');assert.equal(await intake(shortPhone,changed),'accepted');
const rev=await q("select * from nivaops_review.stayb_website_enquiry_revisions where followup_id=$1",[leadS.id]);
assert.equal(rev.requested_payload.checkout_date,changed);
assert.equal(Number((await q("select count(*) n from nivaops_review.stayb_website_enquiry_revisions where followup_id=$1",[leadS.id])).n),1);
await db.exec("select set_config('test.uid','"+owner+"',false)");
let expected=JSON.stringify({contact_name:leadS.contact_name,room_type:'ac',beds:1,split_rooms:false,stay_type:'short',checkout_date:checkout});
await q("select public.stayb_review_website_enquiry_revision($1,'apply',$2::jsonb)",[rev.id,expected]);
const applied=await q("select checkout_date::text v from public.stayb_followups where id=$1",[leadS.id]);assert.equal(applied.v,changed);
let srow=(await rows()).find(r=>r.id===leadS.id);assert.equal(srow.match_kind,null);assert.equal(srow.checkout_date,changed);
assert.match(exactEnquiryReply(srow,'Guest',d=>d),/short stay.*full stay before booking/);
assert.equal(canBookEnquiry(srow),false);
await assert.rejects(()=>db.query("insert into public.bookings(bed_id,status,id,organization_id,room_id,property_id,phone) values($1,'pending',$2,$3,$4,$5,$6)",[b1,leadS.id,org,room1,prop,shortPhone]),/enquiry changed/i);
const legacy=(await q("select public.stayb_record_website_enquiry('Monthly Guest',$1,$2,1,'any',false,$3) v",[monthPhone,today,'2'.repeat(64)])).v;
assert.equal(legacy,'accepted');assert.equal((await q("select stay_type v from public.stayb_followups where phone=$1",[monthPhone])).v,'monthly');
assert.equal(await intake(acPhone,null,'monthly','AC Guest'),'accepted');
const acLead=await q("select id from public.stayb_followups where phone=$1",[acPhone]);
let ar=(await rows()).find(r=>r.id===acLead.id);assert.equal(ar.room_type,'ac');assert.equal(ar.match_kind,null);assert.ok(ar.nonac_alternative);assert.equal(canBookEnquiry(ar),false);
assert.match(exactEnquiryReply(ar,'Guest',d=>d),/non-AC.*not guaranteed/);
const acRoom='5825567d-7db9-4cd8-9985-4abaf7832502',acBed='00000000-0000-4000-8000-000000000055';
await db.query("insert into public.rooms values($1,$2,'AC room','active',4)",[acRoom,prop]);await db.query("insert into public.beds values($1,$2,'1','available')",[acBed,acRoom]);
ar=(await rows()).find(r=>r.id===acLead.id);assert.equal(ar.match_kind,'free');assert.equal(ar.nonac_alternative,null);assert.equal(canBookEnquiry(ar),true);
await db.query("insert into public.bookings(bed_id,status) values($1,'pending')",[acBed]);ar=(await rows()).find(r=>r.id===acLead.id);assert.ok(ar.nonac_alternative);
await assert.rejects(()=>q("select public.stayb_keep_ac_shift_after_nonac_checkin($1,false)",[acLead.id]),/Confirm the guest/);
await assert.rejects(()=>q("select public.stayb_keep_ac_shift_after_nonac_checkin($1,true)",[acLead.id]),/verified active stay/);
const person='00000000-0000-4000-8000-000000000057',stayId='00000000-0000-4000-8000-000000000058';
await db.query("insert into public.tenants values($1,$2,'AC Guest',$3,'active')",[person,org,acPhone]);
await db.query("update public.beds set status='occupied' where id=$1",[b1]);
await db.query("insert into public.occupancies(id,bed_id,room_id,status,tenant_id,property_id,start_date) values($1,$2,$3,'active',$4,$5,$6)",[stayId,b1,room1,person,prop,today]);
const shiftId=(await q("select public.stayb_keep_ac_shift_after_nonac_checkin($1,true) v",[acLead.id])).v;
assert.equal((await q("select public.stayb_keep_ac_shift_after_nonac_checkin($1,true) v",[acLead.id])).v,shiftId);
const kept=await q("select kind,room_type,occupancy_id,status from public.stayb_followups where id=$1",[shiftId]);assert.equal(kept.kind,'shift');assert.equal(kept.room_type,'ac');assert.equal(kept.occupancy_id,stayId);assert.equal(kept.status,'waiting');
assert.equal((await q("select status v from public.stayb_followups where id=$1",[acLead.id])).v,'closed');
await db.exec("select set_config('test.uid','"+staff+"',false)");
await assert.rejects(()=>q("select public.stayb_keep_ac_shift_after_nonac_checkin($1,true)",[acLead.id]),/manager access/);
assert.equal((await q("select has_function_privilege('anon','public.stayb_record_website_enquiry_v2(text,text,date,integer,text,boolean,text,text,date)','execute') v")).v,false);
assert.equal((await q("select has_function_privilege('anon','public.stayb_keep_ac_shift_after_nonac_checkin(uuid,boolean)','execute') v")).v,false);

await db.exec("select set_config('test.uid','"+owner+"',false)");
const altNotifyPhone='919876540047';
const altNotifyBed='00000000-0000-4000-8000-000000000061';
await db.query("insert into public.beds values($1,$2,'3','available')",[altNotifyBed,room1]);
assert.equal(await intake(altNotifyPhone,null,'monthly','Notification Fixture'),'accepted');
const altNotifyId=(await q("select id from public.stayb_followups where phone=$1",[altNotifyPhone])).id;
const previousSnapshot=await snap();
assert.equal(previousSnapshot[altNotifyId].kind,'none');
await db.exec(fs.readFileSync('docs/stayb_nonac_alternative_push_snapshot.sql','utf8'));
const improvedSnapshot=await snap();
assert.equal(improvedSnapshot[altNotifyId].kind,'nonac_alternative');
assert.equal(improvedSnapshot[altNotifyId].type,'ac'); // original requested preference unchanged
assert.equal(improvedSnapshot[altNotifyId].property,null); // do not imply AC available at non-AC property
for(const id of Object.keys(previousSnapshot).filter(id=>id!==altNotifyId))assert.deepEqual(improvedSnapshot[id],previousSnapshot[id]);
const push=makePayload([{...improvedSnapshot[altNotifyId],event:'new'}]);
assert.equal(push.url,'/?enquiries=1');assert.match(push.body,/Check availability/);assert.doesNotMatch(push.body,/Available now|Expected vacancy/);
assert.equal((await q("select nivaops_review.stayb_match_improved($1::jsonb,$2::jsonb) v",[JSON.stringify(previousSnapshot[altNotifyId]),JSON.stringify(improvedSnapshot[altNotifyId])])).v,true);
assert.equal((await q("select nivaops_review.stayb_match_improved($1::jsonb,$2::jsonb) v",[JSON.stringify(improvedSnapshot[altNotifyId]),JSON.stringify(previousSnapshot[altNotifyId])])).v,false);
console.log('PASS alternative-only notification snapshot opens To do, generic wording, existing snapshots unchanged, improvement/deterioration guards');
await db.close();
console.log('PASS legacy matching regressions, short-stay exact retries/revisions, no monthly booking, AC alternative and explicit linked shift/no duplicate');
console.log('PASS canonical exact, split, staged, partial and none; reserved/invalid beds, property boundaries, short overlap and stale/closed/shift guards; drafts and owner push dedupe/improvement')

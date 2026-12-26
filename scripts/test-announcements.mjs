import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
// Fixture dates follow the same day boundary as the production roster.
await db.exec("set time zone 'Asia/Kolkata'")
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',prop='ab8a2c26-c6fd-436d-8c10-6fa3a826743c'
const owner='00000000-0000-4000-8000-000000000001',staff='00000000-0000-4000-8000-000000000002'
const a='00000000-0000-4000-8000-000000000003',b='00000000-0000-4000-8000-000000000004',c='00000000-0000-4000-8000-000000000005',d='00000000-0000-4000-8000-000000000006',e='00000000-0000-4000-8000-000000000007',f='00000000-0000-4000-8000-000000000008'
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema nivaops_review;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.memberships(user_id uuid,organization_id uuid,role text);
create table public.properties(id uuid primary key,organization_id uuid,name text,status text,is_demo boolean);
create table public.tenants(id uuid primary key,name text,phone text,status text,organization_id uuid);
create table public.rooms(id uuid primary key,room_number text);
create table public.occupancies(id uuid primary key,tenant_id uuid,property_id uuid,room_id uuid,status text,start_date date);
insert into memberships values('${owner}','${org}','owner'),('${staff}','${org}','staff');
insert into properties values('${prop}','${org}','StayB','active',false);
insert into tenants values('${a}','Active','+91 90000 00001','active','${org}'),
 ('${b}','Past','9000000002','active','${org}'),('${c}','Invalid','+8547552354','active','${org}'),
 ('${d}','Duplicate 1','9000000004','active','${org}'),('${e}','Duplicate 2','919000000004','active','${org}'),
 ('${f}','Future','9000000006','active','${org}');
insert into occupancies select id,id,'${prop}',null,case when id='${b}' then 'vacated' else 'active' end,case when id='${f}' then current_date+1 else current_date-1 end from tenants;`)
const migration=process.argv[2]||fs.readdirSync('supabase/migrations').filter(f=>f.endsWith('_stayb_announcement_drafts.sql')).map(f=>'supabase/migrations/'+f)[0]
await db.exec(fs.readFileSync(migration,'utf8'))
const as=async user=>db.exec("select set_config('request.jwt.claim.sub','"+user+"',false)")
const call=async (op,payload={})=>(await db.query('select public.stayb_announcement_admin($1,$2::jsonb) v',[op,JSON.stringify(payload)])).rows[0].v
await as(staff)
await assert.rejects(call('list'),/Manager access required/)
await as(owner)
let result=await call('list')
assert.equal(result.rows.length,4)
assert.equal(result.rows.find(r=>r.stay===c).phone,null)
assert.equal(result.rows.filter(r=>r.duplicate).length,2)
assert.equal(result.rows.find(r=>r.stay===a).notice,null)
await assert.rejects(call('consent',{stay:a,phone:'9000000001',category:'notice',allowed:true}),/Confirm resident permission/)
result=await call('consent',{stay:a,phone:'9000000001',category:'notice',allowed:true,verified:true})
assert.equal(result.rows.find(r=>r.stay===a).notice,true)
assert.equal(result.rows.find(r=>r.stay===a).marketing,null)
await assert.rejects(call('consent',{stay:b,phone:'9000000002',category:'notice',allowed:true,verified:true}),/Current contact/)
await assert.rejects(call('consent',{stay:d,phone:'9000000004',category:'notice',allowed:true,verified:true}),/Current contact/)
await db.exec(`update tenants set phone='9000000099' where id='${a}'`)
assert.equal((await call('list')).rows.find(r=>r.stay===a).notice,null)
await call('consent',{stay:a,phone:'9000000099',category:'marketing',allowed:false})
result=await call('save',{category:'notice',audience:'all',title:'Christmas reminder',body:'Closed December 24 to 27.',media:true})
assert.ok(result.saved)
assert.equal(result.drafts[0].title,'Christmas reminder')
assert.equal((await call('save',{id:result.saved,category:'notice',audience:'stayb',title:'Updated',body:'Test'})).drafts.length,1)
await assert.rejects(call('send',{}),/Invalid action/)
const optionalMigration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_announcement_optional_message.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+optionalMigration,'utf8'))
const posterOnly=await call('save',{category:'notice',audience:'all',title:'Poster only',body:'',media:true})
assert.ok(posterOnly.saved)
const savedPoster=posterOnly.drafts.find(d=>d.id===posterOnly.saved)
assert.equal(savedPoster.body,'')
assert.equal(savedPoster.media,true)
await assert.rejects(call('save',{category:'notice',audience:'all',title:'Empty',body:' ',media:false}),/Enter draft details/)
await assert.rejects(call('save',{id:posterOnly.saved,category:'notice',audience:'all',title:'Poster only',body:'',media:false}),/Enter draft details/)
await call('save',{id:posterOnly.saved,category:'notice',audience:'all',title:'Text only',body:'Service update',media:false})
await as(staff)
await assert.rejects(call('save',{category:'notice',audience:'all',title:'Poster only',body:'',media:true}),/Manager access required/)
await as(owner)

const internationalMigration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_announcement_international_phones.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+internationalMigration,'utf8'))
for(const [number, expected] of [['+971 50 123 4567','+971501234567'],['+966 50 123 4567','+966501234567'],['+1 415 555 0132','+14155550132'],['+8547552354',null],['+911234567890',null]]){
 await db.query('update tenants set phone=$1 where id=$2',[number,c])
 const row=(await call('list')).rows.find(r=>r.stay===c)
 assert.equal(row.phone,expected)
 assert.equal(row.notice,null)
}
await db.query('update tenants set phone=$1 where id=$2',['+971501234567',c])
let intl=(await call('list')).rows.find(r=>r.stay===c)
await assert.rejects(call('consent',{stay:c,phone:intl.phone,category:'notice',allowed:true}),/Confirm resident permission/)
intl=(await call('consent',{stay:c,phone:intl.phone,category:'notice',allowed:true,verified:true})).rows.find(r=>r.stay===c)
assert.equal(intl.notice,true)
await db.query('update tenants set phone=$1 where id=$2',['+966501234567',c])
assert.equal((await call('list')).rows.find(r=>r.stay===c).notice,null)

const booking='00000000-0000-4000-8000-000000000010',short='00000000-0000-4000-8000-000000000011',pastShort='00000000-0000-4000-8000-000000000012',cancelled='00000000-0000-4000-8000-000000000013',request='00000000-0000-4000-8000-000000000014'
await db.exec(`create table public.beds(id uuid primary key,room_id uuid);
create table public.bookings(id uuid primary key,organization_id uuid,property_id uuid,room_id uuid,name text,phone text,expected_join_date date,status text,advance_amount numeric,expired_at timestamptz);
create table public.stayb_requests(id uuid primary key,phone text);
create table public.stayb_short_stays(id uuid primary key,organization_id uuid,property_id uuid,bed_id uuid,guest_name text,checked_in_at timestamptz,expected_checkout timestamp,checked_out_at timestamptz,source_request_id uuid);
insert into public.bookings values('${booking}','${org}','${prop}',null,'Booked guest','9000000008',current_date+3,'pending',500,null),
 ('${cancelled}','${org}','${prop}',null,'Cancelled','9000000009',current_date+3,'cancelled',500,null);
insert into stayb_requests values('${request}','+971501234568');
insert into stayb_short_stays values('${short}','${org}','${prop}',null,'Short guest',now(),now()+interval '1 day',null,'${request}'),
 ('${pastShort}','${org}','${prop}',null,'Past short',now()-interval '2 day',now()-interval '1 day',now()-interval '1 day','${request}');`)
const audienceMigration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_announcement_all_guests.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+audienceMigration,'utf8'))
result=await call('list')
assert.deepEqual(result.rows.filter(r=>r.source!=='monthly').map(r=>r.source).sort(),['booking','short'])
assert.equal(result.rows.find(r=>r.stay===booking).notice,null)
assert.equal(result.rows.find(r=>r.stay===short).marketing,null)
await assert.rejects(call('consent',{source:'booking',stay:booking,phone:'9000000008',category:'notice',allowed:true}),/Confirm resident permission/)
await call('consent',{source:'booking',stay:booking,phone:'9000000008',category:'notice',allowed:true,verified:true})
await call('consent',{source:'short',stay:short,phone:'+971501234568',category:'notice',allowed:true,verified:true})
result=await call('list')
assert.equal(result.rows.find(r=>r.stay===booking).notice,true)
assert.equal(result.rows.find(r=>r.stay===short).notice,true)
assert.equal(result.rows.find(r=>r.stay===short).marketing,null)
await db.exec(`update bookings set phone='9000000099' where id='${booking}'`)
result=await call('list')
assert.equal(result.rows.find(r=>r.stay===booking).duplicate,true)
assert.equal(result.rows.find(r=>r.stay===a).duplicate,true)
assert.equal(result.rows.find(r=>r.stay===booking).notice,null)
await assert.rejects(call('consent',{source:'booking',stay:booking,phone:'9000000099',category:'notice',allowed:true,verified:true}),/Current contact/)
await db.exec(`update stayb_short_stays set checked_out_at=now() where id='${short}'`)
assert.equal((await call('list')).rows.some(r=>r.stay===short),false)
result=await call('save',{category:'notice',audience:'all',recipient_group:'booking',title:'Booked guest notice',body:'Update'})
assert.equal(result.drafts.find(d=>d.id===result.saved).recipient_group,'booking')
await as(staff)
await assert.rejects(call('list'),/Manager access required/)
await as(owner)

// Simulate Storage metadata and the normal manager-only poster policies.
// The binary is removed through the Storage API, never SQL in production.
await db.exec(`create schema storage;create schema stayb_admission_private;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);
alter table storage.objects enable row level security;
create function stayb_admission_private.is_manager() returns boolean language sql stable security definer as $$select exists(select from public.memberships where user_id=auth.uid() and organization_id='${org}' and role in ('owner','manager'))$$;`)
await db.exec(fs.readFileSync('supabase/migrations/20261222115952_stayb_announcement_posters.sql','utf8'))
const cleanupMigration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_stayb_announcement_poster_cleanup.sql'))
await db.exec(fs.readFileSync('supabase/migrations/'+cleanupMigration,'utf8'))
const disposable=await call('save',{category:'notice',audience:'all',recipient_group:'all',title:'Poster-only history',body:'',media:true})
const disposableId=disposable.saved
const objectPath=disposableId+'/poster.jpg'
await db.query('insert into storage.objects values($1,$2)',['stayb-announcement-posters',objectPath])
const allowed=async()=> (await db.query('select stayb_admission_private.can_write_announcement_poster($1) v',[objectPath])).rows[0].v
assert.equal(await allowed(),true)
await assert.rejects(call('archive_poster',{id:disposableId}),/Confirm poster deletion/)
await assert.rejects(call('finish_poster_cleanup',{id:disposableId}),/Archive poster first/)
await as(staff)
await assert.rejects(call('archive_poster',{id:disposableId,confirmed:true}),/Manager access required/)
await as(owner)
let archived=await call('archive_poster',{id:disposableId,confirmed:true})
assert.ok(archived.drafts.find(d=>d.id===disposableId).archived_at)
assert.equal(await allowed(),false)
await assert.rejects(call('save',{id:disposableId,category:'notice',audience:'all',title:'Replace poster',body:'',media:true}),/archived/)
await assert.rejects(call('finish_poster_cleanup',{id:disposableId}),/Poster is still stored/)
// Synthetic deletion represents successful Storage API removal.
await db.query('delete from storage.objects where bucket_id=$1 and name=$2',['stayb-announcement-posters',objectPath])
await call('archive_poster',{id:disposableId,confirmed:true})
const cleaned=await call('finish_poster_cleanup',{id:disposableId})
const item=cleaned.drafts.find(d=>d.id===disposableId)
assert.equal(item.media,false)
assert.equal(item.title,'Poster-only history')
assert.equal(item.body,'')
assert.equal(item.recipient_group,'all')
assert.ok(item.poster_removed_at)
assert.equal((await call('finish_poster_cleanup',{id:disposableId})).drafts.find(d=>d.id===disposableId).poster_removed_at,item.poster_removed_at)
assert.equal((await call('list')).rows.find(r=>r.stay===booking).duplicate,true)
await assert.rejects(call('send',{}),/Invalid action/)
await db.exec('set role anon')
await assert.rejects(call('list'),/permission denied/)
await db.exec('reset role')
await (await import('./dispatch-fixtures.mjs')).verifyDispatch(db,call,owner,staff,org,prop)
await db.close()
console.log('PASS scoped active roster, invalid and duplicate phones, recorded consent, changed number reset, draft-only save, and access controls')

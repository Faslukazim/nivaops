import fs from 'node:fs'
import assert from 'node:assert/strict'
const {PGlite}=await import(process.env.PGLITE_ENTRY || '@electric-sql/pglite')
const db=new PGlite()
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

await db.exec('set role anon')
await assert.rejects(call('list'),/permission denied/)
await db.close()
console.log('PASS scoped active roster, invalid and duplicate phones, recorded consent, changed number reset, draft-only save, and access controls')

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
const {PGlite}=await import(process.env.PGLITE_ENTRY||'@electric-sql/pglite')
const db=new PGlite()
const org='d58a3cb8-9b68-4947-b743-0da9f0e27a41',stayb='ab8a2c26-c6fd-436d-8c10-6fa3a826743c',elite='d9aae7c5-b59a-4281-9a7b-ccf8e3f9afd4'
const owner=randomUUID(),manager=randomUUID(),outsider=randomUUID(),otherOrg=randomUUID(),otherProperty=randomUUID()
const id=()=>randomUUID()
let checks=0
const check=(condition,message)=>{assert.ok(condition,message);checks++}
const eq=(a,b)=>{assert.deepEqual(a,b);checks++}
async function use(role='postgres',user=''){
  await db.exec('reset role')
  await db.query("select set_config('fixture.user',$1,false)",[user])
  if(role!=='postgres')await db.exec('set role '+role)
}
async function q(sql,args=[]){return (await db.query(sql,args)).rows}
async function admin(op,scope=null,ssid=null,pwd=null,rooms=null,confirmed=false){
  return (await q('select public.stayb_welcome_admin($1,$2,$3,$4,$5,$6) result',[op,scope,ssid,pwd,rooms===null?null:JSON.stringify(rooms),confirmed]))[0].result
}
async function welcome(pass,reveal=false){return (await q('select public.stayb_resident_welcome($1,$2) result',[pass,reveal]))[0].result}
async function rejects(fn,pattern){await assert.rejects(fn,pattern);checks++}
const credential=scope=>({ssid:'FIXTURE-'+scope,password:'synthetic-only-'+scope})
async function save(scope,config=credential(scope)){
  const list=await admin('list'),row=list.scopes.find(s=>s.scope===scope)
  return admin('save',scope,config.ssid,config.password,row.rooms,true)
}
const token=()=>randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','')
let rooms={}
try{
await db.exec(`create role anon;create role authenticated;create role service_role;
create schema auth;create schema stayb_admission_private;create schema vault;
revoke all on schema stayb_admission_private,vault from public,anon,authenticated,service_role;
create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''fixture.user'',true),'''')::uuid';
create table public.memberships(user_id uuid,organization_id uuid,role text);
create table public.properties(id uuid primary key,organization_id uuid,name text,status text,is_demo boolean default false);
create table public.rooms(id uuid primary key,property_id uuid,room_number text,floor text,status text default 'active');
create table public.beds(id uuid primary key,room_id uuid,bed_number integer default 1);
create table public.tenants(id uuid primary key,organization_id uuid,name text);
create table public.occupancies(id uuid primary key,tenant_id uuid,property_id uuid,room_id uuid,bed_id uuid,rent_due_day integer,start_date date,end_date date,status text);
create view public.stayb_roster as select o.id as stay,o.start_date
 from public.occupancies o join public.tenants t on t.id=o.tenant_id join public.properties p on p.id=o.property_id
 where o.status='active' and t.organization_id='${org}' and p.organization_id=t.organization_id and p.id in('${stayb}','${elite}');
create table stayb_admission_private.resident_portal_passes(stay uuid primary key,digest bytea unique,expires timestamptz,issued_at timestamptz default now(),revoked_at timestamptz);
create table stayb_admission_private.resident_portal_test_passes(digest bytea primary key,expires timestamptz);
create table public.stayb_passes(digest bytea primary key,expires timestamptz,scope text);
-- MOCK Vault API only in this disposable local database, using fictional values.
create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
create table vault.fixture_reveal_count(n int);
insert into vault.fixture_reveal_count values(0);
create function vault.create_secret(new_secret text,new_name text default null,new_description text default '',new_key_id uuid default null) returns uuid language sql as 'insert into vault.secrets(secret) values(new_secret) returning id';
create function vault.update_secret(secret_id uuid,new_secret text default null,new_name text default null,new_description text default null,new_key_id uuid default null) returns void language sql as 'update vault.secrets set secret=new_secret where id=secret_id';
create function vault.fixture_decrypt(value text) returns text language plpgsql volatile as 'begin update vault.fixture_reveal_count set n=n+1;return value;end';
create view vault.decrypted_secrets as select id,vault.fixture_decrypt(secret) as decrypted_secret from vault.secrets;
create function stayb_admission_private.revoke_portal_on_checkout() returns trigger language plpgsql security definer set search_path='' as 'begin update stayb_admission_private.resident_portal_passes set revoked_at=now() where stay=new.id and revoked_at is null;return new;end';
create trigger stayb_revoke_portal_on_checkout after update of status on public.occupancies for each row when(old.status='active' and new.status is distinct from 'active') execute function stayb_admission_private.revoke_portal_on_checkout();
insert into public.memberships values('${owner}','${org}','owner'),('${manager}','${org}','manager'),('${outsider}','${otherOrg}','owner');
insert into public.properties values('${stayb}','${org}','StayB','active',false),('${elite}','${org}','StayB Elite','active',false),('${otherProperty}','${otherOrg}','Other','active',false);
`)
async function room(property,label,floor=null,status='active'){
  const r=id(),b=id()
  await q('insert into public.rooms values($1,$2,$3,$4,$5)',[r,property,label,floor,status])
  await q('insert into public.beds(id,room_id) values($1,$2)',[b,r])
  return {r,b,property,label,floor}
}
async function resident(room,{due=12,status='active',future=false,ended=false,expiry='future',revoked=false,tenantOrg=org}={}){
 const t=id(),o=id(),pass=token()
 await q('insert into public.tenants values($1,$2,$3)',[t,tenantOrg,'Synthetic Guest'])
 await q("insert into public.occupancies values($1,$2,$3,$4,$5,$6,(now() at time zone 'Asia/Kolkata')::date+case when $7::boolean then 1 else -10 end,case when $8::boolean then (now() at time zone 'Asia/Kolkata')::date-1 end,$9)",[o,t,room.property,room.r,room.b,due,future,ended,status])
 await q("insert into stayb_admission_private.resident_portal_passes(stay,digest,expires,revoked_at) values($1,sha256(convert_to($2,'UTF8')),now()+case when $3='past' then interval '-1 day' else interval '30 days' end,case when $4::boolean then now() end)",[o,pass,expiry,revoked])
 return {o,pass,t}
}
rooms={ground:await room(elite,'G1'),first:await room(elite,'F1'),second:await room(elite,'S1'),stayb:await room(stayb,'11'),unknown:await room(elite,'X1'),contradict:await room(elite,'G2','first floor'),other:await room(otherProperty,'G1')}
const active={ground:await resident(rooms.ground),first:await resident(rooms.first,{due:31}),second:await resident(rooms.second,{due:null}),stayb:await resident(rooms.stayb),unknown:await resident(rooms.unknown,{due:0}),contradict:await resident(rooms.contradict),other:await resident(rooms.other,{tenantOrg:otherOrg})}
const rejected=[await resident(rooms.ground,{expiry:'past'}),await resident(rooms.ground,{revoked:true}),await resident(rooms.ground,{future:true}),await resident(rooms.ground,{ended:true}),await resident(rooms.ground,{status:'vacated'}),active.other]
const meal=token(),test=token()
await q("insert into public.stayb_passes values(sha256(convert_to($1,'UTF8')),now()+interval '30 days',$2)",[meal,active.ground.o])
await q("insert into stayb_admission_private.resident_portal_test_passes values(sha256(convert_to($1,'UTF8')),now()+interval '30 days')",[test])
await db.exec(readFileSync(new URL('../docs/stayb_private_welcome_wifi.sql',import.meta.url),'utf8'))
await use('authenticated',owner)
let list=await admin('list')
eq(list.scopes.length,4);check(list.scopes.every(s=>!s.configured));eq(list.unmapped_elite_rooms,['G2','X1'])
eq(list.scopes.find(s=>s.scope==='elite_ground').rooms.map(r=>r.label),['G1'])
await rejects(()=>admin('save','elite_ground','FIXTURE','synthetic-only',[],false),/confirm/i)
await rejects(()=>admin('save','elite_ground','FIXTURE','synthetic-only',[],true),/mapping changed/i)
await rejects(()=>admin('save','wrong','FIXTURE','synthetic-only',[],true),/confirm/i)
await rejects(()=>admin('save','stayb_all','FIXTURE','synthetic\nonly',[],true),/valid Wi-Fi/i)
for(const scope of ['stayb_all','elite_ground','elite_first','elite_second'])await save(scope)
list=await admin('list');check(list.scopes.every(s=>s.configured&&s.mapping_current))
check(!JSON.stringify(list).includes('synthetic-only')&&!JSON.stringify(list).includes('FIXTURE-')&&!JSON.stringify(list).includes('secret_id'))
await use('authenticated',manager);await rejects(()=>admin('list'),/Owner access required/)
await use('authenticated',outsider);await rejects(()=>admin('list'),/Owner access required/)
await use('anon');await rejects(()=>admin('list'),/permission denied/)
await rejects(()=>q('select * from stayb_admission_private.welcome_wifi_profiles'),/permission denied/)
await rejects(()=>q('select * from vault.decrypted_secrets'),/permission denied/)
await use('authenticated',manager);await rejects(()=>q('select * from vault.decrypted_secrets'),/permission denied/)
await use('postgres');eq((await q('select n from vault.fixture_reveal_count'))[0].n,0);eq((await q('select count(*)::int n from vault.secrets'))[0].n,4)
await use('anon')
const byScope={ground:'elite_ground',first:'elite_first',second:'elite_second',stayb:'stayb_all'}
for(const [area,scope] of Object.entries(byScope)){
 const meta=await welcome(active[area].pass,false);check(meta.wifi_available);eq(meta.wifi,null)
 const c=await welcome(active[area].pass,true);eq(c.wifi,credential(scope))
}
eq((await welcome(active.first.pass)).rent_due_day,31);eq((await welcome(active.second.pass)).rent_due_day,null);eq((await welcome(active.unknown.pass)).rent_due_day,null)
for(const entry of [active.unknown,active.contradict]){const x=await welcome(entry.pass,true);check(!x.wifi_available);eq(x.wifi,null)}
for(const t of [...rejected.map(r=>r.pass),meal,test,'bad',token()])await rejects(()=>welcome(t,true),/Access expired or invalid/)
await use('postgres');check((await q('select n from vault.fixture_reveal_count'))[0].n>=4)
let fresh=await room(elite,'G3'),freshResident=await resident(fresh)
await use('anon');let w=await welcome(freshResident.pass,true);check(!w.wifi_available);eq(w.wifi,null)
await use('postgres');await q("update public.rooms set room_number='G9' where id=$1",[rooms.ground.r])
await use('anon');w=await welcome(active.ground.pass,true);check(!w.wifi_available);eq(w.wifi,null)
await use('postgres');await q("update public.rooms set room_number='G1' where id=$1",[rooms.ground.r])
const duplicate=await room(elite,'G1')
await use('anon');w=await welcome(active.ground.pass,true);check(!w.wifi_available);eq(w.wifi,null)
await use('postgres');await q("update public.rooms set status='archived' where id=$1",[duplicate.r])
await q("update public.rooms set floor='second floor' where id=$1",[rooms.ground.r])
await use('anon');w=await welcome(active.ground.pass,true);check(!w.wifi_available);eq(w.wifi,null)
await use('postgres');await q("update public.rooms set floor=null where id=$1",[rooms.ground.r])
await use('authenticated',owner);list=await admin('list');check(!list.scopes.find(s=>s.scope==='elite_ground').mapping_current)
await save('elite_ground')
await use('anon');eq((await welcome(freshResident.pass,true)).wifi,credential('elite_ground'))
await use('postgres');await q("update public.occupancies set room_id=$1,bed_id=$2 where id=$3",[rooms.second.r,rooms.second.b,active.ground.o])
await use('anon');eq((await welcome(active.ground.pass,true)).wifi,credential('elite_second'))
await use('authenticated',owner);const replacement={ssid:'FIXTURE-rotated',password:'synthetic-only-rotated'}
await save('elite_second',replacement)
await use('anon');eq((await welcome(active.ground.pass,true)).wifi,replacement)
await use('authenticated',owner);await admin('disable','elite_second',null,null,null,true)
await use('anon');w=await welcome(active.ground.pass,true);check(!w.wifi_available);eq(w.wifi,null)
await use('authenticated',owner);await save('elite_second',credential('elite_second'))
await use('postgres');eq((await q('select count(*)::int n from vault.secrets'))[0].n,4)
await q("update public.occupancies set status='vacated' where id=$1",[active.ground.o])
await use('anon');await rejects(()=>welcome(active.ground.pass,true),/Access expired or invalid/)
await use('postgres');await q("update public.occupancies set status='active' where id=$1",[active.ground.o])
await use('anon');await rejects(()=>welcome(active.ground.pass,true),/Access expired or invalid/)
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8')
check(!/connect\.facebook|fbevents|fbq\(|meta_pixel_id/.test(html),'No pixel script')
check(!/<script[^>]*src=["']https?:/i.test(html),'No third-party script in shared entrypoint')
const rules=readFileSync(new URL('../src/MonthlyStayAdmission.jsx',import.meta.url),'utf8')
const welcomeSource=readFileSync(new URL('../src/ResidentWelcome.jsx',import.meta.url),'utf8')
for(const m of rules.matchAll(/\{title:'([^']+)',Icon:[^,]+,text:'([^']+)'\}/g)){check(welcomeSource.includes(m[1])&&welcomeSource.includes(m[2]),'House rule text unchanged')}
check(!/sessionStorage|localStorage|console\./.test(welcomeSource),'No Wi-Fi storage or logging in welcome component')
const ownerSource=readFileSync(new URL('../src/WelcomeAdmin.jsx',import.meta.url),'utf8')
check(!/sessionStorage|localStorage|console\./.test(ownerSource),'No Wi-Fi storage or logging in owner component')
console.log('PASS '+checks+' private welcome SQL/access + static UI checks (PGlite synthetic fixtures; Vault API mock only).')
}finally{await db.close()}
